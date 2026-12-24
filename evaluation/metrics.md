# ParseDock 评测规范（E · 验收）

本文冻结指标口径、数据格式与判定规则。字段与约束以 `contracts/openapi.json`（Evaluation）和 `contracts/ir.schema.json` 为准；指标清单与阈值取自 README 第 8 节与任务书第九节。

## 1. 目录与文件

```text
evaluation/
├── metrics.md                      本文
├── cases/cases.json                样本清单：case_code、格式、路线、适用指标、标注要求
├── annotations/<case_code>.json    人工标注（E 向 D 提供）
├── results/<case_code>.json        运行结果：请求号、固定版本、发布 IR、耗时
├── scripts/validate_ir.py          IR / Candidate 结构、锚点、回链校验
├── scripts/evaluate.py             指标计算，输出 Evaluation 结构 JSON
├── report/evaluation.json          评测输出（由 evaluate.py 生成）
└── probes/docling/                 D 的选型实测（只读参考，不修改）
```

标注与结果按 `case_code` 对齐；同一锁定方案（plan）内 `dataset_ver`、`metric_ver`、`script_ver` 不变。

### 1.1 人工标注 `annotations/<case_code>.json`

```json
{
  "case_code": "PDF-DIG-001",
  "format": "pdf_digital",
  "route": "TEXT",
  "pages": 4,
  "expected_blocks": [
    {"type": "heading", "heading_level": 1, "text": "巡检记录", "parent": null},
    {"type": "paragraph", "heading_level": null, "text": "正文段落……", "parent": 1},
    {"type": "table", "heading_level": null, "text": "[[asset:3]]", "parent": 1}
  ],
  "low_quality_pages": []
}
```

- `format`：`pdf_digital` / `pdf_scan` / `pdf_mixed` / `image` / `docx` / `pptx` / `xlsx` / `csv` / `html` / `txt` / `md`
- `expected_blocks`：按阅读顺序排列的参考块；`parent` 为父标题在 `expected_blocks` 中的 **1 起下标**（根为 `null`）
- 图表公式块的占位文本写 `[[asset:N]]`，N 为该参考块在 `expected_blocks` 中的 1 起下标，表示期望有对应资产
- `low_quality_pages`：人工判定为低质量的页码（可空）；`pages` 用于 100 页耗时指标判定

### 1.2 运行结果 `results/<case_code>.json`

```json
{
  "case_code": "PDF-DIG-001",
  "request_no": "REQ-0246",
  "rev_no": 1,
  "status": "WARNED",
  "accepted_at": "2026-12-23T09:00:00+08:00",
  "finished_at": "2026-12-23T09:00:12+08:00",
  "elapsed_seconds": 12.0,
  "error_code": null,
  "ir": {}
}
```

- `ir` 为 Java 已发布版本的 IR（含 `rev_no`）；`status=FAILED` 或无 `ir` 时按 `ERROR` 判定
- 耗时优先取 `elapsed_seconds`，否则由 `accepted_at` 与 `finished_at` 计算

### 1.3 评测输出 `report/evaluation.json`

与 `contracts/openapi.json` 的 `Evaluation` 模型一致：

```text
run_id, plan_id, parser_ver, baseline_id, status(DONE|FAILED), failure_reason,
metrics[{metric_code, metric_value, unit_code(RATIO|SECOND), sample_count, evidence, delta}],
cases[{case_code, request_no, rev_no, verdict(PENDING|PASS|FAIL|ERROR), detail}]
```

`evidence` 固定含：`numerator`（分子）、`denominator`（分母）、`excluded`（排除的 case_code 列表）、`missing_reason`（缺测原因，无则 `null`），另附各指标的辅助计数。

## 2. 通用规则

1. **文本归一化**：Unicode NFC；`\r\n`、`\r` 统一为 `\n`；去首尾空白；不折叠内部空白。
2. **零分母**：`metric_value` 记 `null`（不是 0），`evidence.missing_reason = "zero_denominator"`。
3. **ERROR 不计入分母**：结果缺失、解析 `FAILED`、脚本异常、缺少标注的样本计入 `cases`（verdict=ERROR）并写入 `evidence.excluded`。
4. **差值 delta**：候选 − 基线。比例差用**百分点**（×100），耗时差用**秒**；无基线或任一侧为 `null` 时 `delta = null`。
5. **舍入**：比例保留 4 位小数，秒保留 3 位小数；判定使用舍入前的原值。
6. **判定优先级**：结构/锚点/回链硬校验失败、资产断链 → 该例必 FAIL；其余达到阈值即 PASS。

## 3. 指标定义

| 编号 metric_code | 名称 | 取值 | 阈值 | 口径 |
|---|---|---|---|---|
| DIGIT_ACC | 数字版字符准确率 | RATIO | ≥ 0.99 | 数字版 PDF：`1 − CER`，CER = 编辑距离 / 参考字符数 |
| CER_OCR | 扫描字符错误率 | RATIO | ≤ 0.05 | 扫描 PDF、图片：`CER = 编辑距离 / 参考字符数` |
| READING_ORDER | 阅读顺序正确率 | RATIO | ≥ 0.90 | 标注相邻有向块对正确数 / 标注相邻块对总数 |
| HEADING_TREE | 标题树还原准确率 | RATIO | ≥ 0.85 | 标题文本、层级、父节点同时正确的标题数 / 标注标题总数，未匹配计错 |
| STRUCT_COMPLETE | 结构完整率 | RATIO | = 100% | 通过结构校验的有效结果数 / 有效输入结果数 |
| ANCHOR_COMPLETE | 锚点完整率 | RATIO | = 100% | 具备合法来源锚点的发布块数 / 发布块总数 |
| ASSET_IMAGE / ASSET_TABLE / ASSET_FORMULA | 资产正确抽取率（分类型） | RATIO | ≥ 0.95 且漏提=0 | 命中的标注资产数 / 标注资产总数；另报漏提、错提数量 |
| ASSET_LINK | 资产回链完整率 | RATIO | = 100% | 占位符与同版同号同类型资产一一对应的资产数 / 候选资产数，断链禁止发布 |
| LOWQ_RECALL | 低质量页预警召回率 | RATIO | ≥ 0.90 | 命中标注低质量页数 / 标注低质量页总数；另报误报、漏报 |
| TIME_100P | 百页数字 PDF 耗时 | SECOND | ≤ 180 s | 固定硬件，单任务受理到可读结果，含排队、重试和发布；冷热分别记录 |

### 3.1 文本准确率（DIGIT_ACC / CER_OCR）

- 参考文本 = 标注 `expected_blocks` 的 `text` 按顺序拼接；候选文本 = 发布 IR 的 `blocks` 按 `read_order` 排序后拼接。
- 块对齐：标注块与候选块按归一化文本相似度（`SequenceMatcher.ratio()`）贪心一对一匹配，阈值 0.5；资产占位块按 `[[asset:N]]` 文本匹配。
- 累计编辑距离 = Σ 每个标注块（匹配块取候选文本，未匹配取空串）的字符级 Levenshtein 距离 + Σ 未匹配候选块的文本长度。
- 单块文本超过 4000 字符时用 `SequenceMatcher` 近似编辑距离（`(1 − ratio) × max(len)`），避免平方级耗时。
- 聚合：DIGIT_ACC 仅统计 `format=pdf_digital` 的样本，`numerator = Σ(参考字符数 − 编辑距离)`，`denominator = Σ参考字符数`；CER_OCR 仅统计 `format in {pdf_scan, image}`，`numerator = Σ编辑距离`，`denominator = Σ参考字符数`。

### 3.2 阅读顺序（READING_ORDER）

- 标注块序列相邻的 (i, i+1) 为 1 个有向块对，总对数 = max(标注块数 − 1, 0)。
- 两侧块都匹配且 `rank[match(i)] < rank[match(i+1)]`（rank 为候选块按 `read_order` 的位置）记正确；未匹配的块对计错。
- `numerator` = 正确块对数，`denominator` = 总块对数。

### 3.3 标题树（HEADING_TREE）

- 对每个 `type=heading` 的标注块：候选匹配块必须同为 `heading`、归一化文本相等、`heading_level` 相等；父块为 `null` 时候选 `parent_no` 必须为 `null`，否则候选 `parent_no` 必须等于标注父块的匹配块号。
- 四项同时满足记正确；未匹配计错。`numerator` = 正确标题数，`denominator` = 标注标题总数。
- 标题基准以 `annotations/<case_code>.json` 为准，只对标注为 `heading` 的块计分；额外的候选 `heading` 不计入分母、不额外扣分。
- 文本相等严格执行第 2 节归一化（NFC、换行统一、去首尾空白），**不折叠内部空白、不做标点/括号/全半角等价替换**；OCR 标题需由解析侧还原标点后再参与比对。
- PDF 页级标题层级按标注约定：`PDF-DIG-002` 的“第 N 页 正文”为 `heading_level=2` 根标题；`PDF-DIG-001` 仅文档标题进入标题基准，其编号章节小标题按正文块处理。

### 3.4 结构与锚点（STRUCT_COMPLETE / ANCHOR_COMPLETE）

- 结构校验复用 `scripts/validate_ir.py`：JSON Schema 2020-12（`contracts/ir.schema.json`）+ 规则校验（`block_no` 唯一、`read_order` 1 起连续、父标题存在且先于子块、标题必有正层级、`part_no` 1 起连续、PAGE 框 0 ≤ x1 < x2 ≤ 1 且 0 ≤ y1 < y2 ≤ 1、占位符与资产一一对应、无孤儿资产、疑点引用存在）。
- STRUCT_COMPLETE：`numerator` = 结构校验无错误的样本数，`denominator` = 产出有效结果的样本数。
- ANCHOR_COMPLETE：`numerator` = 锚点非空、`part_no` 连续、PAGE 框合法的块数，`denominator` = 发布块总数。

### 3.5 资产（ASSET_* / ASSET_LINK）

- 标注资产 = `expected_blocks` 中 `type in {image, table, formula}` 的块（每个占位块对应一份资产）。
- 命中：该标注块的匹配候选块在候选 `assets` 中存在 `asset_type` 与块类型一致的资产；按 IMAGE / TABLE / FORMULA 分别统计 `numerator`=命中数、`denominator`=标注数，evidence 另报 `missed`（漏提）与 `extra`（错提）。
- ASSET_LINK：候选资产中，其 `block_no` 对应块存在、块 `text` 等于 `[[asset:block_no]]`、块类型与 `asset_type` 一致的数量 / 候选资产总数；存在断链即该例 FAIL。

### 3.6 低质量预警（LOWQ_RECALL）

- 候选预警页：`quality.issues` 中 `severity=WARN` 的疑点，按其 `block_no`、`part_no` 取对应 PAGE 锚点的 `page_no`（去重）。
- `numerator` = 标注 `low_quality_pages` 与预警页交集大小，`denominator` = 标注低质量页总数；evidence 另报 `missed_pages`（漏报）、`false_positive_pages`（误报）、`precision`。
- 无标注低质量页时记 `null` + `missing_reason="no_annotated_low_quality_page"`。

### 3.7 耗时（TIME_100P）

- 仅取 `format=pdf_digital` 且标注 `pages=100` 的样本；取 `elapsed_seconds`（或由受理/完成时间差计算）。
- `metric_value` = 耗时秒数，`unit_code=SECOND`，`sample_count=1`，evidence 记录 `case_code`、`elapsed_seconds`；多次运行取最大值。
- 冷启动与热启动分别记录在 `evidence` 的 `cold` / `warm` 字段；无百页样本时记 `null` + `missing_reason="no_100_page_sample"`。

## 4. PASS / FAIL / ERROR 判定

- **ERROR**：结果文件缺失、解析终态 `FAILED`、缺标注、脚本异常。不计入指标分母，列入 `excluded`。
- **FAIL**：结构无效、锚点不完整、资产断链、任一适用指标未达阈值、资产漏提非零。
- **PASS**：以上全部通过。

单例适用指标：`pdf_digital` → DIGIT_ACC；`pdf_scan`/`image` → CER_OCR；全部样本 → READING_ORDER、HEADING_TREE、STRUCT_COMPLETE、ANCHOR_COMPLETE、ASSET_*、ASSET_LINK；含标注低质量页 → LOWQ_RECALL；百页数字 PDF → TIME_100P。

## 5. 复现命令（仓库根目录）

```powershell
# 1. 校验 IR 结构与回链（默认用 contracts/examples.json 的 ir 自测）
python evaluation/scripts/validate_ir.py

# 2. 评测脚本自测（不依赖真实数据）
python evaluation/scripts/evaluate.py --self-test

# 3. 真实评测（标注与结果按 case_code 放置后）
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver local --run-id 1 --plan-id 1
```

依赖：Python 3.11+、`jsonschema`（`pip install jsonschema`）。