# E · 测试与质量评估 —— 交付说明

角色：E · 宿家铭（验收）。维护范围：`server/src/test`、`evaluation`、`tests`。
本文说明 `evaluation/` 下每份交付物的用途、给谁用、怎么复现。指标口径与字段约束以 `metrics.md` 和 `contracts/openapi.json`、`contracts/ir.schema.json` 为准。

## 1. 目录与文件

```text
evaluation/
├── README.md                        本文：交付说明
├── metrics.md                       评测规范：12 项指标口径、PASS/FAIL/ERROR 判定、数据格式
├── junit-test-cases.md              服务端 JUnit 用例清单（10 类，交给 B）
├── cases/cases.json                 样本清单：20 个 case，status=planned，source/sha256 待补
├── annotations/
│   └── _template.json               人工标注模板（复制为 <case_code>.json 填写，交给 D）
├── results/
│   └── _template.json               运行结果模板（复制为 <case_code>.json 填写，B 提供实际结果）
├── scripts/
│   ├── validate_ir.py               IR / Candidate 结构、锚点、回链校验
│   └── evaluate.py                  指标计算，输出 Evaluation 结构 JSON
├── report/
│   ├── regression-report-template.md   回归报告模板（填完交 A）
│   └── ui-acceptance-template.md       UI 验收记录表（UI-V01~UI-V08，按 frontend-uiux-spec 填）
└── probes/docling/                  D 的选型实测（只读参考，不修改）
```

以下文件按需生成，不在仓库预置：`annotations/<case_code>.json`、`results/<case_code>.json`、`report/evaluation.json`、`report/evidence/...`（截图/录像等证据）。

## 2. 交付物与对象

| 文件 | 给谁 | 用途 | 状态 |
|---|---|---|---|
| `metrics.md` | 全组（主 B/D/A） | 统一指标口径与输入输出格式 | 已定稿 |
| `cases/cases.json` | D、A | 20 个样本的 case_code、格式、路线、优先级与标注要求 | 清单已定稿；`source`/`sha256` 待样本文件到位后补 |
| `junit-test-cases.md` | B | 服务端 JUnit 10 类用例（步骤 + 预期状态码/库表断言） | 已定稿；类名/测试入口/租约配置项待 B 回填 |
| `annotations/_template.json` | D（配合 E 填写） | 人工标注格式：`expected_blocks`、`low_quality_pages` | 已定稿 |
| `results/_template.json` | B | 每例结果格式：request_no、rev_no、状态、耗时、IR | 已定稿 |
| `report/regression-report-template.md` | A | H4 回归报告 | 模板已定稿，待实测后填 |
| `report/ui-acceptance-template.md` | A、C | UI-H1 / UI-H3 验收记录 | 模板已定稿，待前端可跑后填 |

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

- 20 个样本的 `source`、`sha256` 为 `null`：需真实样本文件入库后补（禁止放入未授权原文）。
- 人工标注 `annotations/<case_code>.json` 与真实结果 `results/<case_code>.json` 尚未生成：依赖样本与 B/D 交付。
- 真实 `report/evaluation.json`、回归报告、UI 验收记录：待 B/D/C 代码交付后填写。
- `junit-test-cases.md` 第 3 节待 B 回填 3 项：测试类路径、测试库与执行命令、租约配置属性名。
- 「智能体单测」归属（README §3 写 D，§8 E 清单亦列出）待向组长确认，本目录不含该部分。