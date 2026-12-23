# ParseDock 服务端 JUnit 验收执行记录（含 J-07~J-09 边界补齐与 D-J08-01 关闭后复跑）

> 归属：E · 宿家铭（测试与质量评估）；被测对象：B · 都领宾（`server/` 后端）。  
> 本记录只陈述 2026-12-23 实际执行结果；**未执行或未覆盖的项单独列出，不算通过**。  
> 执行经过：首轮完成 J-01~J-10 主链路 26 项并运行通过（21:25，26/26）；第二轮补齐 J-04 步骤 8 与 J-10 边界 4 项后复跑 **30/30 通过**（21:55）；第三轮补齐 J-07 步骤 4~5、J-08 步骤 1~3/5/6、J-09 步骤 4~7 共 14 项后复跑 **44/44 通过**（22:12）；D-J08-01 契约在 PR #13 修正并合入 `main` 后，第四轮移除测试中的临时 `page_count` 处理，2026-12-23 23:27 复跑 **44/44 通过**。本记录与证据均为第四轮复跑结果（`Finished at 2026-12-23T23:27:08+08:00`）。  
> 证据目录：`evaluation/report/evidence/junit/2026-12-23/`（`env.txt`、`junit-run.txt`、`surefire-txt/`；`junit-run.txt` 由原始 `junit-run.log` 改后缀避免被 `.gitignore` 的 `*.log` 忽略）。

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | JUnit-H1（B 后端 M6~M10 合并后，含三轮边界补齐及 D-J08-01 关闭后复跑） |
| 执行日期 | 2026-12-23 23:27（UTC+8） |
| 执行人 | E · 宿家铭 |
| 分支 / 代码基线 | `main`；基线 `72e7d96`（PR #3、PR #13 已合并）；本轮关闭 D-J08-01 的测试/记录改动在工作区，尚未提交 |
| 被测模块 | B 的 `server/`（Spring Boot 3.5.7，Flyway V1~V6） |
| 测试代码 | `server/src/test/java/org/parsedock/acceptance/`（10 个测试类 + `support/ApiTestSupport.java` + `support/CandidateBundleFixture.java`） |
| 测试配置 | `server/src/test/resources/application-test.yml` |
| 执行环境 | Windows 11 家庭版中文版（10.0.26300）；Microsoft OpenJDK 21.0.13.1+2；MySQL Community Server 8.4.10（`127.0.0.1:3306`，独立测试库 `parsedock_test`，root 空密码）；J-08 步骤 3 额外用 Python 3.14.5 + jsonschema 4.26.0（`D:\Python\python.exe`） |
| 执行命令 | `cd D:\Downloads\ParseDock\server` → 设置 `JAVA_HOME` 为 JDK 21 → `.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"` |
| 汇总结果 | **Tests run: 44, Failures: 0, Errors: 0, Skipped: 0；BUILD SUCCESS；总耗时 30.486 s** |

## 1. 执行环境与隔离措施

- 使用独立测试库 `parsedock_test`，不连接开发库 `parsedock`；每轮由 Flyway 自动迁移至 V6。
- `application-test.yml` 按 B 的验收口径配置：`parsedock.worker.enabled=false`、`parsedock.publish.enabled=false`、`parsedock.evaluation.enabled=false`、`parsedock.bootstrap.enabled=false`；对象存储指向独立的 `TEST_OBJECT_ROOT` 临时目录。
- `AgentClient` 使用 `@MockitoBean` 模拟（`isReachable=true`、`probe` 返回 `TXT/AUTO`），不依赖真实 Python Agent 服务；测试中由 `CandidateBundleFixture` 构造符合 B 的 `CandidateBundleReader` / `CandidateBundleValidator` 规则的候选包 ZIP（TXT，可选一张图片及 WARN 质量问题，或按用例构造硬校验失败/非法引用变体），通过手动调用 `WorkerService.tick()`、`CandidatePublishService.tick()` 验证真实发布、查询、恢复与导出链路。
- J-08 步骤 3 通过子进程调用 `evaluation/scripts/validate_ir.py`（JDK 测试环境外的 Python 3.14.5 + jsonschema 4.26.0）；本轮直接把原始导出 IR（含 `page_count`）交给脚本校验，不再移除该字段；其余用例不依赖 Python。
- 每个用例使用唯一前缀创建用户/任务/文件，`@AfterEach` 清理自建数据（含数据库行、对象存储对象、评测方案/运行/指标/样例等）。第四轮执行后核对 `parsedock_test`：`app_user=0`、`parse_job=0`、`result_rev=0`、`eval_plan=0`、`eval_run=0`、`eval_metric=0`、`eval_case=0`、`process_step=0`，无残留。

## 2. 分类执行结果

| 用例 | 测试类（`org.parsedock.acceptance`） | 方法数 | 通过 | 失败/错误/跳过 | 覆盖内容摘要 |
|---|---|---:|---:|---:|---|
| J-01 注册及停用 | `AccountLifecycleTest` | 5 | 5 | 0/0/0 | 注册只建普通用户并拒绝重复；注册夹带 `role` 不能提权；错密码登录被拒、管理员可停用用户；非管理员调管理接口被拒；最后一个启用管理员不能被停用 |
| J-02 会话失效 | `SessionInvalidationTest` | 5 | 5 | 0/0/0 | 登出后旧 Cookie 失效；重新登录轮换 sessionId 且旧 session 失效；登录后与写请求的 CSRF 刷新校验；伪造 session 被拒；停用用户撤销既有会话 |
| J-03 跨账户下载 | `CrossAccountDownloadTest` | 3 | 3 | 0/0/0 | 其他用户与管理员不能下载原件；其他用户不能读运行/任务历史；结果详情、`revisions`、指定版本、资产下载、`export`、`location` 跨账户均 404 且不泄露正文；ADMIN 仅可读 `location` 定位（不含正文与资产），结果/资产仍 404；owner 读取结果、资产、导出、定位正常 |
| J-04 并发幂等 | `ConcurrentIdempotencyTest` | 4 | 4 | 0/0/0 | 8 线程同 `Idempotency-Key` 并发仅 1 个 202 + 7 个 200，重放同一 `request_no`/`task_id`，库中仅 1 个任务与运行；顺序重放、route/file 冲突 409 `IDEMPOTENCY_CONFLICT`；非法/空/缺失键 400；人工重解析使用新 `request_no` 且可重放，运行历史 2 条；**步骤 8**：Agent 返回可重试异常后任务保留原 `request_no`/`claim_token` 等待重试，租约到期自动重试沿用原 `request_no` 续跑（新 `claim_token`、进度 50），不新建请求号/任务且不再次 `startRun` |
| J-05 跨任务换件 | `CrossTaskFileSwapTest` | 3 | 3 | 0/0/0 | 重解析请求体夹带 `file_id` 被拒绝（B PR #12 修复后通过）；数据库复合外键拒绝“任务 + 外部文件”的 `parse_job`；T1/T2 任务的运行始终绑定各自文件，不串件 |
| J-06 租约过期写回 | `LeaseExpiryWritebackTest` | 3 | 3 | 0/0/0 | 领取写 `claim_token`/`lease_until`，过期租约可被重领；`READY` 候选包阶段落库但不重复 `startRun`；旧 `claim_token` 迟到调用 `processClaim` 不能发布且不写结果，租约过期后新 token 正常发布为 `DONE` 并写 `result_rev`/`content_block`/`process_step` |
| J-07 事务失败回滚 | `TransactionRollbackTest` | 6 | 6 | 0/0/0 | 步骤 1~3：MySQL 临时 trigger 强制 `content_block` 插入失败，任务 `FAILED`/`PUBLISH_FAILED`，结果五表 0 行、无发布输出步骤、`published/<requestNo>` 无残留。步骤 4：4 个硬校验失败候选（`[[asset:3]]` 断链、孤儿资产、资产路径 `assets/../img1.png`、锚点 `part_no` 1→3 不连续）均被拒为 `FAILED`/`CANDIDATE_INVALID`，`GET /v1/runs/{r}` 可查错误码，结果行/版本为 0 且无对象残留。步骤 5：清除 trigger 后在同一任务上重新受理（reparse）并发布成功 rev1，原失败任务保持 0 行无残留 |
| J-08 跨版本引用 | `CrossVersionReferenceTest` | 6 | 6 | 0/0/0 | 步骤 4/7：restore 生成 rev2（`restored_from=1`）、修改 rev2 正文不影响 rev1、版本列表顺序、两版资产/定位、不存在版本 404、跨账户 404。步骤 1：重解析候选图块引用 `[[asset:3]]` 但自身无资产（以及资产夹带 `rev_no=1` 字段）均被拒 `CANDIDATE_INVALID`，不产生版本。步骤 2：quality 疑点指向不存在块号/越界 `part_no` 被拒。步骤 3：`validate_ir.py` 对合规 IR 退出 0、删除资产后退出 1 并报「缺少对应资产」，与发布校验一致（原始导出 IR 含 `page_count`，直接校验，不再移除字段；D-J08-01 已关闭）。步骤 5：删除 rev2 的资产行后 `GET /revisions/2/assets/3` 返回 404 `ASSET_NOT_FOUND`，不回退读 rev1。步骤 6：`part=ir` 只含 rev1 正文/资产；`part=assets` 只含 `assets/img1.png` 不含 rev2 `rev2_only.png`；`part=zip` 的 `manifest.json` 摘要逐项与 ZIP 文件 SHA-256 自洽 |
| J-09 并发恢复 | `ConcurrentRestoreTest` | 5 | 5 | 0/0/0 | 步骤 1~3：两个独立登录会话并发 `restore` 恰好 1 个 201 + 1 个 409 `REV_CONFLICT`；仅 1 条 `RESTORE` 步骤（`source_rev=1`/`output_rev=2`），rev1/rev2 块数一致。步骤 4：插入 `eval_case(job_id, rev_no=1)` 后恢复出 rev2，评测引用仍为 `(job_id, rev_no=1)`。步骤 5：`expected_rev=0` 返回 400/422，`expected_rev=99` 返回 409 `REV_CONFLICT`。步骤 6：`source_rev=99` 返回 404 `REVISION_NOT_FOUND`、`step_no=99` 返回 404 `STEP_NOT_FOUND`。步骤 7：其他 USER 与 ADMIN（非 owner）恢复均 403/404，未登录 401/403；上述拒绝均不新增版本 |
| J-10 评测基线隔离 | `EvalBaselineIsolationTest` | 4 | 4 | 0/0/0 | ADMIN `/v1/eval/options`、创建方案（真实 `evaluation/` 资料校验通过）、方案列表可查；无基线 delta 为 `null`；基线 delta（RATIO `-15.0000` 百分点 / SECOND `2.500` 秒）；跨方案/未完成/不存在基线 409（`BASELINE_INVALID`/`BASELINE_NOT_COMPLETED`）；不可用 `parser_ver` 422；缺字段/未知字段 400；**方案只读**：PATCH 方案返回 404/405 且原方案不变，新建请求夹带 `plan_id` 被 400 拒绝，重复/改条件另建新 `plan_id` 且旧方案字段与 `environment` 不变；**历史结果不变**：runB 绑定固定 `eval_case`（含 `request_no`/`rev_no`）后，方案 A 再次复跑 runC，回读 runB 的完整 Evaluation 与复跑前逐字段一致；**权限**：普通 USER 对 options/plans/plan runs/start/runs 全部 403，未登录（带 CSRF）全部 401 |
| **合计** | 10 个测试类 | **44** | **44** | **0/0/0** | 全部用例启用，无 `@Disabled` 跳过 |

## 3. 缺陷与修复记录

| 编号 | 关联用例 | 现象 | 修复/处理 | 复测结论 | 证据 |
|---|---|---|---|---|---|
| D-J05-01 | J-05 | 重解析请求体夹带 `file_id` 时 `ReparseRequest` 未拒绝未知字段，返回 202 而非 400/422，违反 `additionalProperties:false` 契约 | B 在 PR #12（`origin/main` `2a8c494`，仅改 `ReparseRequest` 增加 `@JsonAnySetter` + `@AssertTrue`）修复 | 本轮 `CrossTaskFileSwapTest.reparseBodyWithFileIdIsRejected` **PASS** | `junit-run.txt`、`surefire-txt/org.parsedock.acceptance.CrossTaskFileSwapTest.txt` |
| T-JUNIT-01 | J-03/06/07/08/09 | 首轮补齐时自建 `CandidateBundleFixture` 的 NODE 锚点多写了 `page_no`/`bbox` 等 null 字段，被 B 的严格 JSON 结构校验判为 `CANDIDATE_INVALID`（首次运行 5 项失败） | 修正测试夹具，NODE 锚点只保留 `part_no`、`kind`、`node_path` | 修正后首轮 26/26 **PASS**；后续 30/30、44/44 复跑均通过（属测试夹具问题，非产品缺陷） | `junit-run.txt`（2026-12-23 22:12 复跑） |
| T-JUNIT-02 | J-07/J-08 | 第三轮首跑时测试代码有两处自身问题：J-07 硬校验测试误断言 `process_step` 为 0（Agent 阶段已落库 `txt_parse` 步骤）；`discontinuousAnchorParts` 直接修改不可变锚点列表抛 `UnsupportedOperationException`；另发现 J-08 合规 IR 测试受 `page_count` 契约不一致影响 | 改为断言“无发布输出步骤（`output_rev`/`snapshot_key` 均空）”；先复制再追加锚点；`validate_ir.py` 测试第三轮曾临时移除 `page_count`，第四轮契约修正后已移除该临时处理 | 修正后 17 项目标用例全通过，全量 44/44 **PASS**（测试代码问题，非产品缺陷） | `junit-run.txt`、`surefire-txt/org.parsedock.acceptance.TransactionRollbackTest.txt`、`...CrossVersionReferenceTest.txt` |
| D-J08-01 | J-08 步骤 3 / 导出 IR | B 的 V6 给结果响应与导出 IR 增加 `page_count`，原 `contracts/ir.schema.json` 的 `IR` 定义为 `additionalProperties:false` 且未列出 `page_count`；`GET /v1/runs/{r}/revisions/1/export?part=ir` 的原始导出直接交给 `evaluation/scripts/validate_ir.py` 曾退出 1，报 `Additional properties are not allowed ('page_count' was unexpected)` | A 确认由 E 在 PR #13（`a886e7f`，已并入 `main` `72e7d96`）为 `contracts/ir.schema.json`、`contracts/openapi.json`、`contracts/examples.json`、`contracts/index.html` 的 `IR` / `Candidate` 增加可选 `page_count`（正整数或 `null`）；J-08 步骤 3 移除临时删除字段逻辑，直接校验原始导出 | **已关闭**：第四轮 2026-12-23 23:27 复跑 44/44 PASS，原始导出 IR 直接通过 `validate_ir.py` | `junit-run.txt`、`surefire-txt/org.parsedock.acceptance.CrossVersionReferenceTest.txt` |

- 首轮草稿中 5 个 `@Disabled` 占位（J-03 结果类、J-06 旧令牌发布、J-07、J-08、J-09）已全部启用并通过，当前无跳过用例。
- 第二轮补齐 J-04 步骤 8 与 J-10 边界 4 项后全量 30/30 PASS；第三轮补齐 J-07 步骤 4~5（+5 方法）、J-08 步骤 1~3/5/6（+5 方法）、J-09 步骤 4~7（+4 方法）共 14 项，修正测试自身问题后全量 44/44 PASS。
- 第三轮未修改任何生产代码或 `contracts/`；发现项 `D-J08-01` 仅记录，不在第三轮擅自修改 schema。后续 A 确认由 E 修改契约并在 PR #13 合并（`contracts/` 4 个文件）；第四轮 E 只移除测试中的临时 `page_count` 处理、更新记录与证据，未修改生产代码，复跑 44/44 PASS。

## 4. 未覆盖 / 不能宣称通过的部分

已补齐并通过的 JUnit 边界：J-04 步骤 8、J-07 步骤 4~5、J-08 步骤 1~3/5/6、J-09 步骤 4~7、J-10 全步骤边界。至此 B 的 `evaluation/junit-test-cases.md` 清单 **J-01~J-10 所列步骤在 JUnit 层均有自动化覆盖**。但以下事项仍未验证（`D-J08-01` 已关闭）：

| 项 | 状态 | 说明 |
|---|---|---|
| J-08 步骤 3 对“原始导出 IR”的直接校验 | **已关闭（D-J08-01）** | 契约已由 PR #13 更新；第四轮直接校验原始导出 IR（含 `page_count`）：合规 IR 退出 0、篡改后退出 1，不再移除字段 |
| J-10 真实评测执行 | **未跑真实 evaluate.py/评测 worker** | 测试配置关闭了 `parsedock.evaluation.enabled`；测试通过 SQL 将 `eval_run` 置 `DONE` 并写入 `eval_metric`/`eval_case`，验证的是查询/delta 计算、基线与只读隔离，不代表真实评测 worker 已执行出指标 |
| 真实 D 侧 Python Agent 端到端 | **未覆盖** | 本轮 `AgentClient` 用 `@MockitoBean` 模拟，候选包由测试夹具构造；D 的 `agent/skills/document.py` 尚未合入 `main`，真实解析→候选包→发布全链路需 D 合入后另测 |
| 真实 `evaluation/scripts/evaluate.py` 指标输出 / 完整回归报告 | **未生成** | 依赖 D 的真实解析结果与评测运行；本轮只提供 JUnit 验收记录，不替代完整指标回归报告（模板见 `evaluation/report/regression-report-template.md`） |
| 前端 UI 验收 | **未更新** | 现有 `evaluation/report/ui-h1-acceptance.md` 基于旧 `wsc@1bb16f2`，C 新前端已合入 `main`，需另安排复验，不计入本轮 JUnit 结论 |
| 智能体单测归属 | **待 A 确认** | README §3 写 D 维护智能体单测，§8 E 清单也列出；本目录未包含 Python 智能体单测 |

## 5. 结论与复现

- 本轮对 B 后端在真实 Spring Boot + MySQL 8.4 测试环境（`AgentClient` 模拟 + 测试夹具候选包，J-08 步骤 3 调用 Python `validate_ir.py`）下执行 `org.parsedock.acceptance.*Test` 共 **44 项，全部通过，0 失败/0 错误/0 跳过**，可复现。
- 结论适用范围：**服务端 JUnit 验收 44/44 通过**；J-01~J-10 清单步骤在 JUnit 层均已补齐，但**不能宣称“B 后端完全无缺陷”或“整个系统端到端验收通过”**：D 的真实解析 Agent 与真实评测 worker/`evaluate.py` 未接入验证，真实指标/回归报告与 UI 复验未完成；原 `D-J08-01`（`page_count` 与 IR schema 不一致）已通过 PR #13 修正并复测关闭。
- 复现命令（PowerShell）：

```powershell
cd D:\Downloads\ParseDock\server
$env:JAVA_HOME = 'D:\java\jdk-21.0.13.1+2'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"
```

- 复现前提：本机 MySQL 8.4 已启动，测试库 `parsedock_test` 为空库或可被 Flyway 迁移；如需指向其他库，用环境变量 `TEST_MYSQL_URL`、`TEST_MYSQL_USER`、`TEST_MYSQL_PASSWORD`、`TEST_OBJECT_ROOT` 覆盖 `application-test.yml` 默认值；J-08 步骤 3 需 Python 3.14 + `jsonschema`（默认尝试 `D:\Python\python.exe`，也可用 `PARSEDOCK_PYTHON` 指定）。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 执行与记录 | 宿家铭 | 44/44 通过（0 失败/0 错误/0 跳过）；D-J08-01 已关闭；未验证项已如实列明 | 2026-12-23 |
| B 确认（被测方） | 都领宾 | 待确认 | — |
| A 审核（签收） | 崔哲超 | 待复核 | — |