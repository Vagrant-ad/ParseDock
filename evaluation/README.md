# E · 测试与质量评估 —— 交付说明

角色：E · 宿家铭（验收）。维护范围：`server/src/test`、`evaluation`、`tests`。
本文说明 `evaluation/` 下每份交付物的用途、给谁用、怎么复现。指标口径与字段约束以 `metrics.md` 和 `contracts/openapi.json`、`contracts/ir.schema.json` 为准。

## 1. 目录与文件

```text
evaluation/
├── README.md                        本文：交付说明
├── metrics.md                       评测规范：12 项指标口径、PASS/FAIL/ERROR 判定、数据格式
├── junit-test-cases.md              服务端 JUnit 用例清单（10 类，交给 B）
├── cases/cases.json                 样本清单：20 个 case（dataset_ver=0.1.2），status=ready，已含 source/sha256
├── cases/collection-guide.md        样本采集指南（替换真实文件或手工补造时参考）
├── cases/generate_dataset.py        样本生成脚本（20 个合成样本可复现，含 DOC-FORMULA-001）
├── cases/make_annotations.py        标注导出脚本（按生成脚本原文导出 20 份基线标注）
├── datasets/                        20 个样本文件（自造合成，无版权/隐私问题）
├── annotations/
│   ├── _template.json               人工标注模板（复制为 <case_code>.json 填写，交给 D）
│   └── <case_code>.json             20 份标注（合成样本基线标注，由 make_annotations.py 导出）
├── scripts/
│   ├── validate_ir.py               IR / Candidate 结构、锚点、回链校验
│   └── evaluate.py                  指标计算，输出 Evaluation 结构 JSON
├── results/
│   ├── _template.json               运行结果模板
│   └── <case_code>.json             2026-12-24 R4 最终真实端到端重跑结果（20 份；R1~R3 结果可在 git 历史中查看）
├── report/
│   ├── regression-report-template.md   回归报告模板（填完交 A）
│   ├── regression-report-2026-12-24.md R1 真实端到端回归报告（历史记录：20 例：5 PASS / 12 FAIL / 3 ERROR）
│   ├── regression-report-2026-12-24-r2.md R2 回归报告（057392b：10 PASS / 7 FAIL / 3 ERROR；全局 12 项指标达标，但 7 个单例 FAIL）
│   ├── regression-report-2026-12-24-r3.md R3 回归报告（4c857b5 合并后复测 + dataset 0.1.2：10 PASS / 7 FAIL / 3 ERROR；UI-V04 已通过）
│   ├── regression-report-2026-12-24-r4.md R4 最终回归报告（0714f3e：17 PASS / 0 FAIL / 3 ERROR；12 项指标全达标；UI-V04 PASS）
│   ├── handoff-to-d-2026-12-24.md      E → D：R1 的 12 个 FAIL 样例与 Agent 单测问题清单（历史）
│   ├── handoff-to-d-r2-2026-12-24.md   E → D：R2 剩余 7 个 FAIL、Agent 单测未合入分支说明（历史）
│   ├── handoff-to-d-r3-2026-12-24.md   E → D：R3 剩余 7 个 FAIL、标题/OCR 口径确认与 PDF-DIG-003 标注修正说明（历史）
│   ├── evaluation.json                 最新真实端到端 R4 指标输出（20 例，run_id=4）
│   ├── ui-acceptance-template.md       UI 验收记录表（UI-V01~UI-V08，按 frontend-uiux-spec 填）
│   ├── ui-h1-acceptance.md             UI-H1 首轮记录：UI-V08 PASS，其余 NOT RUN（2026-12-22）
│   ├── ui-h3-acceptance.md             UI-H3 真实服务验收记录（2026-12-24，历史：UI-V01~V03/V05~V08 PASS，UI-V04 FAIL）
│   ├── ui-v04-retest-r3-2026-12-24.md  UI-V04 复测记录（A 修复 4c857b5 后：PASS，UI-H3-D01 已修复）
│   ├── ui-v04-retest-r4-2026-12-24.md  UI-V04 最终复测记录（main 0714f3e：PASS）
│   ├── ui-r4-full-recheck-2026-12-24.md 最终前端 UI-H3 全项补跑记录（main 0714f3e：V01~V08 全部 PASS；V03 交互变更已注记）
│   ├── r4-special-handoff-eval-recheck-2026-12-24.md R4 补充验收：handoff table/chart 模拟接收与评测失败回查（均 PASS）
│   ├── junit-acceptance-run-2026-12-23.md  服务端 JUnit 历史记录：44/44 通过（2026-12-23 基线）
│   ├── junit-acceptance-run-2026-12-24.md  服务端 JUnit 记录：main 8ba8f3f 45/45 通过（2026-12-24）；R3 复跑见 R3 报告
│   └── evidence/
│       ├── ui/ui-h1/                   UI-H1 构建/类型检查日志证据
│       ├── ui/ui-h3/                   UI-H3 真实浏览器验收脚本结果、截图、构建与静态检查证据（历史）
│       ├── ui/ui-r3/                   UI-V04 R3 复测证据（历史）
│       ├── ui/ui-r4/                   UI-V04 R4 最终复测证据（最终 main 仅定位视图截图、JSON 与校正判读）
│       ├── ui/ui-r4full/               最终 main 上 UI-V01/V02/V03/V05/V06/V07/V08 补跑证据（含 e2e 子目录）
│       ├── junit/2026-12-23/           历史 JUnit 运行日志 env.txt / junit-run.txt / surefire-txt/
│       ├── junit/2026-12-24/           JUnit 运行日志 env.txt / junit-run.txt / surefire-txt/
│       ├── e2e/2026-12-24/             R1 真实端到端评测环境、预检和 20 条请求记录（历史）
│       ├── e2e/2026-12-24-r2/          R2 真实端到端评测环境、20 条请求记录、Agent pytest 日志（历史）
│       ├── e2e/2026-12-24-r3/          R3 真实端到端评测环境、20 条请求记录、Agent pytest / JUnit / Web build 日志（历史）
│       ├── e2e/2026-12-24-r4/          R4 最终真实端到端评测环境、20 条请求记录、Agent pytest / JUnit / Web 测试与 build 日志
│       └── e2e/2026-12-24-r4-extra/    R4 补充：handoff table/chart 与评测失败回查 API/页面证据
└── probes/docling/                  D 的选型实测（只读参考，不修改）
```

`evaluation/results/<case_code>.json` 最新为 2026-12-24 **R4 最终**真实端到端重跑结果（20 份）；`report/evaluation.json` 与 `report/regression-report-2026-12-24-r4.md` 已按 R4 更新（run_id=4）；R1~R3 报告与证据保留作历史对照；UI-V04 最终复测见 `report/ui-v04-retest-r4-2026-12-24.md`。

## 2. 交付物与对象

| 文件 | 给谁 | 用途 | 状态 |
|---|---|---|---|
| `metrics.md` | 全组（主 B/D/A） | 统一指标口径与输入输出格式 | 已定稿 |
| `cases/cases.json` | D、A | 20 个样本的 case_code、格式、路线、优先级、来源路径与 sha256（dataset_ver=0.1.2） | 清单已更新；20 个合成样本文件已生成（`evaluation/datasets/`，含公式样本 `DOC-FORMULA-001.docx`），`source`/`sha256`/`status=ready` 已回填；0.1.2 仅补全 PDF-DIG-003 说明段标注 |
| `junit-test-cases.md` | B | 服务端 JUnit 10 类用例（步骤 + 预期状态码/库表断言）及执行结果 | 已定稿；最新 `main` 上 10 类 45 项执行 **45/45 通过**（2026-12-24，含 A 新增修改密码用例），J-01~J-10 清单步骤均有自动化覆盖；J-10 真实评测执行与真实 D Agent 端到端仍未验证；曾发现 `page_count` 与 IR schema 不一致（`D-J08-01`），已通过 PR #13 更新契约并关闭 |
| `annotations/_template.json` | D（配合 E 填写） | 人工标注格式：`expected_blocks`、`low_quality_pages` | 已定稿 |
| `annotations/<case_code>.json`（20 份） | D、A | 每个样本的参考标注：阅读顺序、标题层级、资产占位、低质量页 | 已生成（合成样本基线标注，由 `make_annotations.py` 导出；含新增公式样本标注） |
| `results/_template.json` | B | 每例结果格式：request_no、rev_no、状态、耗时、IR | 已定稿 |
| `results/<case_code>.json`（20 份） | E、A | 2026-12-24 R4 最终真实端到端重跑结果（Java 已发布 IR 含 `rev_no`；3 个错误样例为预检拒收） | 已更新为 R4；17 例成功（16 DONE + PDF-SCAN-002 WARNED）、3 例预检拒收（415/415/422）按规则 ERROR；证据 `report/evidence/e2e/2026-12-24-r4/e2e-run.txt`；R1~R3 结果见 git 历史 |
| `report/evaluation.json` | A、全组 | 20 例真实指标与逐例判定（run_id=4, plan_id=1, parser_ver=local, dataset_ver=0.1.2） | 已更新为 R4 最终：**PASS 17 / FAIL 0 / ERROR 3**；12 项指标全部达标（见 R4 报告） |
| `report/regression-report-2026-12-24.md` | A | R1 真实端到端回归报告（历史） | 已记录 R1 20 例（5 PASS / 12 FAIL / 3 ERROR）；结论不通过；后续见 R2、R3 |
| `report/regression-report-2026-12-24-r2.md` | A | R2 真实端到端回归报告（历史） | 已填写：20 例 **10 PASS / 7 FAIL / 3 ERROR**；按单例判定仍不通过；后续见 R3 |
| `report/regression-report-2026-12-24-r3.md` | A | R3 真实端到端回归报告（A 推送 `4c857b5` 后复测 + dataset 0.1.2，历史） | 已填写：20 例 **10 PASS / 7 FAIL / 3 ERROR**；全局 12 项达标；Agent 145/1；JUnit 45/45；UI-V04 PASS |
| `report/regression-report-2026-12-24-r4.md` | A | R4 最终回归报告（D PR #18 + PR #17 + A 新功能合入 main 后复测） | 已填写：20 例 **17 PASS / 0 FAIL / 3 ERROR（预期拒收）**；12 项指标全部达标；Agent 152/0；JUnit 45/45；Web 测试与 build 通过；UI-V04 PASS；结论通过，待 A 签收 |
| `report/ui-v04-retest-r4-2026-12-24.md` | A、C、E | UI-V04 最终复测记录（main `0714f3e`） | 已填写：管理员仅定位路径 PASS，UI-H3-D01 已修复；所有者切换/导出、竞态、普通非所有者拒绝均 PASS；证据 `report/evidence/ui/ui-r4/` |
| `report/ui-r4-full-recheck-2026-12-24.md` | A、C、E | 最终前端 UI-H3 全项补跑记录（main `0714f3e`） | 已填写：UI-V01~V08 全部 PASS；V03 新版翻页保留选中上下文并显示“回到第 1 页”，画布无残留高亮，交互变更已注记建议 A 知悉；证据 `report/evidence/ui/ui-r4full/` |
| `report/r4-special-handoff-eval-recheck-2026-12-24.md` | A、B、E | R4 补充验收：两类专项模拟接收与评测失败回查 | 已填写：`/v1/handoff/table` 与 `/v1/handoff/chart` 真实资产交接及受控下载 PASS（含类型/存在/认证/管理员越权负例）；FAILED 评测记录管理员 API 与 `/evals` 页面失败提示回查 PASS（测试库构造失败态，测后清理）；证据 `report/evidence/e2e/2026-12-24-r4-extra/` |
| `report/handoff-to-d-2026-12-24.md` | D、A | E → D R1 问题清单（历史） | 已生成；12 个 FAIL 的 request_no/failed_metrics 与复测约定 |
| `report/handoff-to-d-r2-2026-12-24.md` | D、A | E → D R2 剩余问题清单（历史） | 已生成；7 个 FAIL 明细、Agent 单测 `6a8c48e` 未合入 main |
| `report/handoff-to-d-r3-2026-12-24.md` | D、A | E → D R3 剩余问题与口径确认 | 已生成：回答 chapter/page heading 层级、PDF-DIG-003 说明段补标注与中文引号、OCR 标题严格匹配口径；含 7 个 FAIL 请求号与 PPTX 补丁提醒 |
| `report/regression-report-template.md` | A | H4 回归报告模板 | 模板已定稿，已产出 R1、R2 填写版 |
| `report/ui-acceptance-template.md` | A、C | UI-H1 / UI-H3 验收记录 | 模板已定稿；UI-H1、UI-H3 均已填写 |
| `report/ui-h3-acceptance.md` | A、C、E | 最新前端真实服务 UI-H3 验收记录（UI-V01~UI-V08，历史基线） | 已填写（2026-12-24）：7 项 PASS（UI-V01/V02/V03/V05/V06/V07/V08），UI-V04 原 FAIL；证据 `report/evidence/ui/ui-h3/` |
| `report/ui-v04-retest-r3-2026-12-24.md` | A、C、E | UI-V04 复测记录（A 修复 `4c857b5` 后） | 已填写：管理员仅定位路径 PASS，UI-H3-D01 已修复；所有者切换/导出、竞态、普通非所有者拒绝均 PASS；证据 `report/evidence/ui/ui-r3/`；其余 UI-H3 项未随 `4c857b5` 重跑 |
| `report/junit-acceptance-run-2026-12-24.md` | B、A | 服务端 JUnit 最新执行记录（环境、45 项结果、历史发现状态、未验证边界） | 最新 `main`（`8ba8f3f`）执行记录已出（2026-12-24 15:40，**45/45 通过**，Agent 模拟 + 夹具候选包，J-08 步骤 3 直接调用 `validate_ir.py`）；待 B 确认、A 复核；证据在 `report/evidence/junit/2026-12-24/` |
| `report/junit-acceptance-run-2026-12-23.md` | B、A | 服务端 JUnit 历史执行记录（44 项结果与 D-J08-01 关闭过程） | 历史记录（2026-12-23，44/44 通过）；证据在 `report/evidence/junit/2026-12-23/` |

## 3. 交接流程

1. **E → D（人工标注）**：对 `cases.json` 每个 case，复制 `annotations/_template.json` 为 `annotations/<case_code>.json`，按真实样本填写（`format`、`route`、`pages`、`expected_blocks`、`low_quality_pages`）。`expected_blocks` 的 `type` 取 `heading` / `paragraph` / `list` / `code` / `image` / `table` / `formula`；`parent` 为父标题在 `expected_blocks` 中的 1 起下标；图片/表格/公式块文本写 `[[asset:N]]`（N 为该块在 `expected_blocks` 中的 1 起下标）。
2. **B → E（运行结果）**：每跑完一个 case，按 `results/_template.json` 填 `results/<case_code>.json`：`request_no`、`rev_no`、`status`、`accepted_at`、`finished_at`、`elapsed_seconds`、`error_code`、`ir`（Java 已发布版本的 IR）。失败例也要交（`status:"FAILED"`、`error_code` 非空），评测脚本按 `ERROR` 记入 `excluded`。
3. **E 评测**：按第 4 节命令生成 `report/evaluation.json`（结构符合 OpenAPI `Evaluation`），失败样例用 `cases[].detail` 定位。
4. **E → A**：把 `report/evaluation.json`、失败样例复现记录、回归报告（填完的模板）与 UI 验收记录交 A。

## 4. 复现命令（仓库根目录）

```powershell
# 依赖：Python 3.11+、jsonschema（pip install jsonschema）
python contracts/check.py
python evaluation/scripts/validate_ir.py
python evaluation/scripts/evaluate.py --self-test

# 真实评测（标注与结果按 case_code 放置后）
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver local --run-id 1 --plan-id 1

# 带基线对比（可选，传上一轮生成的 Evaluation JSON）
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --baseline evaluation/report/baseline.json
```

最近一次自测结果（2026-12-22，Python 3.14，jsonschema 4.26.0）：

- `python contracts/check.py` → `OK: OpenAPI examples, IR, anchors, handoffs and warning location`
- `python evaluation/scripts/validate_ir.py` → `OK: contracts/examples.json ir（IR，结构/锚点/回链校验通过）`
- `python evaluation/scripts/evaluate.py --self-test` → `OK: evaluate.py 自测通过（样例 IR 9 项指标达标，破坏样例判 FAIL，输出符合 Evaluation 契约）`

## 5. 当前遗留（不属已完成项）

- 20 个样本为自造合成文件（由 `evaluation/cases/generate_dataset.py` 生成，可复现；dataset_ver=0.1.2，含 `DOC-FORMULA-001.docx`，并在 0.1.2 补全 `PDF-DIG-003` 表格后的说明段标注）；如需替换为真实扫描件/旧作业文件，按 `cases/collection-guide.md` 更新 `source`、`sha256`。
- 20 份标注 `annotations/<case_code>.json` 已按合成样本原文导出（`evaluation/cases/make_annotations.py`），属基线标注；若把样本替换为真实文件，需同步重写对应标注。三个错误/边界样本（`ERR-*`、`EDGE-EMPTY-001`）只记录 `expected_outcome`，评测脚本按 `FAILED → ERROR → excluded` 处理。
- 真实结果 `results/<case_code>.json` 最新为 20 份 R4 最终结果（2026-12-24，run_id=4：17 例 DONE/WARNED，3 例预检拒收 415/415/422 按规则计 ERROR 并排除；Agent 与 Java 均重启加载 `0714f3e` 对应代码；本地测试分支 `test/e-junit-45-main` @ `d4bb869` 合并 `origin/main`）。
- 真实 `report/evaluation.json` 与 `report/regression-report-2026-12-24-r4.md` 为 R4 最终结果：**PASS 17 / FAIL 0 / ERROR 3（预期拒收）**；全局 12 项指标全部达标（DIGIT_ACC 0.9991、CER_OCR 0.0084、READING_ORDER 0.9965、HEADING_TREE 0.9929、STRUCT_COMPLETE 1.0、ANCHOR_COMPLETE 1.0、ASSET_IMAGE 6/6、ASSET_TABLE 8/8、ASSET_FORMULA 1/1、ASSET_LINK 15/15、LOWQ_RECALL 1.0、TIME_100P 72.281 s）；R3 的 7 个单例 FAIL（`PDF-DIG-001`、`PDF-DIG-002`、`PDF-DIG-003`、`PDF-SCAN-001`、`PDF-MIX-001`、`TXT-TXT-001`、`MD-MD-001`）全部转为 PASS；证据在 `report/evidence/e2e/2026-12-24-r4/`。R1~R3 报告保留作历史对照。
- R4 复测确认：Agent 全量 pytest **152 passed, 0 failed**（PPTX COM 重试已在 PR #17 合入）；Java Maven test **45/45 PASS**；Web Vitest 60 + node access 11 PASS，`npm run build` 成功；UI-V04 最终复测 PASS（见 `report/ui-v04-retest-r4-2026-12-24.md`）。其余 UI-H3 项（V01/V02/V03/V05/V06/V07/V08）已在最终前端 `0714f3e` 上全量补跑并全部 PASS（见 `report/ui-r4-full-recheck-2026-12-24.md`、`report/evidence/ui/ui-r4full/`）；其中 V03 新版工作台翻页保留选中上下文并显示“回到第 1 页”，画布无残留高亮，与旧口径“换页清空选中”不同，属交互变更，已注记建议 A 知悉。
- R4 补充验收：`docs/archive/README-original.md` 第 8 节 E「桌面端与 API」中的**两类专项模拟接收**（`POST /v1/handoff/table` 与 `POST /v1/handoff/chart`：表格 `assets/3.csv` 1111 B、图表 `assets/6.png` 3219 B 均返回 200 并可受控下载；类型不匹配 422、不存在 404、未登录 401、管理员越权 404）与**评测失败回查**（管理员 `GET /v1/eval/runs/{id}` 返回 `status=FAILED` 与 `failure_reason`，`/evals` 页面告警区展示「评测失败」与原因；未登录 401、普通用户 403）均 PASS，详见 `report/r4-special-handoff-eval-recheck-2026-12-24.md` 与 `report/evidence/e2e/2026-12-24-r4-extra/`。失败回查为本地测试库构造 FAILED 记录验证展示链路（测后已清理），未人为触发真实 worker 失败。
- `057392b` 曾直接改动 E 维护的 `evaluation/` 下公式样本/标注/cases；本地合并已保留 E 分支可复现样本（sha256 `b7b4a178…`）并通过真实 API 验证 `DOC-FORMULA-001` PASS（`ASSET_FORMULA=1/1`）。后续样本/标注调整请先与 E 确认。
- JUnit 最新记录：R4 在本地合并 `d4bb869`（业务代码同 `0714f3e`）上复跑 **45/45 PASS**（日志见 `report/evidence/e2e/2026-12-24-r4/server-mvn-test.txt`）；历史 45/45 与 44/44 见 `report/junit-acceptance-run-2026-12-24.md`、`report/junit-acceptance-run-2026-12-23.md`。J-10 真实评测 worker 与真实 D 侧 Agent 端到端由本目录真实链路另行覆盖。
- **已关闭发现（`D-J08-01`）**：B 的 V6 给结果响应/导出 IR 加了 `page_count`，原 `contracts/ir.schema.json` 的 `IR` 定义不允许该字段；`GET /v1/runs/{r}/revisions/1/export?part=ir` 原始导出直接交给 `validate_ir.py` 曾报 `Additional properties are not allowed ('page_count' was unexpected)`。A 确认后由 E 在 PR #13 为 `contracts/ir.schema.json`、`contracts/openapi.json`、`contracts/examples.json`、`contracts/index.html` 的 `IR` / `Candidate` 契约补充可选 `page_count`（正整数或 `null`），PR #13 已并入 `main`（`72e7d96`）。J-08 步骤 3 已改为直接校验原始导出 IR（不再移除 `page_count`），2026-12-23 23:27 复跑 44/44 通过。
- 「智能体单测」归属（README §3 写 D，§8 E 清单亦列出）待向组长确认，本目录不含该部分。