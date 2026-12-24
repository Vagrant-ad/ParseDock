# R4 补充验收：专项交接模拟接收与评测失败回查（2026-12-24）

- 候选版本：`origin/main` `0714f3e`（本地 E 分支合并提交 `d4bb869`，本轮文档提交基于 `b97980e`）。
- 环境：本地真实服务 Java 8080 + Agent 8000 + Vite 5173 + MySQL 8.4.10（与 R4 相同）；测试账号：所有者 `e_eval_f75b0bd1`（R4 用户）、管理员 `e_admin`。
- 目的：补验 `docs/archive/README-original.md` 第 8 节 E「桌面端与 API」中的两个细项：**两类专项模拟接收**（表格/图表 handoff）与**评测失败回查**。

## 1. 两类专项模拟接收（handoff table / chart）

`GET /v1/manifest` 返回 `handoffs: ["/v1/handoff/table", "/v1/handoff/chart"]`。

| 验证项 | 请求 / 数据 | 实际响应 | 判定 |
|---|---|---|---|
| 表格专项交接 | `POST /v1/handoff/table`，`{"request_no":"eval-1a5b517cc0ac49ba917ab307","rev_no":1,"block_no":3}`（`PDF-DIG-003` 的 table 块） | **200**；`asset_type=TABLE`、`path=assets/3.csv`、`mime_type=text/csv`、`caption=第 1 页表格`、`confidence=0.9`、`anchors` 2 段（跨页表第 1/2 页）；`download=/v1/runs/eval-1a5b517cc0ac49ba917ab307/revisions/1/assets/3` | PASS |
| 表格受控下载 | 所有者 `GET /v1/runs/eval-1a5b517cc0ac49ba917ab307/revisions/1/assets/3` | **200**，`text/csv`，1111 bytes，sha256 `356b79fc…2737b3`；内容开头 `序号,设备名称,数量,巡检结果` | PASS |
| 图表专项交接 | `POST /v1/handoff/chart`，`{"request_no":"eval-a25c3c63d0744957b09c56ea","rev_no":1,"block_no":6}`（`PDF-DIG-002` 的 image 块） | **200**；`asset_type=IMAGE`、`path=assets/6.png`、`mime_type=image/png`、`caption=第 1 页图片`、`confidence=0.9`、`download=/v1/runs/eval-a25c3c63d0744957b09c56ea/revisions/1/assets/6` | PASS |
| 图表受控下载 | 所有者 `GET /v1/runs/eval-a25c3c63d0744957b09c56ea/revisions/1/assets/6` | **200**，`image/png`，3219 bytes，sha256 `dcd8548b…73ae666` | PASS |
| 类型不匹配（表格接口传 image 块） | `POST /v1/handoff/table` block 6（image） | **422** `HANDOFF_TYPE_MISMATCH`「表格交接仅允许 TABLE 资产」 | PASS |
| 类型不匹配（图表接口传 table 块） | `POST /v1/handoff/chart` block 3（table） | **422** `HANDOFF_TYPE_MISMATCH`「图表交接仅允许 IMAGE 资产」 | PASS |
| 不存在的请求号 | `POST /v1/handoff/table` `eval-does-not-exist` | **404** `RUN_NOT_FOUND` | PASS |
| 未登录访问 | 未认证 `POST /v1/handoff/table` | **401** `UNAUTHORIZED` | PASS |
| 管理员访问他人结果 | `e_admin` 调同一 table/chart 交接 | **404** `RUN_NOT_FOUND`（不泄露他人运行存在性；管理员仍无正文/资产访问权） | PASS（权限边界符合 UI-V04 口径） |

说明：这两类接口即需求中「未接真实流水线时由模拟接收端验证」的专项交接；本次以真实已解析资产走通请求、返回 Handoff 与受控下载地址，并验证了类型、不存在、未登录、管理员越权四类反向路径。

## 2. 评测失败回查

### 2.1 测试方式（如实说明）

为验证「失败态可回查」的 API 与前端展示链路，本次在本地测试库构造了失败态记录：

1. 管理员通过真实 API `POST /v1/eval/plans` 创建方案（`dataset_ver=0.1.2, metric_ver=1, script_ver=1, policy_id=1`，返回 201，plan_id=1）。
2. 因真实评测 worker 在执行成功路径时不会稳定产生失败态，使用本地 MySQL 在 `eval_run` 插入一条 `status=FAILED`、`failure_reason=EVALUATION_SCRIPT_FAILED: 评测脚本执行失败（R4 验收构造的失败态测试记录）` 的记录（run_id=2），**未改业务代码、未伪造评测指标**。
3. 通过真实 API 与浏览器页面回查；测完已清理测试记录（`eval_run` 与 `eval_plan` 均回到 0 条），不影响本地数据。

### 2.2 结果

| 验证项 | 请求 / 操作 | 实际结果 | 判定 |
|---|---|---|---|
| 失败详情 API | 管理员 `GET /v1/eval/runs/2` | **200**；`run_id=2`、`plan_id=1`、`parser_ver=1`、`status=FAILED`、`failure_reason=EVALUATION_SCRIPT_FAILED: 评测脚本执行失败（R4 验收构造的失败态测试记录）`、`metrics=[]`、`cases=[]` | PASS |
| 方案运行列表 | 管理员 `GET /v1/eval/plans/1/runs?page=1&size=20` | **200**，`total=1`，条目 `run_id=2, plan_id=1, status=FAILED` | PASS |
| 未登录访问失败详情 | 未登录 `GET /v1/eval/runs/2` | **401** | PASS |
| 普通用户访问失败详情 | 普通用户 `GET /v1/eval/runs/2` | **403** | PASS |
| 失败回查页面 | 浏览器以 `e_admin` 登录 → `/evals`（自动选中方案 1 与失败运行 #2） | 页面调用 `GET /v1/eval/plans/1/runs` 与 `GET /v1/eval/runs/2`；页面出现「评测 #2 · 解析器 1」、告警区标题「评测失败」及完整 `failure_reason` 文本（`role=alert`）；截图 `eval-failure-page.png` | PASS |

说明：本次验证的是失败记录写入后的**回查展示**（API + 页面）；真实评测 worker 在异常时写入 `FAILED/failure_reason` 的路径未被强行触发（不在本地正常服务上人为破坏评测任务）。如需要覆盖 worker 真实失败，可由 B/A 另做故障注入测试。

## 3. 结论

- 「两类专项模拟接收」：表格 handoff 与图表 handoff 均实测 **PASS**（含受控下载、类型/存在性/认证/管理员越权负例）。
- 「评测失败回查」：管理员的失败详情 API、运行列表、登录/越权边界与前端失败提示展示均 **PASS**（基于测试库构造的 FAILED 记录）。
- 证据目录：`evaluation/report/evidence/e2e/2026-12-24-r4-extra/`（`handoff-api.json`、`eval-failure-api.json`、`eval-failure-ui.json`、`eval-failure-page.png`）。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（记录人） | 宿家铭 | 补充两项 PASS | 2026-12-24 |