# E → D：R2 复测剩余问题清单（2026-12-24）

> 来源：`evaluation/report/regression-report-2026-12-24-r2.md`、`evaluation/report/evaluation.json`（run_id=2，20 例：**10 PASS / 7 FAIL / 3 ERROR**）。本轮基于 `origin/main` `057392b`（本地 `test/e-junit-45-main` 合并为 `16c224d`，业务代码同 `057392b`），真实 API 全量重跑 20 例。

## 1. 先说结论

- 你的修复有效：**全局 12 项指标全部达标**（DIGIT_ACC 0.9906、CER_OCR 0.0189、READING_ORDER 0.9612、HEADING_TREE 0.9504、STRUCT/ANCHOR 1.0、ASSET_IMAGE/TABLE/FORMULA/LINK 1.0、LOWQ_RECALL 1.0、TIME_100P 70.231 s）。
- R1 的 12 个 FAIL 中有 5 个已转为 PASS：`PDF-DIG-100`、`PDF-SCAN-002`、`IMG-IMG-001`、`DOC-DOC-001`、`PPT-PPTX-001`；公式样本 `DOC-FORMULA-001` 保持 PASS；3 个 ERROR 仍为预期拒收。
- 但按 `evaluation/metrics.md` 第 4 节，单例任意适用指标未达阈值即判 FAIL，**仍有 7 个 FAIL**，所以 R2 还不能判通过，需要继续修下表的 7 例。

## 2. 剩余 7 个 FAIL（均 rev 1）

| case_code | request_no | status / elapsed | failed_metrics | 实际关键值 | 排查方向 |
|---|---|---|---|---|---|
| PDF-DIG-001 | eval-35dfac23ceb14cfe8a755291 | DONE / 16.136 s | DIGIT_ACC, READING_ORDER | cer=0.1750，structure_ok=true，资产无漏提/错提 | 文本准确率与阅读顺序单例未达 |
| PDF-DIG-002 | eval-a0955e24255a4d65b49b15af | WARNED / 10.067 s | DIGIT_ACC, READING_ORDER, HEADING_TREE | cer=0.0309，asset_extra=1，structure_ok=true | 数字准确率、阅读顺序、标题树，以及多出 1 个资产 |
| PDF-DIG-003 | eval-c9afda1b39f647d6b96e967e | DONE / 10.068 s | DIGIT_ACC | cer=0.4068，structure_ok=true，资产无漏提/错提 | 文本准确率偏差较大（跨页表格样例） |
| PDF-SCAN-001 | eval-c05bf98733d04df9a28edb91 | DONE / 30.132 s | HEADING_TREE | cer=0.0211（CER_OCR 已通过），structure_ok=true | 仅剩标题树未达 |
| PDF-MIX-001 | eval-0661b7927ace4bcb928a0781 | DONE / 14.082 s | HEADING_TREE | cer=0.0062，structure_ok=true | 仅剩标题树未达 |
| TXT-TXT-001 | eval-e5518e329b974962a03cd3d8 | DONE / 4.049 s | READING_ORDER | cer=0.2037，structure_ok=true | 段落阅读顺序/切分与标注不一致 |
| MD-MD-001 | eval-ec35195ae0ba49fda9415e26 | DONE / 4.053 s | READING_ORDER | cer=0.5031，structure_ok=true | Markdown 文本/顺序差异较大 |

完整 20 例请求号、耗时与逐例判定见 `evaluation/report/evidence/e2e/2026-12-24-r2/e2e-run.txt` 和 `evaluation/report/evaluation.json`。

## 3. Agent 单测还没在 main 上修好

- E 在合并后代码上跑全量 `pytest -q`：**143 passed / 1 failed**；失败项仍是 `tests/test_document_skills.py::test_parse_legacy_office`，`Presentations.Open : Failed.`（PowerPoint COM）。
- 我看到 `origin/feature/doc-ocr-yxd` 上有你的提交 `6a8c48e fix(agent): 为 PPTX COM 转换增加重试`，但**它不在 main `057392b` 里**；请确认这个补丁并提 PR 合入 main，合入后 E 复跑确认是否解决。
- 本轮 `057392b` 未改 `server/`，Java JUnit 沿用历史 45/45 记录，最终收尾时 E 会统一重跑。

## 4. 一个小提醒

- `057392b` 直接改了 E 维护的 `evaluation/cases/cases.json`、`evaluation/annotations/DOC-FORMULA-001.json`、`evaluation/datasets/DOC-FORMULA-001.docx`，和 E 分支里的公式样本（不同 sha256）冲突。本轮合并已保留 E 分支版本（样本 sha256 `b7b4a178…`，通过真实 API 验证 `ASSET_FORMULA=1/1`），没有改你的业务代码。后续如需调整评测样本/标注，请先和 E 说一声，避免再冲突。

## 5. 下一步

1. 请 D 修 7 个 FAIL（优先 `PDF-DIG-001/002/003` 的准确率与顺序、`PDF-SCAN-001`/`PDF-MIX-001` 标题树、`TXT`/`MD` 阅读顺序）。
2. 将 `6a8c48e`（PPTX COM 重试）通过 PR 合入 main。
3. 修完合入 main 后告诉 E，E 同步最新 main 重跑全量 20 例出 R3；UI-V04 是 A 的 `web/src/workbench/access.ts`，由 A 修后另行复测。