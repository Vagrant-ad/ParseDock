# ParseDock 回归评测报告（R4 · 2026-12-24）

## 0. 报告信息

| 字段 | 内容 |
|---|---|
| 报告版本 / 日期 | R4（最终轮）/ 2026-12-24 |
| 填写人 | E · 宿家铭 |
| 评测轮次 | R4（D 修复 PR #18 与 A 新功能合入 main 后的最终真实端到端复测） |
| 候选提交 | `origin/main` `0714f3e`（Merge PR #18 `fix/d-r3-parsing-fails`；包含 PR #17 `a4dd66f`、`23ed2b2`、`d508b10`、`8766cce`）；本地 `test/e-junit-45-main` 以 `d4bb869` 合并，业务代码同 `0714f3e` |
| 基线提交 / 基线运行 | R3（`4c857b5`，dataset_ver 0.1.2，10 PASS / 7 FAIL / 3 ERROR）；R3 报告见 `regression-report-2026-12-24-r3.md` |
| 锁定方案 | plan_id=1，dataset_ver=0.1.2，metric_ver=1，script_ver=1，policy_id=1 |
| 对应 Evaluation JSON | `evaluation/report/evaluation.json`（run_id=4） |

> 数据说明：dataset_ver=0.1.2 沿用 R3 修正后的 20 个样本；`PDF-DIG-003` 标注补入源 PDF 表格后的独立“说明”段（中文弯引号），`metrics.md` 标题树口径明确不做标点/空白归一化。R4 的 20 例全部经真实 HTTP API 重新解析，非复用 R3 结果。

## 1. 测试环境

| 项 | 值 |
|---|---|
| 操作系统 | Windows 11 家庭版 中文版 10.0.26300 |
| CPU / 内存 / GPU | Intel Core i7-14700HX（20 核 / 28 逻辑处理器）/ 约 16 GB / NVIDIA GeForce RTX 4060 Laptop GPU + Intel UHD Graphics |
| Java / Python / Node / MySQL | Java 21.0.13.1 / 评测脚本 Python 3.14.5（真实请求用 Agent venv Python 3.13.2 + httpx）/ Node v22.23.2 / MySQL 8.4.10 |
| 模型模式 | OFF，model_ver=null（policy_id=1） |
| 解析器版本 | local |
| 冷/热启动 | 热启动；Agent 与 Java 均重启加载 `0714f3e` 对应代码（Agent PID 29132、Java PID 39488）；未测冷启动 |
| Web | Vite 5173（PID 20832），工作区源码为 `0714f3e` |

## 2. 样本与数据集

- 数据集版本：0.1.2；样本总数 20；有效结果数 17；排除（ERROR）数 3。
- 3 个错误/边界样本 `ERR-CORRUPT-001`（415 `UNSUPPORTED_FORMAT`）、`ERR-FAKE-001`（415 `UNSUPPORTED_FORMAT`）、`EDGE-EMPTY-001`（422 `EMPTY_FILE`）仍在 `/v1/parse` 预检被拒收，按 `metrics.md` 记为 ERROR 并排除出指标分母，符合预期。
- 17 个有效样本状态：16 个 DONE、1 个 WARNED（`PDF-SCAN-002`，低质页预警标注匹配）；无 FAILED、无 PENDING。
- 全部 20 例的请求号、状态与耗时见 `evaluation/report/evidence/e2e/2026-12-24-r4/e2e-run.txt`。

## 3. 执行命令与复现

```powershell
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver local --run-id 4 --plan-id 1
```

执行结果：`evaluate.py` 退出 0，输出 `20 例: {'PASS': 17, 'ERROR': 3}`。`contracts/check.py`、`evaluate.py --self-test` 均通过。

真实请求：以新测试用户走真实 HTTP API + CSRF，对全部 20 例重新调用 `POST /v1/parse`；成功样本轮询 `GET /v1/runs/{request_no}` 到终态后读取 `GET /v1/runs/{request_no}/revisions/{rev_no}` 得到 IR。完整环境、请求号与耗时见 `evaluation/report/evidence/e2e/2026-12-24-r4/`。

## 4. 指标结果

数据取自 `evaluation/report/evaluation.json`（run_id=4，dataset_ver 0.1.2）。基线取 R3 报告值。

| metric_code | 阈值 | 基线（R3） | 候选（R4） | 单位 | 分子 / 分母 | 排除项 | 判定 |
|---|---|---|---|---|---|---|---|
| DIGIT_ACC | ≥ 0.99 | 0.9919 | **0.9991** | RATIO | 18051 / 18068 | 3 个 ERROR | PASS |
| CER_OCR | ≤ 0.05 | 0.0189 | **0.0084** | RATIO | 4 / 477 | 同上 3 例 | PASS |
| READING_ORDER | ≥ 0.90 | 0.9613 | **0.9965** | RATIO | 566 / 568 | 同上 3 例 | PASS |
| HEADING_TREE | ≥ 0.85 | 0.9504 | **0.9929** | RATIO | 140 / 141 | 同上 3 例 | PASS |
| STRUCT_COMPLETE | = 1.00 | 1.0000 | **1.0000** | RATIO | 17 / 17 | 同上 3 例 | PASS |
| ANCHOR_COMPLETE | = 1.00 | 1.0000 | **1.0000** | RATIO | 584 / 584 | 同上 3 例 | PASS |
| ASSET_IMAGE | ≥ 0.95 且漏提=0 | 1.0000 | **1.0000** | RATIO | 6 / 6（漏提 0） | 同上 3 例 | PASS |
| ASSET_TABLE | ≥ 0.95 且漏提=0 | 1.0000 | **1.0000** | RATIO | 8 / 8（漏提 0） | 同上 3 例 | PASS |
| ASSET_FORMULA | ≥ 0.95 且漏提=0 | 1.0000 | **1.0000** | RATIO | 1 / 1（漏提 0） | 同上 3 例 | PASS |
| ASSET_LINK | = 1.00 | 1.0000 | **1.0000** | RATIO | 15 / 15 | 同上 3 例 | PASS |
| LOWQ_RECALL | ≥ 0.90 | 1.0000 | **1.0000** | RATIO | 2 / 2（漏报 0、误报 0） | 同上 3 例 | PASS |
| TIME_100P | ≤ 180 s | 70.283 | **72.281** | SECOND | 72.281 / 1（PDF-DIG-100） | 同上 3 例 | PASS |

**全局 12 项指标全部达到阈值，逐例判定 17 PASS / 3 ERROR / 0 FAIL。** `ASSET_LINK` 分母由 16 降为 15，是因为 `PDF-DIG-002` 的 `MISSING_TEXT` 误报额外 image 块已被 D 修复，资产总数回到标注应有的 15 个，且 15/15 全部回链正确。

## 5. 样例判定汇总

| verdict | 数量 | case_code 列表 |
|---|---|---|
| PASS | 17 | PDF-DIG-001、PDF-DIG-002、PDF-DIG-003、PDF-DIG-100、PDF-SCAN-001、PDF-SCAN-002、PDF-MIX-001、IMG-IMG-001、DOC-DOCX-001、DOC-FORMULA-001、DOC-DOC-001、PPT-PPTX-001、XLS-XLSX-001、CSV-CSV-001、HTM-HTML-001、TXT-TXT-001、MD-MD-001 |
| FAIL | 0 | 无 |
| ERROR | 3 | ERR-CORRUPT-001、ERR-FAKE-001、EDGE-EMPTY-001（均为预期预检拒收） |
| PENDING | 0 | 无 |

### 5.1 与 R3 相比的修复

原 R3 的 7 个 FAIL 在 R4 **全部转为 PASS**：

- `PDF-DIG-001`（`eval-2b23c60bd412462ab9d4319f` / DONE / 16.222 s）：DIGIT_ACC、READING_ORDER 达标；
- `PDF-DIG-002`（`eval-a25c3c63d0744957b09c56ea` / DONE / 10.088 s）：DIGIT_ACC、READING_ORDER、HEADING_TREE 达标，且 `MISSING_TEXT` 误报消失、无多余 image 块；
- `PDF-DIG-003`（`eval-1a5b517cc0ac49ba917ab307` / DONE / 10.074 s）：DIGIT_ACC 达标，中文弯引号保留正确；
- `PDF-SCAN-001`（`eval-5a5fa34c693043ba8a3ac0b7` / DONE / 26.131 s）：HEADING_TREE 达标，OCR 标题括号/全半角已修正；
- `PDF-MIX-001`（`eval-24e06b24f1ce418e8e8b9635` / DONE / 12.091 s）：HEADING_TREE 达标，OCR 标题尾部冒号已清理；
- `TXT-TXT-001`（`eval-fba4c231ed9e4fd9a53b7822` / DONE / 6.054 s）：READING_ORDER 达标，章节小标题不再与正文合并；
- `MD-MD-001`（`eval-495e3c1be6d9448ca545f4cd` / DONE / 6.061 s）：READING_ORDER 达标，列表项与 `- ` / 反引号按标注还原。

其余 10 个 R3 PASS 样例保持 PASS：`PDF-DIG-100`（`eval-be664eed564a4a8f9b51089b`，72.281 s）、`PDF-SCAN-002`（`eval-0aa078f5646842f9ae02404d`，WARNED）、`IMG-IMG-001`（`eval-b46655d5306f40f78625ca3c`）、`DOC-DOCX-001`（`eval-691372ea2cae407daf2617e0`）、`DOC-FORMULA-001`（`eval-bf17c44a48994e0199346dc6`）、`DOC-DOC-001`（`eval-a02f4309a6ce4e909443db2d`）、`PPT-PPTX-001`（`eval-ea7c9a0dcb7042c88c448778`）、`XLS-XLSX-001`（`eval-4c8ea389c8de42f9a32ad03a`）、`CSV-CSV-001`（`eval-cd450971414040ea9c709abb`）、`HTM-HTML-001`（`eval-cffa4e79e5494c319e75f1bb`）。

### 5.2 ERROR 样例（预期拒收）

| case_code | verdict | 实际 | 判定 |
|---|---|---|---|
| ERR-CORRUPT-001 | ERROR | `/v1/parse` 415 `UNSUPPORTED_FORMAT`，未创建请求 | 符合预期，按规则排除 |
| ERR-FAKE-001 | ERROR | `/v1/parse` 415 `UNSUPPORTED_FORMAT`，未创建请求 | 符合预期，按规则排除 |
| EDGE-EMPTY-001 | ERROR | `/v1/parse` 422 `EMPTY_FILE`，未创建请求 | 符合预期，按规则排除 |

## 6. 关联验证

| 项 | 结果 | 说明 | 证据 |
|---|---|---|---|
| Agent 全量 pytest（合并后 `d4bb869`，业务代码同 `0714f3e`） | **152 passed, 0 failed**（206.89 s） | 包含 PPTX COM 重试与 R3 七项解析修复新增测试；仅有既有 pydantic/docling DeprecationWarning | `evaluation/report/evidence/e2e/2026-12-24-r4/agent-pytest-full.out.txt` |
| Java Maven test | **45 / 45 PASS**（BUILD SUCCESS，25.525 s） | 在 `0714f3e` 合并后复跑 | `evaluation/report/evidence/e2e/2026-12-24-r4/server-mvn-test.txt` |
| Web 单测 | **Vitest 60 / 60 PASS + node access 11 / 11 PASS** | 在 `0714f3e` 合并后复跑 | `evaluation/report/evidence/e2e/2026-12-24-r4/web-test.txt` |
| Web 构建 | **`npm run build` 成功**（5.82 s） | 仅有 chunk > 500 kB 警告，无错误 | `evaluation/report/evidence/e2e/2026-12-24-r4/web-build.txt` |
| 契约与脚本自测 | `contracts/check.py` 通过；`evaluate.py --self-test` 通过 | 合并后复跑 | 本次终端输出 |
| UI-V04 复测 | **PASS** | 管理员打开他人结果仅走 `GET /v1/runs/{req}` + `/location?rev_no=1`，进入“仅定位”视图；无 revisions/preview/export/assets 请求；所有者切换/导出、竞态、普通非所有者拒绝通过 | `evaluation/report/ui-v04-retest-r4-2026-12-24.md`、`evaluation/report/evidence/ui/ui-r4/` |
| UI-H3 其余项（V01/V02/V03/V05/V06/V07/V08）最终前端全量补跑 | **全部 PASS** | 在 `0714f3e` 最终前端上补跑全部 7 项：Token/公共组件、AppShell 三视口、工作台定位与独立滚动、公共状态与键盘、管理页视觉一致性与动效、真实注册→上传→解析→打开结果与拒收/失败路径、build/tsc/静态边界均通过。V03 注记：新版翻页后保留选中上下文并显示“回到第 1 页”，画布无残留高亮；旧脚本 `pageSwitchNoStale` 因选中数不为 0 记 false，已按截图人工复核并建议 A 知悉该交互变更 | `evaluation/report/ui-r4-full-recheck-2026-12-24.md`、`evaluation/report/evidence/ui/ui-r4full/` |
| 两类专项模拟接收（handoff table / chart） | **PASS** | 所有者调用 `POST /v1/handoff/table`（PDF-DIG-003 block 3，TABLE）返回 200 及 `assets/3.csv` 受控下载（1111 B，text/csv）；调用 `POST /v1/handoff/chart`（PDF-DIG-002 block 6，IMAGE）返回 200 及 `assets/6.png` 受控下载（3219 B，image/png）；类型不匹配 422 `HANDOFF_TYPE_MISMATCH`、不存在 404、未登录 401、管理员访问他人结果 404 | `evaluation/report/r4-special-handoff-eval-recheck-2026-12-24.md`、`evaluation/report/evidence/e2e/2026-12-24-r4-extra/handoff-api.json` |
| 评测失败回查 | **PASS** | 本地测试库构造 FAILED 评测记录（非真实 worker 异常注入）：管理员 `GET /v1/eval/runs/{id}` 返回 200、`status=FAILED` 与完整 `failure_reason`，运行列表 status=FAILED；未登录 401、普通用户 403；`/evals` 页面告警区显示“评测失败”与失败原因；测试后已清理记录 | `evaluation/report/r4-special-handoff-eval-recheck-2026-12-24.md`、`evaluation/report/evidence/e2e/2026-12-24-r4-extra/` |

## 7. 复测记录

| 轮次 | 日期 | 候选提交 | 触发原因 | 结果 | 证据路径 |
|---|---|---|---|---|---|
| R1 + 公式样本 | 2026-12-24 | `7ed0304` + 未提交公式样本 | 首次真实端到端 + 补公式样本 | PASS 5 / FAIL 12 / ERROR 3；`ASSET_FORMULA=1.0` | `evaluation/report/evidence/e2e/2026-12-24/` |
| R2 | 2026-12-24 | `057392b`（本地 merge `16c224d`） | D 第一批修复合入 main | PASS 10 / FAIL 7 / ERROR 3 | `evaluation/report/evidence/e2e/2026-12-24-r2/` |
| R3 | 2026-12-24 | `4c857b5`（本地 merge `a898fbd`）+ dataset 0.1.2 | A UI-V04 修复后复测；补全 PDF-DIG-003 标注 | PASS 10 / FAIL 7 / ERROR 3；UI-V04 PASS | `evaluation/report/evidence/e2e/2026-12-24-r3/`、`evaluation/report/evidence/ui/ui-r3/` |
| R4（最终） | 2026-12-24 | `0714f3e`（PR #18 合入后；本地 merge `d4bb869`） | D 修复 7 个 FAIL + PR #17 PPTX 重试 + A 新功能后最终复测；补跑最终前端其余 UI 项 | **PASS 17 / FAIL 0 / ERROR 3**；12 项指标全达标；Agent 152/0；JUnit 45/45；Web 60+11 与 build 通过；UI-V01~V08 全部 PASS（V03 交互变更已注记） | `evaluation/report/evidence/e2e/2026-12-24-r4/`、`evaluation/report/evidence/ui/ui-r4/`、`evaluation/report/evidence/ui/ui-r4full/` |

## 8. 结论

- **最终回归结论：通过。** 20 个样本中 17 个有效样本全部 PASS、3 个预期错误/边界样本按规则记为 ERROR 并排除，无 FAIL；全局 12 项指标全部达到阈值；R3 的 7 个 FAIL 已全部修复。
- Agent 全量 pytest **152 passed / 0 failed**；Java **45/45**；Web 单测与构建通过；UI-V04 最终复测 PASS（UI-H3-D01 已修复）；在最终前端补跑的其余 UI 项 **UI-V01/V02/V03/V05/V06/V07/V08 全部 PASS**，即 **UI-V01~UI-V08 全项 PASS**。
- 范围说明：UI-V03 的新版工作台在翻页后保留选中上下文并显示“回到第 1 页”，画布无残留旧高亮；这与 UI-H3 旧记录“换页清空选中”的字面口径不同，属交互变更，建议 A 签收时知悉/确认。其余 UI 项按原验收矩阵实测通过，详见 `ui-r4-full-recheck-2026-12-24.md`。
- 补充验收：`docs/archive/README-original.md` 第 8 节 E「桌面端与 API」中的**两类专项模拟接收**（`/v1/handoff/table`、`/v1/handoff/chart`，含受控下载与负例）与**评测失败回查**（管理员失败详情 API、运行列表、权限边界及 `/evals` 页面失败提示展示）均 **PASS**；失败回查采用本地测试库构造 FAILED 记录验证展示链路，真实 worker 异常写入路径未强行触发，详见 `r4-special-handoff-eval-recheck-2026-12-24.md`。
- 交付状态：E 的评测脚本、20 份结果、R4 报告、证据、UI-V04 复测、UI 全项补跑及专项交接/失败回查记录已更新；待提交并推送至 E 分支后由 A 签收。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（填写人） | 宿家铭 | **通过（R4：17 PASS / 0 FAIL / 3 ERROR，预期拒收，12 项指标全部达标；UI-V04 PASS）** | 2026-12-24 |
| A 队长（签收） | 崔哲超 | 待复核 | 2026-12-24 |