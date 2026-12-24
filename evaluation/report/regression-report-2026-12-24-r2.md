# ParseDock 回归评测报告（R2 · 2026-12-24）

## 0. 报告信息

| 字段 | 内容 |
|---|---|
| 报告版本 / 日期 | R2 / 2026-12-24 |
| 填写人 | E · 宿家铭 |
| 评测轮次 | R2（D 修复合入 main 后复测） |
| 候选提交 | `origin/main` `057392b`（D 修复：版面合并、低质预警、旧版 DOC 图片等）；E 在本地 `test/e-junit-45-main` 以 `16c224d` 合并 main 后评测，业务代码同 `057392b`；未 push 此 merge |
| 基线提交 / 基线运行 | R1（`7ed0304` + 未提交公式样本，19 例 R1 + 1 例公式）；R1 结果见 `regression-report-2026-12-24.md` |
| 锁定方案 | plan_id=1，dataset_ver=0.1.1，metric_ver=1，script_ver=1，policy_id=1（本地命令参数与默认策略；未通过管理端锁定方案创建） |
| 对应 Evaluation JSON | `evaluation/report/evaluation.json`（run_id=2 → 本轮 20 例） |

> 注：D 的 `057392b` 直接改动了 E 维护的 `evaluation/cases/cases.json`、`evaluation/annotations/DOC-FORMULA-001.json` 与 `evaluation/datasets/DOC-FORMULA-001.docx`（其样本 sha256 为 `d4d588…`，与 E 分支不同）。本地合并时出现 3 处冲突，已按 E 分支版本解决（保留 E 分支可复现的生成脚本+标注+样本，sha256=`b7b4a178822b7728c5018fb26b65b6f93b3a973f9484d58b88fa4aadba26b309`），D 的业务代码与测试未做任何修改。E 分支样本在本轮真实 API 下 `DOC-FORMULA-001` 为 PASS（`ASSET_FORMULA=1/1`）。

## 1. 测试环境

| 项 | 值 |
|---|---|
| 操作系统 | Windows 11 家庭版 中文版 10.0.26300 |
| CPU / 内存 / GPU | Intel Core i7-14700HX（20 核 / 28 逻辑处理器）/ 约 16 GB / NVIDIA GeForce RTX 4060 Laptop GPU + Intel UHD Graphics |
| Java / Python / Node / MySQL 版本 | Java 21.0.13.1 / 评测脚本 Python 3.14.5（真实请求用 Agent venv Python 3.13.2 + httpx）/ Node 22.23.2 / MySQL 8.4.10 |
| 模型模式（OFF / LOCAL / EXTERNAL）与 model_ver | OFF，model_ver=null（policy_id=1） |
| 解析器版本 parser_ver | local |
| 是否冷启动 / 热启动 | 热启动；Agent 在本轮合并代码后重新启动（uvicorn 8000），未测冷启动 |

## 2. 样本与数据集

- 数据集版本：0.1.1；样本总数：20；本轮有效结果数：17；排除（ERROR）数：3。
- 3 个错误/边界样本（`ERR-CORRUPT-001`、`ERR-FAKE-001`、`EDGE-EMPTY-001`）仍在 `/v1/parse` 预检被拒收（415/415/422），按 `metrics.md` 记为 ERROR 并排除出指标分母，不是待修失败。
- 20 个样本均为仓库内合成样本；本轮全部样本均已通过真实 API 重新受理/拒收并落盘。

## 3. 执行命令与复现

```powershell
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver local --run-id 2 --plan-id 1
```

执行结果：`evaluate.py` 退出 0，输出：

```text
OK: 已输出 evaluation\report\evaluation.json（20 例: {'FAIL': 7, 'PASS': 10, 'ERROR': 3}）
```

真实请求：重新启动加载合并后代码的 Agent（8000），Java（8080）与 MySQL 沿用；以新测试用户 `e_eval_95c430ae` 走真实 HTTP API + CSRF，对全部 20 例重新调用 `POST /v1/parse`，成功样本轮询 `GET /v1/runs/{request_no}` 到终态后读取 `GET /v1/runs/{request_no}/revisions/{rev_no}` 得到 IR。完整环境、请求号与耗时见 `evaluation/report/evidence/e2e/2026-12-24-r2/`。

## 4. 指标结果

数据取自 `evaluation/report/evaluation.json` 的 `metrics`（run_id=2）。阈值取自 `evaluation/metrics.md` 第 3 节；基线值为 R1 报告值（R1 19 例+公式样本）。零分母记 `null` 并注明原因；本轮无缺测。

| metric_code | 阈值 | 基线值（R1） | 候选值（R2） | 单位 | 分子 / 分母 | 排除项 | 判定（全局） |
|---|---|---|---|---|---|---|---|
| DIGIT_ACC | ≥ 0.99 | 0.8141 | 0.9906 | RATIO | 17875 / 18044 | 3 个 ERROR | PASS |
| CER_OCR | ≤ 0.05 | 0.0797 | 0.0189 | RATIO | 9 / 477 | 同上 3 例 | PASS |
| READING_ORDER | ≥ 0.90 | 0.9630 | 0.9612 | RATIO | 545 / 567 | 同上 3 例 | PASS（全局；单例仍有 4 例未达） |
| HEADING_TREE | ≥ 0.85 | 0.8936 | 0.9504 | RATIO | 134 / 141 | 同上 3 例 | PASS（全局；单例仍有 3 例未达） |
| STRUCT_COMPLETE | = 1.00 | 1.0000 | 1.0000 | RATIO | 17 / 17 | 同上 3 例 | PASS |
| ANCHOR_COMPLETE | = 1.00 | 1.0000 | 1.0000 | RATIO | 579 / 579 | 同上 3 例 | PASS |
| ASSET_IMAGE | ≥ 0.95 且漏提=0 | 0.8333 | 1.0000 | RATIO | 6 / 6（漏提 0） | 同上 3 例 | PASS |
| ASSET_TABLE | ≥ 0.95 且漏提=0 | 0.8750 | 1.0000 | RATIO | 8 / 8（漏提 0） | 同上 3 例 | PASS |
| ASSET_FORMULA | ≥ 0.95 且漏提=0 | 1.0000 | 1.0000 | RATIO | 1 / 1（漏提 0） | 同上 3 例 | PASS |
| ASSET_LINK | = 1.00 | 1.0000 | 1.0000 | RATIO | 16 / 16 | 同上 3 例 | PASS |
| LOWQ_RECALL | ≥ 0.90 | 0.0000 | 1.0000 | RATIO | 2 / 2（漏报 0、误报 0） | 同上 3 例 | PASS |
| TIME_100P | ≤ 180 s | 68.27 | 70.231 | SECOND | 70.231 / 1（PDF-DIG-100） | 同上 3 例 | PASS |

**全局 12 项指标全部达到阈值。** 但按 `metrics.md` 第 4 节，单例只要任一适用指标未达阈值即判 FAIL，因此仍需看第 5 节逐例结果：本轮 PASS 10 / FAIL 7 / ERROR 3，**未全部通过**。

## 5. 样例判定汇总

| verdict | 数量 | case_code 列表 |
|---|---|---|
| PASS | 10 | PDF-DIG-100、PDF-SCAN-002、IMG-IMG-001、DOC-DOCX-001、DOC-FORMULA-001、DOC-DOC-001、PPT-PPTX-001、XLS-XLSX-001、CSV-CSV-001、HTM-HTML-001 |
| FAIL | 7 | PDF-DIG-001、PDF-DIG-002、PDF-DIG-003、PDF-SCAN-001、PDF-MIX-001、TXT-TXT-001、MD-MD-001 |
| ERROR | 3 | ERR-CORRUPT-001、ERR-FAKE-001、EDGE-EMPTY-001 |
| PENDING | 0 | 无 |

与 R1 相比，原 12 个 FAIL 中已有 5 个转为 PASS：`PDF-DIG-100`、`PDF-SCAN-002`、`IMG-IMG-001`、`DOC-DOC-001`、`PPT-PPTX-001`；原 3 个 ERROR 仍为预期拒收；公式样本 `DOC-FORMULA-001` 保持 PASS。

### 5.1 失败样例明细

| case_code | verdict | 原因分类 | 预期 | 实际（R2） | 复现步骤 / 请求与版本 | 根因 | 复测结论 |
|---|---|---|---|---|---|---|---|
| PDF-DIG-001 | FAIL | 单例指标未达 | 数字版 PDF 文本层直抽；DIGIT_ACC/READING_ORDER 达标 | `failed_metrics=[DIGIT_ACC, READING_ORDER]`，cer=0.1750，structure_ok=true，资产无漏提/错提 | `eval-35dfac23ceb14cfe8a755291` / rev 1 / DONE / 16.136 s | 待 D 排查（文本准确率与阅读顺序仍单例未达） | R2 / FAIL |
| PDF-DIG-002 | FAIL | 单例指标未达 / 资产错提 | 双栏阅读顺序、图片外置回链；DIGIT_ACC/HEADING_TREE/READING_ORDER 达标，无错提 | `failed_metrics=[DIGIT_ACC, READING_ORDER, HEADING_TREE]`，cer=0.0309，asset_extra=1，structure_ok=true | `eval-a0955e24255a4d65b49b15af` / rev 1 / WARNED / 10.067 s | 待 D 排查（数字准确率、阅读顺序、标题树及 1 个错提资产） | R2 / FAIL |
| PDF-DIG-003 | FAIL | 单例指标未达 | 跨页表格多锚点、单份资产；DIGIT_ACC 达标 | `failed_metrics=[DIGIT_ACC]`，cer=0.4068，structure_ok=true，资产无漏提/错提 | `eval-c9afda1b39f647d6b96e967e` / rev 1 / DONE / 10.068 s | 待 D 排查（文本准确率偏差较大） | R2 / FAIL |
| PDF-SCAN-001 | FAIL | 单例指标未达 | 扫描 PDF 走 OCR；CER_OCR/HEADING_TREE 达标，表格资产回链 | `failed_metrics=[HEADING_TREE]`，cer=0.0211（CER_OCR 已通过），structure_ok=true，资产无漏提/错提 | `eval-c05bf98733d04df9a28edb91` / rev 1 / DONE / 30.132 s | 待 D 排查（剩余标题树未达） | R2 / FAIL |
| PDF-MIX-001 | FAIL | 单例指标未达 | 混合 PDF 按页分流，标题树正确 | `failed_metrics=[HEADING_TREE]`，cer=0.0062，structure_ok=true，资产无漏提/错提 | `eval-0661b7927ace4bcb928a0781` / rev 1 / DONE / 14.082 s | 待 D 排查（剩余标题树未达） | R2 / FAIL |
| TXT-TXT-001 | FAIL | 单例指标未达 | 纯文本多段还原，READING_ORDER 达标 | `failed_metrics=[READING_ORDER]`，cer=0.2037，structure_ok=true | `eval-e5518e329b974962a03cd3d8` / rev 1 / DONE / 4.049 s | 待 D 排查（段落阅读顺序/切分与标注不一致） | R2 / FAIL |
| MD-MD-001 | FAIL | 单例指标未达 | Markdown 标题树、代码块/列表，READING_ORDER 达标 | `failed_metrics=[READING_ORDER]`，cer=0.5031，structure_ok=true | `eval-ec35195ae0ba49fda9415e26` / rev 1 / DONE / 4.053 s | 待 D 排查（Markdown 文本/顺序差异较大） | R2 / FAIL |
| ERR-CORRUPT-001 | ERROR | 预期错误样例 | 预检拒收，不产出脏版本 | `/v1/parse` 返回 415 `UNSUPPORTED_FORMAT`，未创建请求 | 无 request_no | 符合预期，按规则计 ERROR 并排除 | R2 / 通过预期 |
| ERR-FAKE-001 | ERROR | 预期错误样例 | 伪装扩展名按签名拒收 | `/v1/parse` 返回 415 `UNSUPPORTED_FORMAT`，未创建请求 | 无 request_no | 符合预期，按规则计 ERROR 并排除 | R2 / 通过预期 |
| EDGE-EMPTY-001 | ERROR | 预期错误样例 | 0 字节文件拒收，不建任务 | `/v1/parse` 返回 422 `EMPTY_FILE`，未创建请求 | 无 request_no | 符合预期，按规则计 ERROR 并排除 | R2 / 通过预期 |

（上表只列 7 个 FAIL + 3 个 ERROR；10 个 PASS 的完整请求号与耗时见 `evidence/e2e/2026-12-24-r2/e2e-run.txt`。）

## 6. Agent 单测与关联项

| 项 | 结果 | 说明 | 证据 |
|---|---|---|---|
| Agent 全量 pytest（合并后 `16c224d`，业务代码同 `057392b`） | **1 failed, 143 passed**（134.55 s） | 失败项仍为 `tests/test_document_skills.py::test_parse_legacy_office`：`Presentations.Open : Failed.`（PowerPoint COM）；Word/Excel 旧格式通过。D 分支 `origin/feature/doc-ocr-yxd` 上有 `6a8c48e fix(agent): 为 PPTX COM 转换增加重试`，但该提交**不在 main `057392b` 中**，需 D/A 通过 PR 合入后 E 复跑确认 | `agent-pytest-full.out.txt`、`agent-pytest-legacy-office.txt`（单测失败项单独复跑日志） |
| Java JUnit | 历史 45/45（main `8ba8f3f`） | `057392b` 未改 `server/` 代码；本轮未重跑 JUnit，待最终 R3/R4 统一复跑 | `evaluation/report/junit-acceptance-run-2026-12-24.md` |
| UI-H3 / UI-V04 | 仍为 P0 FAIL（未复测） | `057392b` 未改 `web/` 代码；管理员仅定位权限缺陷仍待 A/C 修复，修复后 E 复测 UI-V04 | `evaluation/report/ui-h3-acceptance.md` |

## 7. 复测记录

| 轮次 | 日期 | 候选提交 | 触发原因 | 复测 case | 结果 | 证据路径 |
|---|---|---|---|---|---|---|
| R1 + 公式样本 | 2026-12-24 | `7ed0304` + 未提交公式样本 | 首次真实端到端（19 例）+ 补公式样本 | 20 例 | PASS 5 / FAIL 12 / ERROR 3；`ASSET_FORMULA=1.0` | `evaluation/report/evidence/e2e/2026-12-24/` |
| R2 | 2026-12-24 | `057392b`（本地 merge `16c224d`） | D 修复版面合并/低质预警/旧版 DOC 图片等合入 main 后复测 | 全部 20 例重新真实 API 运行 | **PASS 10 / FAIL 7 / ERROR 3**；全局 12 项指标全部达标，但 7 个单例仍 FAIL | `evaluation/report/evidence/e2e/2026-12-24-r2/` |

## 8. 结论

- 本轮复测结论：**不通过（按单例判定）**。D 的修复使全局 12 项指标全部达到阈值，20 例从 R1 的 5 PASS 提升到 **10 PASS**，5 个原失败样例（`PDF-DIG-100`、`PDF-SCAN-002`、`IMG-IMG-001`、`DOC-DOC-001`、`PPT-PPTX-001`）已通过；公式样本 `DOC-FORMULA-001` 保持 PASS，3 个 ERROR 仍为预期拒收。
- 但按 `evaluation/metrics.md` 第 4 节，单例任一适用指标未达即 FAIL：仍有 **7 个 FAIL**（`PDF-DIG-001`、`PDF-DIG-002`、`PDF-DIG-003`、`PDF-SCAN-001`、`PDF-MIX-001`、`TXT-TXT-001`、`MD-MD-001`），因此本轮不能判为全部通过；需 D 继续修这 7 例后 E 复跑 R3。
- 另有 Agent 单测 `test_parse_legacy_office` 仍失败（143 passed / 1 failed）：D 分支 `6a8c48e` 的 PPTX COM 重试补丁未合入 main，请 D/A 先合入再复跑；UI-V04 管理员仅定位访问仍待 A/C 修复复测。
- 是否满足 H4 交付：**否**。需 7 个 FAIL 修复（或与 A 确认单例判定口径）后由 E 重跑 20 例并更新 R3 报告，再交 A 签收。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（填写人） | 宿家铭 | 不通过（R2：10 PASS / 7 FAIL / 3 ERROR；全局 12 项指标达标，但 7 个单例 FAIL） | 2026-12-24 |
| A 队长（签收） | 崔哲超 | 待复核 | 2026-12-24 |