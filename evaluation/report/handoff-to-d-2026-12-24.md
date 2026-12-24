# E → D：R1 真实端到端未达标清单（2026-12-24）

> 来源：`evaluation/report/regression-report-2026-12-24.md`、`evaluation/report/evaluation.json`（20 例：5 PASS / 12 FAIL / 3 ERROR）。E 未修改 D 的 `agent/skills` 等业务代码；请 D 排查并修复后合入 main，E 在最新 main 复跑全量 20 例 R2。

## 1. 总体结果

- 20 例：PASS 5（`CSV-CSV-001`、`DOC-DOCX-001`、`DOC-FORMULA-001`、`HTM-HTML-001`、`XLS-XLSX-001`）；FAIL 12（下表）；ERROR 3（预期拒收/排除，不是待修项）。
- 新补公式样本 `DOC-FORMULA-001`（`eval-4fd025cbd49041a0a02fa27e` / rev 1 / DONE / 6.119 s）通过，`ASSET_FORMULA=1.0`（1/1，漏提 0），原零分母缺测已消除。
- 全局未达：`DIGIT_ACC` 0.8141（14690/18044，阈值 ≥0.99）、`CER_OCR` 0.0797（38/477，阈值 ≤0.05）、`ASSET_IMAGE` 0.8333（5/6，漏提 1、错提 2）、`ASSET_TABLE` 0.8750（7/8，漏提 1）、`LOWQ_RECALL` 0.0（0/2）。
- 全局通过：`READING_ORDER` 0.9630、`HEADING_TREE` 0.8936、`STRUCT_COMPLETE` 1.0、`ANCHOR_COMPLETE` 1.0、`ASSET_LINK` 1.0、`ASSET_FORMULA` 1.0、`TIME_100P` 68.27 s。
- 3 个 ERROR：`ERR-CORRUPT-001`（415 `UNSUPPORTED_FORMAT`）、`ERR-FAKE-001`（415 `UNSUPPORTED_FORMAT`）、`EDGE-EMPTY-001`（422 `EMPTY_FILE`），均为预检拒收，符合预期，无需修复。

## 2. 12 个 FAIL 明细（均 rev 1）

| case_code | request_no | failed_metrics | 实际关键结果 | 预期 / 排查方向 |
|---|---|---|---|---|
| PDF-DIG-001 | eval-250d896b29b74303bfcb14fe | DIGIT_ACC, READING_ORDER | cer=0.2104，structure_ok=true | 数字 PDF 文本层直抽；数字准确率 ≥0.99、阅读顺序 ≥0.90，剔除页眉页脚 |
| PDF-DIG-002 | eval-0920128ca604495cbb367b41 | DIGIT_ACC, HEADING_TREE | cer=0.0855，asset_extra=1，structure_ok=true | 双栏阅读顺序、图片外置回链；数字准确率与标题树达标，避免多提资产 |
| PDF-DIG-003 | eval-77211a24efeb4adcb334f9c5 | DIGIT_ACC | cer=0.7797，asset_extra=1 | 跨页表格多锚点、只产出一份资产；文本准确率严重偏离 |
| PDF-DIG-100 | eval-effa1566a59149b3a6ae5e17 | DIGIT_ACC | cer=0.1897，elapsed=68.27 s，structure_ok=true | 100 页数字 PDF；耗时已达标（≤180 s），文本准确率达标 |
| PDF-SCAN-001 | eval-187fb64189a64a39be873e68 | CER_OCR, HEADING_TREE | cer=0.0506，structure_ok=true | 扫描 PDF 走 OCR；CER ≤0.05 且标题树、表格回链达标 |
| PDF-SCAN-002 | eval-60cbabefd01a4dc4a09d3196 | LOWQ_RECALL | cer=0.035；标注 low_quality_pages=[1,2]，实际 quality.issues=[]、warned=0 | 低清倾斜扫描页命中低质量预警；召回 ≥0.90，请查质量规则与坐标/阈值 |
| PDF-MIX-001 | eval-25befa9bdd2b47c5af74a3ac | HEADING_TREE | cer=0.0124，structure_ok=true | 混合 PDF 按页分流，标题树正确 |
| IMG-IMG-001 | eval-35e268ec3ff34f7db71fcbef | CER_OCR | cer=0.2165，structure_ok=true | 独立图片走 OCR；CER ≤0.05 |
| DOC-DOC-001 | eval-07f006bc33df4fec8fb7277f | READING_ORDER, ASSET_IMAGE, ASSET_TABLE | cer=0.0556，missed={IMAGE:1,TABLE:1}，extra=1；实际资产仅 [(15,TABLE)] | 旧 .doc 经隔离转换后输出；阅读顺序、IMAGE/TABLE 提取与回链符合标注 |
| PPT-PPTX-001 | eval-bc2ade786c204b8797812372 | HEADING_TREE | cer=0.0，structure_ok=true | 文本 100% 一致但标题树未达；查标题层级映射与 PAGE/形状框定位 |
| TXT-TXT-001 | eval-e798bd4167ea4bd0860528b9 | READING_ORDER | cer=0.2037，structure_ok=true | 纯文本多段还原；段落阅读顺序/切分与标注一致 |
| MD-MD-001 | eval-329d5fb16ebd412fa2c558da | READING_ORDER | cer=0.5031，structure_ok=true | Markdown 标题树、代码块/列表；文本与顺序差异较大 |

完整请求号/期望/实际见 `evaluation/report/regression-report-2026-12-24.md` 第 5.1 节，原始结果在 `evaluation/results/`，标注在 `evaluation/annotations/`。

## 3. 另一项 D 侧单测问题

最新 `main` 跑 Agent 单测：**142 passed / 1 failed**。失败项 `test_parse_legacy_office`：本机 PowerPoint COM 打开 `sample.ppt` 报 `Presentations.Open : Failed.`（疑为 PowerPoint 残留进程/COM 占用），Word/Excel 旧格式转换已通过。请 D 确认并给出修复或环境说明；E 收到后在复测轮重跑。

## 4. 修复与复测约定

1. 请 D 优先处理上表 12 个 FAIL，尤其 `PDF-DIG-*`、`PDF-SCAN-*`、`IMG-IMG-001`、`DOC-DOC-001` 的文本/OCR/资产提取与 `LOWQ_RECALL` 质量预警；修复提交到 main 后请告知 E 具体提交与改动范围。
2. E 不改 D 模块代码；若 D 需要调整标注或样本，请先与 E 确认，不要直接改 E 的 `evaluation/annotations/` 或 `cases.json`。
3. D 合入 main 后，E 同步最新 main 并重跑全部 20 例生成 R2（新 `evaluation.json` 与回归报告），再交 A 签收。
4. 修复时请保留现有契约/IR 结构并通过 `contracts/check.py`、`validate_ir.py`、JUnit 与 Agent 单测。