# ParseDock 回归评测报告（R3 · 2026-12-24）

## 0. 报告信息

| 字段 | 内容 |
|---|---|
| 报告版本 / 日期 | R3 / 2026-12-24 |
| 填写人 | E · 宿家铭 |
| 评测轮次 | R3（A 推送 `2a3c079` + `4c857b5` 后复测；D 尚未开始修改 7 个 FAIL） |
| 候选提交 | `origin/main` `4c857b5`（含 `2a3c079` 的 Agent+Server 修复与 UI-V04 修复）；本地 `test/e-junit-45-main` 以 `a898fbd` 合并，业务代码同 `4c857b5`；未 push |
| 基线提交 / 基线运行 | R2（`057392b`，dataset_ver 0.1.1，10 PASS / 7 FAIL / 3 ERROR）；R2 报告见 `regression-report-2026-12-24-r2.md` |
| 锁定方案 | plan_id=1，dataset_ver=0.1.2，metric_ver=1，script_ver=1，policy_id=1 |
| 对应 Evaluation JSON | `evaluation/report/evaluation.json`（run_id=3） |

> 数据集版本说明：本轮按 D 的核对结论修正了 `PDF-DIG-003` 的标注漏项——源 PDF 表格后确有独立段落“说明：巡检结果记录为“需维修”的设备已登记报修。”，原标注只有 3 块。已在 `make_annotations.py` 增加第 4 块并重新生成 `annotations/PDF-DIG-003.json`，`dataset_ver` 从 0.1.1 升到 0.1.2；`metrics.md` 补充了标题树口径说明。该变更不修改源 PDF 或 D 的业务代码。

## 1. 测试环境

| 项 | 值 |
|---|---|
| 操作系统 | Windows 11 家庭版 中文版 10.0.26300 |
| CPU / 内存 / GPU | Intel Core i7-14700HX（20 核 / 28 逻辑处理器）/ 约 16 GB / NVIDIA GeForce RTX 4060 Laptop GPU + Intel UHD Graphics |
| Java / Python / Node / MySQL | Java 21.0.13.1 / 评测脚本 Python 3.14.5（真实请求使用 Agent venv Python 3.13.2 + httpx）/ Node v22.23.2 / MySQL 8.4.10 |
| 模型模式 | OFF，model_ver=null（policy_id=1） |
| 解析器版本 | local |
| 冷/热启动 | 热启动；Agent 与 Java 均重启加载合并后代码（Agent PID 32344、Java PID 24188）；未测冷启动 |
| Web | Vite 5173（PID 20832），工作区源码已合并 `4c857b5` |

## 2. 样本与数据集

- 数据集版本：0.1.2；样本总数 20；有效结果 17；排除（ERROR）3。
- 3 个错误/边界样本（`ERR-CORRUPT-001`、`ERR-FAKE-001`、`EDGE-EMPTY-001`）仍在 `/v1/parse` 预检被拒收（415/415/422），按 `metrics.md` 记为 ERROR 并排除出指标分母。
- 全部 20 个样本经真实 HTTP API 重新受理/拒收；成功样本轮询到终态后读取发布版本 IR。完整请求号、耗时见 `evaluation/report/evidence/e2e/2026-12-24-r3/e2e-run.txt`。

## 3. 执行命令与复现

```powershell
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver local --run-id 3 --plan-id 1
```

执行结果：`evaluate.py` 退出 0，输出 `20 例: {'FAIL': 7, 'PASS': 10, 'ERROR': 3}`。`evaluate.py --self-test`、`contracts/check.py` 均通过。

## 4. 指标结果

数据取自 `evaluation/report/evaluation.json`（run_id=3，dataset_ver 0.1.2）。基线取 R2 报告值（dataset_ver 0.1.1）。

| metric_code | 阈值 | 基线（R2） | 候选（R3） | 单位 | 分子 / 分母 | 排除项 | 全局判定 |
|---|---|---|---|---|---|---|---|
| DIGIT_ACC | ≥ 0.99 | 0.9906 | 0.9919 | RATIO | 17921 / 18068 | 3 个 ERROR | PASS |
| CER_OCR | ≤ 0.05 | 0.0189 | 0.0189 | RATIO | 9 / 477 | 同上 3 例 | PASS |
| READING_ORDER | ≥ 0.90 | 0.9612 | 0.9613 | RATIO | 546 / 568 | 同上 3 例 | PASS（全局；单例 4 例未达） |
| HEADING_TREE | ≥ 0.85 | 0.9504 | 0.9504 | RATIO | 134 / 141 | 同上 3 例 | PASS（全局；单例 3 例未达） |
| STRUCT_COMPLETE | = 1.00 | 1.0000 | 1.0000 | RATIO | 17 / 17 | 同上 3 例 | PASS |
| ANCHOR_COMPLETE | = 1.00 | 1.0000 | 1.0000 | RATIO | 579 / 579 | 同上 3 例 | PASS |
| ASSET_IMAGE | ≥ 0.95 且漏提=0 | 1.0000 | 1.0000 | RATIO | 6 / 6（漏提 0） | 同上 3 例 | PASS |
| ASSET_TABLE | ≥ 0.95 且漏提=0 | 1.0000 | 1.0000 | RATIO | 8 / 8（漏提 0） | 同上 3 例 | PASS |
| ASSET_FORMULA | ≥ 0.95 且漏提=0 | 1.0000 | 1.0000 | RATIO | 1 / 1（漏提 0） | 同上 3 例 | PASS |
| ASSET_LINK | = 1.00 | 1.0000 | 1.0000 | RATIO | 16 / 16 | 同上 3 例 | PASS |
| LOWQ_RECALL | ≥ 0.90 | 1.0000 | 1.0000 | RATIO | 2 / 2（漏报 0、误报 0） | 同上 3 例 | PASS |
| TIME_100P | ≤ 180 s | 70.231 | 70.283 | SECOND | 70.283 / 1（PDF-DIG-100） | 同上 3 例 | PASS |

**全局 12 项指标全部达到阈值。** 按 `metrics.md` 第 4 节仍按单例判定：PASS 10 / FAIL 7 / ERROR 3，未全部通过。

## 5. 样例判定汇总

| verdict | 数量 | case_code 列表 |
|---|---|---|
| PASS | 10 | PDF-DIG-100、PDF-SCAN-002、IMG-IMG-001、DOC-DOCX-001、DOC-FORMULA-001、DOC-DOC-001、PPT-PPTX-001、XLS-XLSX-001、CSV-CSV-001、HTM-HTML-001 |
| FAIL | 7 | PDF-DIG-001、PDF-DIG-002、PDF-DIG-003、PDF-SCAN-001、PDF-MIX-001、TXT-TXT-001、MD-MD-001 |
| ERROR | 3 | ERR-CORRUPT-001、ERR-FAKE-001、EDGE-EMPTY-001 |
| PENDING | 0 | 无 |

### 5.1 失败样例明细

| case_code | verdict | 原因分类 | 实际（R3） | 请求号 / 版本 / 终态 / 耗时 | 说明 |
|---|---|---|---|---|---|
| PDF-DIG-001 | FAIL | 单例指标未达 | `failed_metrics=[DIGIT_ACC, READING_ORDER]`，cer=0.1750，structure_ok=true，资产无漏提/错提 | `eval-d9ef838a4f3e40229a49fc87` / rev 1 / DONE / 18.229 s | 与 R2 相同，待 D 收紧页内合并/拆分逻辑 |
| PDF-DIG-002 | FAIL | 单例指标未达 / 资产错提 | `failed_metrics=[DIGIT_ACC, READING_ORDER, HEADING_TREE]`，cer=0.0309，asset_extra=1（WARNED） | `eval-4c3bfa013bbe4f45af9fab4c` / rev 1 / WARNED / 12.088 s | 与 R2 相同；另有 `MISSING_TEXT` 误报额外 image 块 |
| PDF-DIG-003 | FAIL | 单例指标未达 | `failed_metrics=[DIGIT_ACC]`，cer=0.0241（原 0.4068 已因标注补全下降） | `eval-82b2429fcc6f4971891c4221` / rev 1 / DONE / 10.074 s | 标注补入独立说明段后仍差中文引号：候选为 ASCII `"需维修"`，源为 `“需维修”` |
| PDF-SCAN-001 | FAIL | 单例指标未达 | `failed_metrics=[HEADING_TREE]`，cer=0.0211（CER_OCR 通过） | `eval-8feca83257e74e3b86ca66f5` / rev 1 / DONE / 28.140 s | OCR 标题括号错位：`设备巡检明细表 (第二) 页)` |
| PDF-MIX-001 | FAIL | 单例指标未达 | `failed_metrics=[HEADING_TREE]`，cer=0.0062 | `eval-60dfe81df7d24156b3cd183a` / rev 1 / DONE / 14.101 s | OCR 标题多出尾部冒号：`扫描页：考勤说明 :` |
| TXT-TXT-001 | FAIL | 单例指标未达 | `failed_metrics=[READING_ORDER]`，cer=0.2037 | `eval-925d62e2aaf94ea494cc224a` / rev 1 / DONE / 4.062 s | 章节小标题与正文合并为 5 块（期望 9 块） |
| MD-MD-001 | FAIL | 单例指标未达 | `failed_metrics=[READING_ORDER]`，cer=0.5031 | `eval-de8aedb54fc74a20b7a4c2c8` / rev 1 / DONE / 4.051 s | 3 个列表项合并为一个 list 块且保留 `- ` 与反引号 |
| ERR-CORRUPT-001 | ERROR | 预期错误样例 | 415 `UNSUPPORTED_FORMAT`，未创建请求 | 无 | 符合预期，按规则排除 |
| ERR-FAKE-001 | ERROR | 预期错误样例 | 415 `UNSUPPORTED_FORMAT`，未创建请求 | 无 | 符合预期，按规则排除 |
| EDGE-EMPTY-001 | ERROR | 预期错误样例 | 422 `EMPTY_FILE`，未创建请求 | 无 | 符合预期，按规则排除 |

## 6. 关联验证

| 项 | 结果 | 说明 | 证据 |
|---|---|---|---|
| Agent 全量 pytest（合并后 `a898fbd`） | **1 failed, 145 passed**（155.15 s） | 唯一失败仍为 `tests/test_document_skills.py::test_parse_legacy_office`：`Presentations.Open : Failed.`（PowerPoint COM）。D 分支 `feature/doc-ocr-yxd` 的 `6a8c48e` 尚未合入 main；Word/Excel 旧格式通过 | `evaluation/report/evidence/e2e/2026-12-24-r3/agent-pytest-full.out.txt` |
| Java Maven test | **45 / 45 PASS**（BUILD SUCCESS，27.118 s） | 首次运行发现 E 的 `EvalBaselineIsolationTest` 硬编码 `dataset_ver=0.1.0`，与本轮 0.1.2 冲突；已改为校验语义化版本格式后复跑通过（仅改 E 自己的测试，不改 B 业务代码） | `evaluation/report/evidence/e2e/2026-12-24-r3/server-mvn-test.txt` |
| Web 单测与构建 | **Vitest 60 / 60 PASS + node access 11 / 11 PASS；`npm run build` 成功** | 验证 A 的 UI-V04 修复与新增工作台模块编译；build 仅有第三方 `"use client"` 忽略提示和 chunk >500 kB 警告 | `v04-r3.log`、`evaluation/report/evidence/e2e/2026-12-24-r3/web-build.txt` |
| UI-V04 复测 | **PASS（UI-H3-D01 已修复）** | 管理员 `e_admin` 打开他人结果仅走 `GET /v1/runs/{req}` + `/location?rev_no=1`，进入“仅定位 / 仅定位视图”，无 revisions/preview/export/assets 请求；所有者为 full、普通非所有者被拒、导出范围与竞态通过 | `evaluation/report/ui-v04-retest-r3-2026-12-24.md`、`evaluation/report/evidence/ui/ui-r3/` |
| 其他 UI-H3 项（V01/V02/V03/V05/V06/V07/V08） | 未随 `4c857b5` 重跑 | `4c857b5` 同时修改工作台预览与核心页面交互；旧结论来自 `7ed0304`，最终验收需补跑或明确注记风险 | `evaluation/report/ui-h3-acceptance.md` |

## 7. 复测记录

| 轮次 | 日期 | 候选提交 | 触发原因 | 结果 | 证据路径 |
|---|---|---|---|---|---|
| R1 + 公式样本 | 2026-12-24 | `7ed0304` + 未提交公式样本 | 首次真实端到端 + 补公式样本 | PASS 5 / FAIL 12 / ERROR 3；`ASSET_FORMULA=1.0` | `evaluation/report/evidence/e2e/2026-12-24/` |
| R2 | 2026-12-24 | `057392b`（本地 merge `16c224d`） | D 修复合入 main | PASS 10 / FAIL 7 / ERROR 3 | `evaluation/report/evidence/e2e/2026-12-24-r2/` |
| R3 | 2026-12-24 | `4c857b5`（本地 merge `a898fbd`）+ dataset 0.1.2 | A 推送 Agent/Server/UI-V04 修复后复测；补全 PDF-DIG-003 标注 | **PASS 10 / FAIL 7 / ERROR 3**；全局 12 项达标；Agent 145/1；JUnit 45/45；UI-V04 PASS | `evaluation/report/evidence/e2e/2026-12-24-r3/`、`evaluation/report/evidence/ui/ui-r3/` |

## 8. 结论

- 本轮结论：**按单例判定仍不通过**。全局 12 项指标全部达标，但仍有 7 个 FAIL；与 R2 相比无新增通过样例（`PDF-DIG-003` CER 因标注补全从 0.4068 降到 0.0241，但仍有引号差异未过）。
- 阻塞项：D 侧 7 个解析样例（其中 `PDF-DIG-003` 还需保留中文弯引号；`PDF-DIG-002` 需消除 `MISSING_TEXT` 误报 image 块）；D 的 PPTX COM 重试补丁 `6a8c48e` 仍未合入 main，Agent 单测 145 passed / 1 failed。
- 已解决：A 的 UI-V04 管理员仅定位缺陷（UI-H3-D01）在 `4c857b5` 修复并复测 PASS；Java JUnit 45/45 PASS；Web 测试与构建通过。
- 待办：D 按 `evaluation/report/handoff-to-d-r3-2026-12-24.md` 确认口径并修 7 个 FAIL + 合入 `6a8c48e`；修复后 E 跑 R4；如时间允许补跑其余 UI-H3 项并更新最终报告，再交 A 签收。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（填写人） | 宿家铭 | 不通过（R3：10 PASS / 7 FAIL / 3 ERROR；UI-V04 已通过） | 2026-12-24 |
| A 队长（签收） | 崔哲超 | 待复核 | 2026-12-24 |