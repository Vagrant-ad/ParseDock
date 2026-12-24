# ParseDock 回归评测报告（R1 · 2026-12-24）

## 0. 报告信息

| 字段 | 内容 |
|---|---|
| 报告版本 / 日期 | v0.1 / 2026-12-24 |
| 填写人 | E · 宿家铭 |
| 评测轮次 | R1（真实端到端首轮） |
| 候选提交 | `test/e-junit-45-main` / `7b51a07`（基于 `main` `8ba8f3f`），parser_ver=`local` |
| 基线提交 / 基线运行 | 无基线 |
| 锁定方案 | plan_id=1，dataset_ver=0.1.0，metric_ver=1，script_ver=1，policy_id=1（本地命令参数与默认策略；未通过管理端锁定方案创建） |
| 对应 Evaluation JSON | `evaluation/report/evaluation.json`（run_id=1） |

## 1. 测试环境

| 项 | 值 |
|---|---|
| 操作系统 | Windows 11 家庭版 中文版 10.0.26300 |
| CPU / 内存 / GPU | Intel Core i7-14700HX（20 核 / 28 逻辑处理器）/ 约 16 GB / NVIDIA GeForce RTX 4060 Laptop GPU + Intel UHD Graphics |
| Java / Python / Node / MySQL 版本 | Java 21.0.13.1 / 评测脚本 Python 3.14.5（Agent 环境 Python 3.13.2）/ Node 22.23.2 / MySQL 8.4.10 |
| 模型模式（OFF / LOCAL / EXTERNAL）与 model_ver | OFF，model_ver=null（policy_id=1） |
| 解析器版本 parser_ver | local |
| 是否冷启动 / 热启动 | 热启动；服务启动并完成若干用例后运行 100 页性能件，未单独测冷启动 |

## 2. 样本与数据集

- 数据集版本：0.1.0；样本总数：19；本轮有效结果数：16；排除（ERROR）数：3。
- 样本文件、sha256 与标注状态见 `evaluation/cases/cases.json` 与 `evaluation/annotations/`。
- 说明：无缺失/未授权/替换文件；19 个样本均为仓库内合成样本。3 个错误/边界样本（`ERR-CORRUPT-001`、`ERR-FAKE-001`、`EDGE-EMPTY-001`）在 `/v1/parse` 预检被拒收，按 `metrics.md` 记为 ERROR 并排除出指标分母。

## 3. 执行命令与复现

```powershell
python contracts/check.py
python evaluation/scripts/validate_ir.py
python evaluation/scripts/evaluate.py --self-test
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver local --run-id 1 --plan-id 1
```

执行结果：`contracts/check.py` 退出 0；`validate_ir.py` 退出 0；`evaluate.py --self-test` 退出 0；真实评测命令退出 0，输出：

```text
OK: 已输出 evaluation\report\evaluation.json（19 例: {'FAIL': 12, 'PASS': 4, 'ERROR': 3}）
```

真实请求与结果：先启动 Java（8080）和 Python Agent（8000），注册并登录普通 USER 会话，然后逐个样本调用 `POST /v1/parse`；成功样本轮询 `GET /v1/runs/{request_no}` 到终态后读取 `GET /v1/runs/{request_no}/revisions/{rev_no}` 的 IR（保留 `rev_no`）。执行环境、命令输出和 19 条请求明细见 `evaluation/report/evidence/e2e/2026-12-24/`。

## 4. 指标结果

数据取自 `evaluation/report/evaluation.json` 的 `metrics`。阈值取自 `evaluation/metrics.md` 第 3 节；无基线，delta 为 `null`；零分母记 `null` 并注明原因。

| metric_code | 阈值 | 基线值 | 候选值 | delta | 单位 | 分子 / 分母 | 排除项 | 判定（PASS / FAIL / 未达 / 缺测） |
|---|---|---|---|---|---|---|---|---|
| DIGIT_ACC | ≥ 0.99 | 无基线 | 0.8141 | null | RATIO | 14690 / 18044 | EDGE-EMPTY-001, ERR-CORRUPT-001, ERR-FAKE-001 | 未达 |
| CER_OCR | ≤ 0.05 | 无基线 | 0.0797 | null | RATIO | 38 / 477 | 同上 3 例 | 未达 |
| READING_ORDER | ≥ 0.90 | 无基线 | 0.9628 | null | RATIO | 543 / 564 | 同上 3 例 | PASS（全局；单例仍有 4 例未达） |
| HEADING_TREE | ≥ 0.85 | 无基线 | 0.8929 | null | RATIO | 125 / 140 | 同上 3 例 | PASS（全局；单例仍有 4 例未达） |
| STRUCT_COMPLETE | = 1.00 | 无基线 | 1.0000 | null | RATIO | 16 / 16 | 同上 3 例 | PASS |
| ANCHOR_COMPLETE | = 1.00 | 无基线 | 1.0000 | null | RATIO | 781 / 781 | 同上 3 例 | PASS |
| ASSET_IMAGE | ≥ 0.95 且漏提=0 | 无基线 | 0.8333 | null | RATIO | 5 / 6（漏提 1，错提 2） | 同上 3 例 | 未达 |
| ASSET_TABLE | ≥ 0.95 且漏提=0 | 无基线 | 0.8750 | null | RATIO | 7 / 8（漏提 1） | 同上 3 例 | 未达 |
| ASSET_FORMULA | ≥ 0.95 且漏提=0 | 无基线 | null | null | RATIO | 0 / 0 | 同上 3 例；`zero_denominator` | 缺测（无公式样本） |
| ASSET_LINK | = 1.00 | 无基线 | 1.0000 | null | RATIO | 15 / 15 | 同上 3 例 | PASS |
| LOWQ_RECALL | ≥ 0.90 | 无基线 | 0.0000 | null | RATIO | 0 / 2（漏报 2 页，误报 0 页） | 同上 3 例 | 未达 |
| TIME_100P | ≤ 180 s | 无基线 | 68.27 | null | SECOND | 68.27 / 1（PDF-DIG-100） | 同上 3 例 | PASS |

补充计数：资产漏提合计 2（IMAGE 1、TABLE 1），资产错提合计 2；低质量页误报 0、漏报 2；百页件本轮只记录热态单次耗时 68.27 s（冷启动未测）。

## 5. 样例判定汇总

| verdict | 数量 | case_code 列表 |
|---|---|---|
| PASS | 4 | CSV-CSV-001、DOC-DOCX-001、HTM-HTML-001、XLS-XLSX-001 |
| FAIL | 12 | PDF-DIG-001、PDF-DIG-002、PDF-DIG-003、PDF-DIG-100、PDF-SCAN-001、PDF-SCAN-002、PDF-MIX-001、IMG-IMG-001、DOC-DOC-001、PPT-PPTX-001、TXT-TXT-001、MD-MD-001 |
| ERROR | 3 | ERR-CORRUPT-001、ERR-FAKE-001、EDGE-EMPTY-001 |
| PENDING | 0 | 无 |

### 5.1 失败样例明细

| case_code | verdict | 原因分类 | 预期 | 实际 | 复现步骤 / 请求与版本 | 根因 | 复测记录（轮次 / 结论） |
|---|---|---|---|---|---|---|---|
| PDF-DIG-001 | FAIL | 指标未达 | 文本层直抽，标题树与阅读顺序正确，页眉页脚剔除；DIGIT_ACC/READING_ORDER 达标 | `failed_metrics=[DIGIT_ACC, READING_ORDER]`，`cer=0.2104`，structure_ok=true | `eval-250d896b29b74303bfcb14fe` / rev 1 | 真实解析结果与基线标注文本/顺序不一致，待 D 排查 | 待复测 |
| PDF-DIG-002 | FAIL | 指标未达 | 双栏阅读顺序、图片外置回链；DIGIT_ACC/HEADING_TREE 达标 | `failed_metrics=[DIGIT_ACC, HEADING_TREE]`，`cer=0.0855`，`asset_extra=1`，structure_ok=true | `eval-0920128ca604495cbb367b41` / rev 1 | 文本准确率、标题树与资产错提未达，待 D 排查 | 待复测 |
| PDF-DIG-003 | FAIL | 指标未达 | 跨页表格多锚点、单份资产；DIGIT_ACC 达标 | `failed_metrics=[DIGIT_ACC]`，`cer=0.7797`，`asset_extra=1`，structure_ok=true | `eval-77211a24efeb4adcb334f9c5` / rev 1 | 文本准确率严重偏差且资产错提，待 D 排查 | 待复测 |
| PDF-DIG-100 | FAIL | 指标未达 | 100 页数字 PDF；TIME_100P ≤180 s 且 DIGIT_ACC 达标 | `failed_metrics=[DIGIT_ACC]`，`cer=0.1897`，elapsed=68.27 s，structure_ok=true | `eval-effa1566a59149b3a6ae5e17` / rev 1 | 耗时达标但文本准确率未达，待 D 排查 | 待复测 |
| PDF-SCAN-001 | FAIL | 指标未达 | 扫描 PDF 走 OCR，CER ≤0.05，表格资产回链 | `failed_metrics=[CER_OCR, HEADING_TREE]`，`cer=0.0506`，structure_ok=true | `eval-187fb64189a64a39be873e68` / rev 1 | CER_OCR 略超阈值且标题树未达，待 D 排查 | 待复测 |
| PDF-SCAN-002 | FAIL | 指标未达 | 低清倾斜扫描页命中低质量预警，LOWQ_RECALL ≥0.90 | `failed_metrics=[LOWQ_RECALL]`，`cer=0.035`，标注 `low_quality_pages=[1,2]`，实际 `quality.issues=[]`、`warned=0` | `eval-60cbabefd01a4dc4a09d3196` / rev 1 | 低质量页全部漏报（召回 0/2），待 D 排查质量规则/坐标 | 待复测 |
| PDF-MIX-001 | FAIL | 指标未达 | 混合 PDF 按页分流，标题树正确 | `failed_metrics=[HEADING_TREE]`，`cer=0.0124`，structure_ok=true | `eval-25befa9bdd2b47c5af74a3ac` / rev 1 | 文本接近但标题树未达，待 D 排查 | 待复测 |
| IMG-IMG-001 | FAIL | 指标未达 | 独立图片走 OCR，CER ≤0.05 | `failed_metrics=[CER_OCR]`，`cer=0.2165`，structure_ok=true | `eval-35e268ec3ff34f7db71fcbef` / rev 1 | OCR 文本与标注偏差较大，待 D 排查 | 待复测 |
| DOC-DOC-001 | FAIL | 指标未达 / 资产漏提 | 旧 `.doc` 经隔离转换后输出，阅读顺序、IMAGE/TABLE 资产回链达标 | `failed_metrics=[READING_ORDER, ASSET_IMAGE, ASSET_TABLE]`，`cer=0.0556`，`asset_missed={IMAGE:1,TABLE:1}`，`asset_extra=1`；实际 IR 资产仅 `[(15,TABLE)]` | `eval-07f006bc33df4fec8fb7277f` / rev 1 | `.doc` 转换后的阅读顺序及资产提取与标注不一致，待 D 排查 | 待复测 |
| PPT-PPTX-001 | FAIL | 指标未达 | 多幻灯片 PAGE/形状框定位，标题树与资产回链 | `failed_metrics=[HEADING_TREE]`，`cer=0.0`，structure_ok=true | `eval-bc2ade786c204b8797812372` / rev 1 | 文本 100% 一致但标题树未达，待 D 排查标题层级映射 | 待复测 |
| TXT-TXT-001 | FAIL | 指标未达 | 纯文本多段还原，READING_ORDER 达标 | `failed_metrics=[READING_ORDER]`，`cer=0.2037`，structure_ok=true | `eval-e798bd4167ea4bd0860528b9` / rev 1 | 段落阅读顺序/文本切分与标注不一致，待 D 排查 | 待复测 |
| MD-MD-001 | FAIL | 指标未达 | Markdown 标题树、代码块/列表，READING_ORDER 达标 | `failed_metrics=[READING_ORDER]`，`cer=0.5031`，structure_ok=true | `eval-329d5fb16ebd412fa2c558da` / rev 1 | Markdown 文本/顺序差异较大，待 D 排查 | 待复测 |
| ERR-CORRUPT-001 | ERROR | 解析 FAILED（预期错误样例） | 预检拒收（415/422）或受理后终态 FAILED 带 error_code，不产出脏版本 | `/v1/parse` 返回 415 `UNSUPPORTED_FORMAT`，未创建请求，无 `ir` | 预检拒收，无 request_no | 符合错误样例预期，按脚本规则计 ERROR 并排除 | R1 / 通过预期 |
| ERR-FAKE-001 | ERROR | 解析 FAILED（预期错误样例） | 伪装扩展名按签名拒收 415，不建任务 | `/v1/parse` 返回 415 `UNSUPPORTED_FORMAT`，未创建请求 | 预检拒收，无 request_no | 符合错误样例预期，按脚本规则计 ERROR 并排除 | R1 / 通过预期 |
| EDGE-EMPTY-001 | ERROR | 解析 FAILED（预期错误样例） | 0 字节文件拒收 400/415（实际 422），不建任务 | `/v1/parse` 返回 422 `EMPTY_FILE`，未创建请求 | 预检拒收，无 request_no | 拒收行为符合边界预期（422 属 4xx 参数错误），按脚本规则计 ERROR 并排除 | R1 / 通过预期 |

## 6. 未测项与限制

| 项 | 未测原因 | 计划补测时间 | 负责人 |
|---|---|---|---|
| 公式资产（ASSET_FORMULA） | 19 个合成样本中没有公式样本，零分母记 null | D 补充公式样本后 | D / E |
| 百页 PDF 冷启动耗时与峰值内存 | 本轮在服务热态下运行，未单独做冷启动/峰值内存采样 | R2 复测时补测 | E |
| Agent 单测完整通过 | 最新 main 上 142 passed / 1 failed（`test_parse_legacy_office`，D 侧 PowerPoint COM 残留进程导致 `Presentations.Open : Failed.`，等 D 答复修复） | D 修复后复跑 | D / E |
| UI-H3 全量验收 | 本轮仅真实 API 全链路与指标评测；UI-V03/V04/V07 等真实服务验收尚未按最新前端重做 | 下一轮 UI 验收 | E |
| 前端构建/单测 | 已在本地执行：`npm ci`、Vitest 51 通过、node 9 通过、`tsc --noEmit` 通过、`npm run build` 通过；尚未写入 formal UI 验收报告 | 与 UI-H3 一起记录 | E |

说明：NOT RUN 不计为 PASS；Mock 结果不作为签收依据（H2 起必须真实服务）。

## 7. 复测记录

| 轮次 | 日期 | 候选提交 | 触发原因 | 复测 case | 结果 | 证据路径 |
|---|---|---|---|---|---|---|
| R1 | 2026-12-24 | `7b51a07` | 首次真实端到端评测（最新 main + D/A/C/B 合并代码） | 全部 19 例 | FAIL 12 / PASS 4 / ERROR 3；结构、锚点、ASSET_LINK 全局通过；DIGIT_ACC、CER_OCR、ASSET_IMAGE、ASSET_TABLE、LOWQ_RECALL 未达 | `evaluation/report/evidence/e2e/2026-12-24/` |

## 8. 结论

- 本轮结论：**不通过**。真实 19 例中有效 16 例，PASS 4、FAIL 12、ERROR 3；`DIGIT_ACC`（0.8141 < 0.99）、`CER_OCR`（0.0797 > 0.05）、`ASSET_IMAGE`（0.8333，漏提 1）、`ASSET_TABLE`（0.8750，漏提 1）、`LOWQ_RECALL`（0.0）未达阈值，`ASSET_FORMULA` 因零分母缺测；12 个 FAIL 均由单例适用指标未达/资产漏提触发。结构与锚点、资产回链、100 页耗时（68.27 s）通过。
- 遗留缺陷与风险：真实解析结果的文本准确率、标题树/阅读顺序、低质量页预警、旧 `.doc` 资产提取与标注存在明显差距；另有 Agent 测试 1 项 D 侧 PowerPoint COM 残留进程失败待 D 答复；公式样本缺失；UI-H3 未复验。
- 是否满足 H4 交付：**否**。需 D 针对失败样例修复后由 E 重跑全部 19 例并生成 R2 `evaluation.json` 与回归报告，再交 A 签收。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（填写人） | 宿家铭 | 不通过（R1 真实评测 4 PASS / 12 FAIL / 3 ERROR） | 2026-12-24 |
| A 队长（签收） | 崔哲超 | 待签收 | 2026-12-24 |