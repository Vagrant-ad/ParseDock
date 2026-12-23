# ParseDock 回归评测报告（模板）

> 用法：复制本文件为 `evaluation/report/regression-report-<轮次>.md` 后填写；`〔待填〕` 处替换为真实内容，无内容的项写 `无` 或 `—`，不得留空，不得编造。数据以 `evaluation/report/evaluation.json` 为准并与本报告一致。

## 0. 报告信息

| 字段 | 内容 |
|---|---|
| 报告版本 / 日期 | 〔待填，如 v0.1 / 2026-12-24〕 |
| 填写人 | E · 宿家铭 |
| 评测轮次 | 〔待填，如 R1 / R2 复测〕 |
| 候选提交 | 〔待填：分支 / commit 短哈希 / parser_ver〕 |
| 基线提交 / 基线运行 | 〔待填：无则写「无基线」〕 |
| 锁定方案 | plan_id=〔待填〕，dataset_ver=〔待填〕，metric_ver=〔待填〕，script_ver=〔待填〕，policy_id=〔待填〕 |
| 对应 Evaluation JSON | `evaluation/report/evaluation.json`（run_id=〔待填〕） |

## 1. 测试环境

| 项 | 值 |
|---|---|
| 操作系统 | 〔待填〕 |
| CPU / 内存 / GPU | 〔待填〕 |
| Java / Python / Node / MySQL 版本 | 〔待填〕 |
| 模型模式（OFF / LOCAL / EXTERNAL）与 model_ver | 〔待填〕 |
| 解析器版本 parser_ver | 〔待填〕 |
| 是否冷启动 / 热启动 | 〔待填〕 |

## 2. 样本与数据集

- 数据集版本：〔待填〕；样本总数：〔待填〕；本轮有效结果数：〔待填〕；排除（ERROR）数：〔待填〕。
- 样本文件、sha256 与标注状态见 `evaluation/cases/cases.json` 与 `evaluation/annotations/`。
- 说明：〔待填：缺失/未授权/替换的文件，无则写「无」〕

## 3. 执行命令与复现

```powershell
python contracts/check.py
python evaluation/scripts/validate_ir.py
python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json `
    --annotations evaluation/annotations --results evaluation/results `
    --out evaluation/report/evaluation.json --parser-ver 〔待填〕 --run-id 〔待填〕 --plan-id 〔待填〕
```

执行结果：〔待填：各命令退出码与输出摘要；自测是否通过〕

## 4. 指标结果

数据取自 `evaluation/report/evaluation.json` 的 `metrics`。阈值取自 `evaluation/metrics.md` 第 3 节；`delta = 候选 − 基线`（比例用百分点，耗时用秒）；零分母记 `null` 并注明原因。

| metric_code | 阈值 | 基线值 | 候选值 | delta | 单位 | 分子 / 分母 | 排除项 | 判定（PASS / FAIL / 未达 / 缺测） |
|---|---|---|---|---|---|---|---|---|
| DIGIT_ACC | ≥ 0.99 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| CER_OCR | ≤ 0.05 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| READING_ORDER | ≥ 0.90 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| HEADING_TREE | ≥ 0.85 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| STRUCT_COMPLETE | = 1.00 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| ANCHOR_COMPLETE | = 1.00 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| ASSET_IMAGE | ≥ 0.95 且漏提=0 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| ASSET_TABLE | ≥ 0.95 且漏提=0 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| ASSET_FORMULA | ≥ 0.95 且漏提=0 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| ASSET_LINK | = 1.00 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| LOWQ_RECALL | ≥ 0.90 | 〔待填〕 | 〔待填〕 | 〔待填〕 | RATIO | 〔待填〕 | 〔待填〕 | 〔待填〕 |
| TIME_100P | ≤ 180 s | 〔待填〕 | 〔待填〕 | 〔待填〕 | SECOND | 〔待填〕 | 〔待填〕 | 〔待填〕 |

补充计数：资产漏提〔待填〕、错提〔待填〕；低质量页误报〔待填〕、漏报〔待填〕；百页件冷/热启动耗时〔待填〕。

## 5. 样例判定汇总

| verdict | 数量 | case_code 列表 |
|---|---|---|
| PASS | 〔待填〕 | 〔待填〕 |
| FAIL | 〔待填〕 | 〔待填〕 |
| ERROR | 〔待填〕 | 〔待填〕 |
| PENDING | 〔待填〕 | 〔待填〕 |

### 5.1 失败样例明细

每条失败/ERROR 样例按下面格式各列一行（无则写「无」）：

| case_code | verdict | 原因分类 | 预期 | 实际 | 复现步骤 / 请求与版本 | 根因 | 复测记录（轮次 / 结论） |
|---|---|---|---|---|---|---|---|
| 〔待填〕 | FAIL / ERROR | 〔指标未达 / 结构校验失败 / 资产断链 / 解析 FAILED / 缺标注 等〕 | 〔待填〕 | 〔待填，含 detail〕 | request_no / rev_no | 〔待填，只写已确认的事实〕 | 〔待填〕 |

## 6. 未测项与限制

| 项 | 未测原因 | 计划补测时间 | 负责人 |
|---|---|---|---|
| 〔待填，如某格式样本缺失 / 某接口未交付 / NOT RUN 项〕 | 〔待填〕 | 〔待填〕 | 〔待填〕 |

说明：NOT RUN 不计为 PASS；Mock 结果不作为签收依据（H2 起必须真实服务）。

## 7. 复测记录

| 轮次 | 日期 | 候选提交 | 触发原因 | 复测 case | 结果 | 证据路径 |
|---|---|---|---|---|---|---|
| 〔待填〕 | 〔待填〕 | 〔待填〕 | 〔待填〕 | 〔待填〕 | 〔待填〕 | `evaluation/report/evidence/...` |

## 8. 结论

- 本轮结论：〔待填：通过 / 有条件通过 / 不通过，并按 `evaluation/metrics.md` 第 4 节列明触发项〕
- 遗留缺陷与风险：〔待填〕
- 是否满足 H4 交付：〔待填：是 / 否，原因〕

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（填写人） | 宿家铭 | 〔待填〕 | 〔待填〕 |
| A 队长（签收） | 崔哲超 | 〔待填〕 | 〔待填〕 |