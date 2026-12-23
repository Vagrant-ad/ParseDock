# ParseDock 服务端 JUnit 验收执行记录（含第二轮补齐）

> 归属：E · 宿家铭（测试与质量评估）；被测对象：B · 都领宾（`server/` 后端）。  
> 本记录只陈述 2026-12-23 实际执行结果；**未执行或未覆盖的项单独列出，不算通过**。  
> 执行经过：首轮完成 J-01~J-10 主链路 26 项并运行通过（21:25，26/26）；随后补齐 J-04 步骤 8（自动重试沿用原 `request_no`）与 J-10 方案只读/历史结果不变/全端点 403/401 边界，新增 4 项后复跑 **30/30 通过**（21:55）。本记录与证据均为 30 项复跑结果。  
> 证据目录：`evaluation/report/evidence/junit/2026-12-23/`（`env.txt`、`junit-run.txt`、`surefire-txt/`；`junit-run.txt` 由原始 `junit-run.log` 改后缀避免被 `.gitignore` 的 `*.log` 忽略）。

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | JUnit-H1（首轮，B 后端 M6~M10 合并后） |
| 执行日期 | 2026-12-23 21:55（UTC+8） |
| 执行人 | E · 宿家铭 |
| 分支 / 代码基线 | `feature/evaluation-test`；基线 `be2e9d6`（PR #3 已推送）；本轮补齐 J-04 步骤 8 / J-10 边界的改动在工作区，尚未提交 |
| 被测模块 | B 的 `server/`（Spring Boot 3.5.7，Flyway V1~V6） |
| 测试代码 | `server/src/test/java/org/parsedock/acceptance/`（10 个测试类 + `support/ApiTestSupport.java` + `support/CandidateBundleFixture.java`） |
| 测试配置 | `server/src/test/resources/application-test.yml` |
| 执行环境 | Windows 11 家庭版中文版（10.0.26300）；Microsoft OpenJDK 21.0.13.1+2；MySQL Community Server 8.4.10（`127.0.0.1:3306`，独立测试库 `parsedock_test`，root 空密码） |
| 执行命令 | `cd D:\Downloads\ParseDock\server` → 设置 `JAVA_HOME` 为 JDK 21 → `.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"` |
| 汇总结果 | **Tests run: 30, Failures: 0, Errors: 0, Skipped: 0；BUILD SUCCESS；总耗时 19.459 s** |

## 1. 执行环境与隔离措施

- 使用独立测试库 `parsedock_test`，不连接开发库 `parsedock`；每轮由 Flyway 自动迁移至 V6。
- `application-test.yml` 按 B 的验收口径配置：`parsedock.worker.enabled=false`、`parsedock.publish.enabled=false`、`parsedock.evaluation.enabled=false`、`parsedock.bootstrap.enabled=false`；对象存储指向独立的 `TEST_OBJECT_ROOT` 临时目录。
- `AgentClient` 使用 `@MockitoBean` 模拟（`isReachable=true`、`probe` 返回 `TXT/AUTO`），不依赖真实 Python Agent 服务；测试中由 `CandidateBundleFixture` 构造符合 B 的 `CandidateBundleReader` / `CandidateBundleValidator` 规则的候选包 ZIP（TXT，可选一张图片及 WARN 质量问题），通过开启 `CandidatePublishService.tick()` / `RestoreService` 验证真实发布、查询、恢复链路。
- 每个用例使用唯一前缀创建用户/任务/文件，`@AfterEach` 清理自建数据（含数据库行、对象存储对象、评测方案/运行/指标/样例等）。执行后核对 `parsedock_test`：`app_user=0`、`parse_job=0`、`eval_plan=0`、`eval_run=0`、`eval_metric=0`、`eval_case=0`、`result_rev=0`，无残留。

## 2. 分类执行结果

| 用例 | 测试类（`org.parsedock.acceptance`） | 方法数 | 通过 | 失败/错误/跳过 | 覆盖内容摘要 |
|---|---|---:|---:|---:|---|
| J-01 注册及停用 | `AccountLifecycleTest` | 5 | 5 | 0/0/0 | 注册只建普通用户并拒绝重复；注册夹带 `role` 不能提权；错密码登录被拒、管理员可停用用户；非管理员调管理接口被拒；最后一个启用管理员不能被停用 |
| J-02 会话失效 | `SessionInvalidationTest` | 5 | 5 | 0/0/0 | 登出后旧 Cookie 失效；重新登录轮换 sessionId 且旧 session 失效；登录后与写请求的 CSRF 刷新校验；伪造 session 被拒；停用用户撤销既有会话 |
| J-03 跨账户下载 | `CrossAccountDownloadTest` | 3 | 3 | 0/0/0 | 其他用户与管理员不能下载原件；其他用户不能读运行/任务历史；结果详情、`revisions`、指定版本、资产下载、`export`、`location` 跨账户均 404 且不泄露正文；ADMIN 仅可读 `location` 定位（不含正文与资产），结果/资产仍 404；owner 读取结果、资产、导出、定位正常 |
| J-04 并发幂等 | `ConcurrentIdempotencyTest` | 4 | 4 | 0/0/0 | 8 线程同 `Idempotency-Key` 并发仅 1 个 202 + 7 个 200，重放同一 `request_no`/`task_id`，库中仅 1 个任务与运行；顺序重放、route/file 冲突 409 `IDEMPOTENCY_CONFLICT`；非法/空/缺失键 400；人工重解析使用新 `request_no` 且可重放，运行历史 2 条；**步骤 8**：Agent 返回可重试异常后任务保留原 `request_no`/`claim_token` 等待重试，租约到期自动重试沿用原 `request_no` 续跑（新 `claim_token`、进度 50），不新建请求号/任务且不再次 `startRun` |
| J-05 跨任务换件 | `CrossTaskFileSwapTest` | 3 | 3 | 0/0/0 | 重解析请求体夹带 `file_id` 被拒绝（B PR #12 修复后通过）；数据库复合外键拒绝“任务 + 外部文件”的 `parse_job`；T1/T2 任务的运行始终绑定各自文件，不串件 |
| J-06 租约过期写回 | `LeaseExpiryWritebackTest` | 3 | 3 | 0/0/0 | 领取写 `claim_token`/`lease_until`，过期租约可被重领；`READY` 候选包阶段落库但不重复 `startRun`；旧 `claim_token` 迟到调用 `processClaim` 不能发布且不写结果，租约过期后新 token 正常发布为 `DONE` 并写 `result_rev`/`content_block`/`process_step` |
| J-07 事务失败回滚 | `TransactionRollbackTest` | 1 | 1 | 0/0/0 | 用 MySQL 临时 trigger 强制 `content_block` 插入失败，发布任务置 `FAILED` / `PUBLISH_FAILED`；`result_rev`、`content_block`、`source_anchor`、`asset`、`quality_issue` 均 0 行；`process_step` 无输出版本/快照写回；`published/<requestNo>` 无残留文件 |
| J-08 跨版本引用 | `CrossVersionReferenceTest` | 1 | 1 | 0/0/0 | 以 rev1 为源执行 restore 生成 rev2（`restored_from=1`），各结果表 rev1/rev2 行数一致；修改 rev2 正文不影响 rev1；`revisions` 按 rev2、rev1 返回；rev1/rev2 的资产下载与 `location` 均可定位且 `rev_no` 对应；不存在版本 404 `REVISION_NOT_FOUND`；其他用户读 rev2 404 且不含正文 |
| J-09 并发恢复 | `ConcurrentRestoreTest` | 1 | 1 | 0/0/0 | 两个独立登录会话同时对同一运行发 `restore`（相同 `expected_rev`/`source_rev`）：恰好 1 个 201 + 1 个 409 `REV_CONFLICT`；库中 `result_rev=2`、`restored_from=1`，仅 1 条 `RESTORE` 审计步骤（`source_rev=1`/`output_rev=2`），rev1 与 rev2 块数一致 |
| J-10 评测基线隔离 | `EvalBaselineIsolationTest` | 4 | 4 | 0/0/0 | ADMIN `/v1/eval/options`、创建方案（真实 `evaluation/` 资料校验通过）、方案列表可查；无基线 delta 为 `null`；基线 delta（RATIO `-15.0000` 百分点 / SECOND `2.500` 秒）；跨方案/未完成/不存在基线 409（`BASELINE_INVALID`/`BASELINE_NOT_COMPLETED`）；不可用 `parser_ver` 422；缺字段/未知字段 400；**方案只读**：PATCH 方案返回 404/405 且原方案不变，新建请求夹带 `plan_id` 被 400 拒绝，重复/改条件另建新 `plan_id` 且旧方案字段与 `environment` 不变；**历史结果不变**：runB 绑定固定 `eval_case`（含 `request_no`/`rev_no`）后，方案 A 再次复跑 runC，回读 runB 的完整 Evaluation 与复跑前逐字段一致；**权限**：普通 USER 对 options/plans/plan runs/start/runs 全部 403，未登录（带 CSRF）全部 401 |
| **合计** | 10 个测试类 | **30** | **30** | **0/0/0** | 全部用例启用，无 `@Disabled` 跳过 |

## 3. 缺陷与修复记录

| 编号 | 关联用例 | 现象 | 修复/处理 | 复测结论 | 证据 |
|---|---|---|---|---|---|
| D-J05-01 | J-05 | 重解析请求体夹带 `file_id` 时 `ReparseRequest` 未拒绝未知字段，返回 202 而非 400/422，违反 `additionalProperties:false` 契约 | B 在 PR #12（`origin/main` `2a8c494`，仅改 `ReparseRequest` 增加 `@JsonAnySetter` + `@AssertTrue`）修复 | 本轮 `CrossTaskFileSwapTest.reparseBodyWithFileIdIsRejected` **PASS** | `junit-run.txt`、`surefire-txt/org.parsedock.acceptance.CrossTaskFileSwapTest.txt` |
| T-JUNIT-01 | J-03/06/07/08/09 | 本轮补齐时自建 `CandidateBundleFixture` 的 NODE 锚点多写了 `page_no`/`bbox` 等 null 字段，被 B 的严格 JSON 结构校验判为 `CANDIDATE_INVALID`（首次运行 5 项失败） | 修正测试夹具，NODE 锚点只保留 `part_no`、`kind`、`node_path` | 修正后首轮 26/26 全部 **PASS**（属测试夹具问题，非产品缺陷；首轮失败日志未单独留档，现留证据为 30 项复跑） | `junit-run.txt`（2026-12-23 21:55 复跑） |

- 首轮草稿中 5 个 `@Disabled` 占位（J-03 结果类、J-06 旧令牌发布、J-07、J-08、J-09）已全部启用并通过，当前无跳过用例。
- 补齐 J-04 步骤 8 与 J-10 边界的 4 个新增方法一次通过；全量 30 项复跑 **30/30 PASS**。

## 4. 未覆盖 / 不能宣称通过的部分

| 项 | 状态 | 说明 |
|---|---|---|
| J-07 步骤 4、5（硬校验失败候选拒绝发布；故障修复后重新受理/领取成功） | **未单独覆盖** | `TransactionRollbackTest` 只覆盖发布事务中途失败回滚、任务 `FAILED` 与对象清理；断链/孤儿资产/路径越界等硬校验失败与修复后重领未逐项断言 |
| J-08 步骤 1、2、3、5、6（跨版本非法候选拒绝、篡改 IR 用 `validate_ir.py` 校验、按版本导出 IR/assets ZIP、访问其他版本才有的资产返回 404） | **未单独覆盖** | `CrossVersionReferenceTest` 已覆盖 rev2 生成、各表版本隔离、rev1/rev2 读取与定位、不存在版本 404、跨账户不泄露；上述非法候选/导出/`validate_ir.py` 一致性未逐项覆盖 |
| J-09 步骤 4、5、6、7（评测引用保持指向 rev1；`expected_rev` 非当前版本拒绝；`source_rev`/`step_no` 不存在拒绝；非本人/未授权 restore 拒绝） | **未单独覆盖** | `ConcurrentRestoreTest` 已覆盖双会话并发仅 1 个 201 + 1 个 409 `REV_CONFLICT`、仅 1 条 RESTORE 步骤及块副本；上述引用保持不变/非法参数/越权未逐项断言 |
| J-10 真实评测执行 | **未跑真实 evaluate.py/评测 worker** | 测试配置关闭了 `parsedock.evaluation.enabled`；测试通过 SQL 将 `eval_run` 置 `DONE` 并写入 `eval_metric`/`eval_case`，验证的是查询/delta 计算、基线与只读隔离，不代表真实评测 worker 已执行出指标 |
| 真实 D 侧 Python Agent 端到端 | **未覆盖** | 本轮 `AgentClient` 用 `@MockitoBean` 模拟，候选包由测试夹具构造；D 的 `agent/skills/document.py` 尚未合入 `main`，真实解析→候选包→发布全链路需 D 合入后另测 |
| 真实 `evaluation/scripts/evaluate.py` 指标输出 / 完整回归报告 | **未生成** | 依赖 D 的真实解析结果与评测运行；本轮只提供 JUnit 验收记录，不替代完整指标回归报告（模板见 `evaluation/report/regression-report-template.md`） |
| 前端 UI 验收 | **未更新** | 现有 `evaluation/report/ui-h1-acceptance.md` 基于旧 `wsc@1bb16f2`，C 新前端已合入 `main`，需另安排复验，不计入本轮 JUnit 结论 |

## 5. 结论与复现

- 本轮对 B 后端在真实 Spring Boot + MySQL 8.4 测试环境（`AgentClient` 模拟）下执行 `org.parsedock.acceptance.*Test` 共 **30 项，全部通过，0 失败/0 错误/0 跳过**，可复现。
- 结论适用范围：**服务端验收测试（Mock Agent + 夹具候选包）30 项通过**；J-04 步骤 8 与 J-10 全步骤边界已补齐，但 `evaluation/junit-test-cases.md` 中 J-07/J-08/J-09 仍有部分子步骤未逐项自动化（见第 4 节），不能宣称“B 的全部清单步骤 100% 跑完”，更不等于整个系统端到端验收通过。
- 复现命令（PowerShell）：

```powershell
cd D:\Downloads\ParseDock\server
$env:JAVA_HOME = 'D:\java\jdk-21.0.13.1+2'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"
```

- 复现前提：本机 MySQL 8.4 已启动，测试库 `parsedock_test` 为空库或可被 Flyway 迁移；如需指向其他库，用环境变量 `TEST_MYSQL_URL`、`TEST_MYSQL_USER`、`TEST_MYSQL_PASSWORD`、`TEST_OBJECT_ROOT` 覆盖 `application-test.yml` 默认值。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 执行与记录 | 宿家铭 | 30/30 通过（0 失败/0 错误/0 跳过）；未覆盖项已如实列明 | 2026-12-23 |
| B 确认（被测方） | 都领宾 | 待确认 | — |
| A 审核（签收） | 崔哲超 | 待复核 | — |