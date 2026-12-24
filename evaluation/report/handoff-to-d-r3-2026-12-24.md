# 给 D 的 R3 交接与标注口径确认（2026-12-24）

> 对应评测：`evaluation/report/regression-report-2026-12-24-r3.md`、`evaluation/report/evaluation.json`（run_id=3，dataset_ver=0.1.2）。
> 代码：本地合并 `origin/main` `4c857b5` 后 `a898fbd`；D 尚未开始修改 7 个 FAIL。本节确认 E 的标注/指标口径，修改后再跑 R4。

## 1. 你的定位结论

已核对，与 E 的判断一致，以下都属于 D 侧，不需要 E 改标注：

- `TXT-TXT-001`：章节小标题与正文合并（5 块 vs 期望 9 块）；
- `MD-MD-001`：3 个列表项合并为一个 `list` 块且保留 `- ` 与反引号；
- `PDF-DIG-001` / `PDF-DIG-002`：页内合并/拆分过强，段落与标题切分错误；
- `PDF-DIG-002` 的 `asset_extra=1`：`MISSING_TEXT` 把图表文字误判成缺字，额外生成 image 块（block 9）并 WARNED；请消除该误报，资产漏提为 0；
- `PDF-SCAN-001` / `PDF-MIX-001`：CER_OCR 已通过，剩余为 OCR 标题文本未对齐（见第 2.3 节）。

## 2. 三项口径确认

### 2.1 章节小标题 / 页标题与 heading 层级

- 标题树只对 `annotations/<case_code>.json` 中 `type=heading` 的块计分；**额外的候选 heading 不计入分母，也不额外扣分**。
- `PDF-DIG-001` 的基准 heading 只有文档标题 `实训室设备巡检报告`（level 1、root）；“一、巡检概况”等编号章节小标题在当前标注中按正文块处理、不进入标题树分母。你把它们输出为 heading 不会导致 `HEADING_TREE` 失败，当前失败原因是 `DIGIT_ACC`/`READING_ORDER`（段落被合并/拆分），**不需要仅为这个样例把章节标题强制降成 paragraph**。
- `PDF-DIG-002` 的指定基准是：首页 `双栏图文混排测试文档` 为 `heading_level=1`、root；第 2～5 页 `第 N 页 正文` 为 `heading_level=2`、root（`parent=null`）。你当前输出为 `heading_level=1`，请按标注改为 level 2、parent null。
- 上述约定已补进 `evaluation/metrics.md` 第 3.3 节，按 `dataset_ver 0.1.2` 执行。

### 2.2 `PDF-DIG-003` 的“说明”段

- **确认是原标注漏项，不是你多输出。** 源 PDF 和 `generate_dataset.py` 在表格末尾都有一行独立段落：`说明：巡检结果记录为“需维修”的设备已登记报修。`
- E 已在本地修正：
  - `evaluation/cases/make_annotations.py` 增加第 4 块；
  - `evaluation/annotations/PDF-DIG-003.json` 变为 4 块：标题、导语、table `[[asset:3]]`、说明 paragraph（parent=1）；
  - `evaluation/cases/cases.json` 的 `dataset_ver` 升至 `0.1.2`；`make_annotations.py` 可复现。
- **请保持说明段为独立 `paragraph`，不要并入表格资产。**
- 另发现一处需要你修：R3 候选的说明段用了 ASCII 双引号 `"需维修"`，标注/源文件是中文弯引号 `“需维修”`；即使补了标注，CER 仍有 0.0241（阈值要求 DIGIT_ACC ≥ 0.99）。请保留/还原中文弯引号。
- E 尚未 push 这次 `evaluation` 更新；等你或 A 同步后以 `dataset_ver 0.1.2` 为准；请不要自行改 `evaluation/` 下的 cases/annotations/datasets。

### 2.3 `PDF-SCAN-001` / `PDF-MIX-001` 的 OCR 标题匹配口径

- **当前口径不做标点/空格等价归一化**：按 `metrics.md` 第 2 节仅做 Unicode NFC、`\r\n`/`\r` → `\n`、去首尾空白；不折叠内部空白，不做括号/冒号/全半角替换。`HEADING_TREE` 要求候选标题与标注标题归一化后**完全相等**。
- 因此这两例不是“改标注放宽”，而是 D 侧 OCR 后处理要还原标题：
  - `PDF-SCAN-001`：当前 `设备巡检明细表 (第二) 页)`，应为 `设备巡检明细表（第二页）`（括号位置与全半角都需修正）；
  - `PDF-MIX-001`：当前 `扫描页：考勤说明 :`，应为 `扫描页：考勤说明`（去掉尾部多余空格和冒号）。
- 可以在 OCR 标题行做窄范围标点清洗/规范化，但不能改写正文或放宽评测脚本。

## 3. 本轮实际结果（R3）

- 20 例：**10 PASS / 7 FAIL / 3 ERROR**；全局 12 项指标全部达标（DIGIT_ACC 0.9919、CER_OCR 0.0189、READING_ORDER 0.9613、HEADING_TREE 0.9504、其余 1.0；TIME_100P 70.283 s）。
- 7 个 FAIL 与 R3 请求号：
  - `PDF-DIG-001`：`eval-d9ef838a4f3e40229a49fc87`（DIGIT_ACC、READING_ORDER；cer=0.1750）
  - `PDF-DIG-002`：`eval-4c3bfa013bbe4f45af9fab4c`（DIGIT_ACC、READING_ORDER、HEADING_TREE；cer=0.0309，asset_extra=1）
  - `PDF-DIG-003`：`eval-82b2429fcc6f4971891c4221`（DIGIT_ACC；cer=0.0241，中文引号问题）
  - `PDF-SCAN-001`：`eval-8feca83257e74e3b86ca66f5`（HEADING_TREE；cer=0.0211）
  - `PDF-MIX-001`：`eval-60dfe81df7d24156b3cd183a`（HEADING_TREE；cer=0.0062）
  - `TXT-TXT-001`：`eval-925d62e2aaf94ea494cc224a`（READING_ORDER；cer=0.2037）
  - `MD-MD-001`：`eval-de8aedb54fc74a20b7a4c2c8`（READING_ORDER；cer=0.5031）

## 4. PPTX 与 Agent 单测

- `feature/doc-ocr-yxd` 上的 `6a8c48e`（PPTX COM 重试）确实不在 main；R3 全量 pytest 为 **145 passed / 1 failed**，失败仍为 `tests/test_document_skills.py::test_parse_legacy_office`（`Presentations.Open : Failed.`）。
- 请把 `6a8c48e` 单独提 PR 合入 main，合入后告诉 E 复跑确认。
- 其余 E 侧结果：Java Maven test 45/45 PASS；Web 单测 60+11 PASS 且 build 成功；A 的 UI-V04 已复测 PASS。

## 5. 修复后请回

修完 7 个 FAIL 并合入 `6a8c48e` 后告诉 E（最好附提交号/PR），E 会在最新 main 上跑 R4 并更新最终报告。请不要改 E 的 `evaluation/cases/cases.json`、annotations、datasets。