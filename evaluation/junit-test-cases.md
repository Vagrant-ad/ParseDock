# ParseDock 服务端 JUnit 用例清单（E · 验收）

本文是 README 第 8 节「JUnit」条目（10 类）的用例设计基线，用于 E 向 B 交付验收口径。接口、字段、响应码以 `contracts/openapi.json` 为准，行为约束取自 README 第 5、6 节与第 8 节。

- 版本：0.1.0（设计基线，2026-12-22）
- 状态：已定稿，交 B 对照实现与自测
- 维护：E · 宿家铭（`evaluation/`）；被测代码：B · 都领宾（`server/`）
- 落地说明：本文只定义「测什么、怎么判」。具体 JUnit 类名、测试库连接与运行命令由 B 在 `server/src/test/java/org/parsedock/` 实现时回填（见第 3 节待回填项）。接口路径或字段若被 A 变更，本文对应行同步修改。

## 1. 通用约定

- 框架：JUnit 5（`org.junit.jupiter`）+ Spring Boot Test；HTTP 层用 MockMvc，服务层用 Mockito。权限、会话、事务、并发相关优先走真实测试库（MySQL 8）集成测试，不 mock 数据库约束。
- 会话与 CSRF：先 `GET /v1/csrf` 拿 `JSESSIONID` 与 token；登录成功后重新 `GET /v1/csrf` 刷新 token；写请求带 `X-CSRF-TOKEN`。401 = 未登录或会话失效，403 = 已登录但无权，404 = 资源不存在或不可见，409 = 冲突，422 = 结构/引用错误。
- 数据隔离：每个测试用唯一前缀账号/文件名；用例结束清理自己造的数据；测试库不得指向开发/集成库，不得放入真实用户文档。
- 时间：租约、超时类用例通过可配置属性或可注入时钟缩短（属性名由 B 回填），不得 `Thread.sleep` 真实长租约。
- 并发：用 `CountDownLatch` / `CyclicBarrier` 让线程同时起跑；并发断言用数据库唯一约束与最终行数，不只看 HTTP 码。
- 每条用例判定：所有断言通过记 PASS；任一断言失败记 FAIL；环境无法启动、测试库连不上记 ERROR（不计入通过率，需复测）。
- 错误响应体统一断言符合 `Error`：`{request_no, code, message, retryable}`。

## 2. 用例总表

| 编号 | 类别（README §8） | 建议测试类名（B 可改） | 主要接口 / 机制 | 优先级 |
|---|---|---|---|---|
| J-01 | 注册及停用 | `AccountLifecycleTest` | `POST /v1/register`、`POST /v1/login`、`PATCH /v1/users/{id}`、`GET /v1/users` | P0 |
| J-02 | 会话失效 | `SessionInvalidationTest` | `POST /v1/logout`、`POST /v1/login`、`GET /v1/me`、`GET /v1/csrf` | P0 |
| J-03 | 跨账户下载 | `CrossAccountDownloadTest` | `GET /v1/files/{id}/original`、`GET /v1/runs/{r}/revisions/{v}`、`.../assets/{b}`、`.../export` | P0 |
| J-04 | 并发幂等 | `ConcurrentIdempotencyTest` | `POST /v1/tasks`、`POST /v1/tasks/{id}/runs`、`Idempotency-Key` | P0 |
| J-05 | 跨任务换件 | `CrossTaskFileSwapTest` | `POST /v1/tasks/{id}/runs`、`parse_job(task_id,file_id)` 复合外键 | P1 |
| J-06 | 租约过期写回 | `LeaseExpiryWritebackTest` | 后台领取逻辑、`claim_token`、`lease_until` | P1 |
| J-07 | 事务失败回滚 | `TransactionRollbackTest` | 候选包发布事务（版本/块/锚点/资产/疑点/步骤/终态） | P1 |
| J-08 | 跨版本引用 | `CrossVersionReferenceTest` | IR 校验、`GET .../revisions/{v}/assets/{b}`、`.../export` | P1 |
| J-09 | 并发恢复 | `ConcurrentRestoreTest` | `POST /v1/runs/{r}/restore`、`GET /v1/runs/{r}/revisions` | P1 |
| J-10 | 评测基线隔离 | `EvalBaselineIsolationTest` | `/v1/eval/plans`、`/v1/eval/plans/{id}/runs`、`/v1/eval/runs/{id}` | P1 |

优先级：P0 = 涉及账号安全与越权，必须在 H1/H2 前通过；P1 = 数据一致性与并发正确性，H3 前通过。

---

## J-01 注册及停用

**目标**：注册只能产生普通用户；停用立即生效并撤销会话；系统始终保留至少一个有效管理员。

**前置**：部署已初始化 1 个 ADMIN 账号（README §5：ADMIN 由部署初始化）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | `POST /v1/register` 传新 `username`、`password` | `201`，返回 `User{role:"USER"}`；库中 `password_hash` 不是明文、不等于原密码 |
| 2 | 用同一 `username` 再注册 | `409`；用户表仍只有一行 |
| 3 | 请求体额外夹带 `role:"ADMIN"` | 被拒绝（`400`/`422`）或忽略；无论如何不能创建出 ADMIN |
| 4 | `POST /v1/login` 正确口令 | `200`，返回 User；会话建立 |
| 5 | `POST /v1/login` 错口令 | `401`，不建立会话 |
| 6 | ADMIN 调 `PATCH /v1/users/{新用户id}`，`{"enabled": false}` | `200`，`Account.enabled=false`；`GET /v1/users` 中该账号状态为停用，响应不含 `password_hash` |
| 7 | 被停用用户用正确口令 `POST /v1/login` | `401`（或 403），不建立会话 |
| 8 | 普通 USER 调 `PATCH /v1/users/{id}` | `403`；未登录调则 `401` |
| 9 | 当前只有 1 个 enabled ADMIN 时，ADMIN 停用自己 | `409`；事务回滚，该管理员仍 enabled 且仍能登录 |
| 10 | 再初始化/启用第 2 个 ADMIN 后停用其中 1 个 | `200`，剩余 1 个 ADMIN 有效 |

---

## J-02 会话失效

**目标**：注销、重新登录、账号停用、CSRF 失效后，旧会话/旧令牌不能再访问受保护接口。

**前置**：一个已注册且启用的 USER。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 登录后保存 Cookie；`POST /v1/logout` | `204`；`Set-Cookie` 清除会话 |
| 2 | 用注销前的旧 Cookie 调 `GET /v1/me` | `401` |
| 3 | 重新登录拿到会话 S1；再次用同一账号登录拿到会话 S2 | 登录成功后更新会话 ID（防会话固定）；用 S1 的旧会话 ID 调 `GET /v1/me` → `401`；用 S2 → `200` |
| 4 | 登录成功后不刷新 CSRF token 直接用旧 token 发写请求 | `403`；重新 `GET /v1/csrf` 后同请求成功 |
| 5 | 写请求不带 `X-CSRF-TOKEN` | `403` |
| 6 | 伪造或过期（不存在）的 `JSESSIONID` 调 `GET /v1/me` | `401` |
| 7 | 被 ADMIN 停用该用户后，用其有效 Cookie 调 `GET /v1/me` | `401`（停用即撤销会话；与 J-01 步骤 6 互验） |

---

## J-03 跨账户下载

**目标**：用户（包括 ADMIN）不能通过任何下载/读取接口拿到他人文件与结果；越权响应不得泄露内容。

**前置**：用户 A、用户 B 均已注册；A 上传一个文件 F（`POST /v1/files` → `201`），并可有一条已发布结果（若 B 的解析流程尚未就绪，至少覆盖原件下载；结果类接口待 H2 补充执行）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | B 调 `GET /v1/files/{F.id}/original` | `403` 或 `404`；响应体不含文件字节；错误体符合 `Error` |
| 2 | B 调 `GET /v1/files` 列表 | 只返回 B 自己的文件，不含 F |
| 3 | ADMIN 调 `GET /v1/files/{F.id}/original` | 同样被拒绝（文档：管理角色无权直接取得他人的原件、正文、资产和 ZIP） |
| 4 | A 调 `GET /v1/files/{F.id}/original` | `200`，字节与上传一致（摘要比对） |
| 5 | 若存在 A 的已发布请求 r、版本 v：B 分别调 `GET /v1/runs/{r}`、`GET /v1/runs/{r}/revisions/{v}`、`.../assets/{b}`、`.../export?part=zip` | 全部 `403` 或 `404`，不返回 IR、资产或 ZIP 字节 |
| 6 | ADMIN 调 `GET /v1/runs/{r}/location` | `200` 但只含脱敏规则码与允许展示的位置，不含正文 |

> 说明：结果类接口（步骤 5、6）依赖 B 的受理与发布流程可用；H1 阶段 B 若尚未实现，可先实现步骤 1–4，其余标 NOT RUN 并在 H2 复测。

---

## J-04 并发幂等

**目标**：同一主体、同一操作、同一原件、同一目标任务及配置、同一 `Idempotency-Key` 重送只产生一个请求；键冲突与非法键被拒。

**前置**：用户 A 已上传文件 F（`file_id`）；`Idempotency-Key` 规则：长 1–64，仅字母、数字、下划线、连字符。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 8 个线程同时 `POST /v1/tasks`，同一 `Idempotency-Key: REQ-T-0001`、同一 `file_id`/`schema_ver:"1.0"`/`config:{"route":"AUTO"}` | 恰好 1 个 `202`，其余 `200`；所有响应 `request_no` 相同；`parse_job` 中该 `request_no` 只有 1 行；只为该任务创建 1 条首次运行 |
| 2 | 顺序重送同键同内容 | `200`，返回已有请求，不新建任务/运行 |
| 3 | 同键但换配置（如 `route` 改为 `"TEXT"`）或换 `file_id` | `409`；不新建，不改已有请求 |
| 4 | 非法键：空、65 位、含 `/` 或空格 | `400`；不落库 |
| 5 | 缺少 `Idempotency-Key` 请求头 | `400` |
| 6 | 人工重解析：`POST /v1/tasks/{id}/runs` 用新键 N1 | `202`，生成新的 `request_no`；任务下历史运行 +1 |
| 7 | 用同一新键 N1 重送 `POST /v1/tasks/{id}/runs` | `200`，返回已有请求，不新增 |
| 8 | 自动重试（租约/失败重试路径） | 沿用原 `request_no`，不生成新请求号（与 J-06 互验） |

---

## J-05 跨任务换件

**目标**：一个任务的历次运行只能针对该任务绑定的原件；任何「让任务 T 跑另一个文件 F2」的尝试都被拒绝。

**前置**：用户 A 上传两份文件 F1、F2；用 F1 创建任务 T（`POST /v1/tasks` → `request_no` 为 r1）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | `POST /v1/tasks/{T}/runs`，请求体按契约只含 `schema_ver`、`config`，额外夹带 `"file_id":"<F2.id>"` | `400` 或 `422`（schema `additionalProperties:false`）；不新建运行 |
| 2 | 服务层：以 `(task_id=T, file_id=F2)` 调用运行/受理方法 | 抛出业务异常或被拒绝；`parse_job` 无该组合记录；F2 不产生挂在 T 下的运行 |
| 3 | 数据库层：直接尝试插入 `parse_job(task_id=T, file_id=F2)` | 复合外键 `(task_id, file_id)` 约束拒绝（`source_file`/`parse_task` 唯一组合约束生效） |
| 4 | 正常 `POST /v1/tasks/{T}/runs` 新键 | 新运行 `file_id` 仍等于 F1，原件摘要与 F1 一致 |
| 5 | `GET /v1/tasks/{T}/runs` | 返回的所有运行 `file_id` 均为 F1，不存在 F2 |
| 6 | 上传 F2 后用 F2 自己建任务 T2 | 正常 `202`；T2 只关联 F2，两任务互不串数据 |

---

## J-06 租约过期写回

**目标**：租约过期后，旧 `claim_token` 的迟到写回不能发布结果、不能改终态；重新领取后由新令牌发布；不盲目重复解析。

**前置**：可配置的租约时长/可注入时钟（属性名 B 回填）；任务 T 已入队（`parse_job.status=QUEUED`），并有对应的 Python 候选包可查（GET `/internal/v1/runs/{r}`，Mock 或模拟接收端即可）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 后台执行器领取任务 | 短事务把 `status` 置 `RUNNING`，写入 `claim_token=T1` 与 `lease_until`；耗时调用在事务外（领取事务已提交） |
| 2 | 让 `lease_until` 过期，旧令牌 T1 带候选包请求发布 | 拒绝：不新增 `result_rev`/`content_block` 等任何版本数据，不改终态，或记失败但不发布 |
| 3 | 过期后由另一执行器重新领取 | 写入新 `claim_token=T2`、新 `lease_until`；领取前先向 Python 查回同号请求（`GET /internal/v1/runs/{r}`） |
| 4 | 旧令牌 T1 再次尝试发布 | 仍被拒绝；当前库中 `claim_token=T2` 未被覆盖 |
| 5 | 用 T2 正常发布 | 成功：新增一个 `result_rev`，`parse_job` 终态 `DONE`/`WARNED` |
| 6 | 检查 Python 受理记录 | 没有对同一 `request_no` 盲目再次 `POST /internal/v1/runs` 新建任务（按 `request_no` 去重/查回） |

---

## J-07 事务失败回滚

**目标**：发布事务要么一次提交全部结果，要么全部回滚；失败单独记错；无引用的暂存对象被清理；硬校验失败不得发布。

**前置**：任务 T 处于 `RUNNING`、已有合法 `claim_token`；候选包为合法样例（可用 `contracts/examples.json` 的 IR 去除 `rev_no` 构造）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 在发布事务中途注入故障（如某 Mapper 抛异常，或构造违反唯一约束的候选：重复 `block_no`） | 事务回滚：`result_rev`、`content_block`、`source_anchor`、`asset`、`quality_issue`、`process_step` 均无该请求新版本的数据；`GET /v1/runs/{r}/revisions` 不出现半成品版本 |
| 2 | 查看 `parse_job` | 终态 `FAILED`，带 `error_code`（失败单独记错，不在同一事务里丢） |
| 3 | 查看对象存储暂存区 | 本次暂存且无引用的附件/预览对象被清理，无残留孤儿对象 |
| 4 | 候选包硬校验失败：占位符 `[[asset:N]]` 无对应资产（断链）、孤儿资产、路径越界、`parts` 不连续 | 发布被拒（`422` 或内部校验失败），不新增版本；任务 `FAILED`；错误码可查 |
| 5 | 故障修复后重新受理/重新领取 | 可正常发布成功，先前回滚数据不残留 |

---

## J-08 跨版本引用

**目标**：版本、块、锚点、资产、疑点严格按 `(job_id, rev_no, block_no)` 隔离；不同版本之间不得互相引用。

**前置**：请求 r 已发布 rev 1；再产生 rev 2（人工重解析或恢复，视 B 流程可用性；若 rev 2 尚未可产出，先构造候选包验证校验层）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 构造候选：rev 2 的 block 使用 rev 1 才有的 `asset` 编号（或 `asset.rev_no=1` 被 rev 2 占位符引用） | 发布校验拒绝（`422` / 校验失败），不发布 rev 2 |
| 2 | 构造候选：quality 疑点 `block_no` / `part_no` 指向不存在于同版本的块或片段 | 拒绝发布 |
| 3 | 用 E 的 `evaluation/scripts/validate_ir.py` 校验篡改后的 IR | 退出码 1，报跨版/引用错误（与发布校验结论一致） |
| 4 | 正常发布 rev 2 后，核对两版数据 | 各表 `rev_no` 隔离：rev 1 与 rev 2 的块、锚点、资产、疑点集合互不混用；rev 1 内容与发布时一致 |
| 5 | `GET /v1/runs/{r}/revisions/2/assets/{b}`，其中 b 是 rev 1 才有的资产块号 | `404`（或 `422`），不得返回 rev 1 的资产 |
| 6 | `GET /v1/runs/{r}/revisions/1/export?part=ir` 与 `part=assets` | 只含 rev 1 的数据；ZIP 内 `manifest.json` 摘要自洽 |
| 7 | 改 rev 2 的块数据后回读 rev 1 | rev 1 不受影响（版本只追加） |

---

## J-09 并发恢复

**目标**：恢复以快照新增版本、不修改旧版本；并发恢复只有一个成功，另一个 `409`。

**前置**：请求 r 当前最大版本 `rev_no=1`，`restore` 请求体为 `{expected_rev, source_rev}` 或 `{expected_rev, step_no}`（OpenAPI `Restore` oneOf），要求存在可恢复的步骤/快照。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 两个线程同时 `POST /v1/runs/{r}/restore`，均带 `expected_rev:1, source_rev:1`（或同一 `step_no`） | 恰好 1 个 `201` 返回新 `Run`，新版本 `rev_no=2`；另一个 `409`，错误码 `REV_CONFLICT`，`message` 含「版本已更新，请重新核对」类提示，`retryable:false` |
| 2 | 查看 `result_rev` | 请求内 `rev_no` 递增、无重复；只多出 1 行；RESTORE 记录 `restored_from` 非空，`GET /v1/runs/{r}/revisions` 按版本降序可见 |
| 3 | 回读旧版本 `GET /v1/runs/{r}/revisions/1` | 内容与恢复前一致（旧版本不变） |
| 4 | 检查评测引用 | 若 rev 1 已被某次 `eval_case` 引用，引用仍指向版本 1，未被改写 |
| 5 | `expected_rev` 不是当前最大版本（如传 0 或 99；`0` 应 `400`/`422`，过期版本号应 `409`） | 按上述拒绝，不新增版本 |
| 6 | `source_rev`/`step_no` 不存在 | `404` 或 `422`，不新增版本 |
| 7 | 非本人或非授权用户调 `restore` | `403` 或 `404` |

---

## J-10 评测基线隔离

**目标**：方案只读不可改；基线必须来自同方案的已完成运行；一次评测的基线引用与结果不被后续运行改写。

**前置**：管理员账号；`/v1/eval/options` 返回可用的 dataset_ver、metric_ver、script_ver、policy_id（可先用 Mock 或已登记版本）。

**步骤与预期**

| # | 操作 | 预期 |
|---|---|---|
| 1 | `POST /v1/eval/plans` 传 `{dataset_ver, metric_ver, script_ver, policy_id}` | `201`，返回 `Plan{plan_id, environment}`；再 `GET /v1/eval/plans` 能查到 |
| 2 | 试图修改已建方案（无修改接口；重复以同 `plan_id` 提交或改条件） | 不改变原方案；修改条件必须另建新方案（新 `plan_id`，旧方案条目不变） |
| 3 | 方案 A 首跑：`POST /v1/eval/plans/{A}/runs`，`{parser_ver, baseline_id:null}` | `202`，生成 `EvalRun`；轮询到终态 `DONE` |
| 4 | 方案 A 第二跑把 `baseline_id` 指向第 3 步的 `run_id` | `202`，生成新 `EvalRun`，其 `baseline_id` == 第 3 步 `run_id`；`GET /v1/eval/runs/{id}` 的 Evaluation 含 `baseline_id` 与各指标 `delta` |
| 5 | 新建方案 B 并完成一跑；再在方案 A 的新运行里传 `baseline_id` = 方案 B 的 run | 拒绝（`409` 或 `422`）；不生成 EvalRun（基线限同方案） |
| 6 | 传 `baseline_id` 指向未完成（`QUEUED`/`RUNNING`/`FAILED`）的 A 方案 run | 拒绝（`409` 或 `422`） |
| 7 | 方案 A 再次复跑后，回读第 4 步的 Evaluation | 其 `metrics`、`cases`、`baseline_id`、固定 `parser_ver`/`request_no`/`rev_no` 均保持不变（历史结果不被改写） |
| 8 | 普通 USER 调 `/v1/eval/options`、`/v1/eval/plans`、`/v1/eval/plans/{id}/runs`、`/v1/eval/runs/{id}` | `403`；未登录 `401` |

---

## 3. 待 B 回填 / 待确认项

| 项 | 说明 | 状态 |
|---|---|---|
| 测试类与文件路径 | 10 类对应 `server/src/test/java/org/parsedock/acceptance/` 下的类名与路径 | 已定名并实现（E） |
| 测试库与执行入口 | 测试库连接方式、配置文件、执行命令（`.\server\mvnw.cmd -f server/pom.xml test "-Dtest=org.parsedock.acceptance.*Test"`） | B 已确认 `parsedock_test`、root 空密码仅用于本地验收；不要连接开发库 `parsedock`；执行入口为 Maven Wrapper |
| 租约时长/时钟配置项 | 供 J-06 缩短租约、J-09 稳定复现 | 已确认：`parsedock.worker.lease-duration-ms`、`poll-delay-ms`、`max-jobs-per-tick`、`max-bundle-bytes`、`template-ver`、`enabled` |
| 解析流程就绪度 | J-03 步骤 5–6、J-07、J-08 依赖受理/发布可用；H1 未就绪项标 NOT RUN，H2 复测 | B 的发布/结果/恢复/评测接口已进 `main`；本轮 JUnit 已以模拟 Agent + 夹具候选包验证主链路；D 的真实 `agent/skills/document.py` 尚未合入 `main` |
| 智能体单测归属 | README §3 写 D 维护 `agent/skills` 对应单元测试，§8 E 清单也列「智能体单测」 | 仍待向组长确认，本文不含 |

> 相关文档：指标与数据格式见 `evaluation/metrics.md`；样本清单见 `evaluation/cases/cases.json`；IR 校验脚本 `evaluation/scripts/validate_ir.py`；桌面验收矩阵见 `docs/frontend-uiux-spec.md`（UI-V01~UI-V08）。

---

## 4. E 侧 JUnit 实现与执行结果（2026-12-23）

> 执行结论：在 JDK 21 + MySQL 8.4.10 独立测试库 `parsedock_test` 下运行 `org.parsedock.acceptance.*Test`，**最新 main（`8ba8f3f`，2026-12-24 15:40）45 项全部通过（0 失败、0 错误、0 跳过）**（首轮 26 项 → 30 项 → 44 项；D-J08-01 契约经 PR #13 修正并合并后以原始导出 IR 复跑 44 项通过；PR #14/#15 与 A 的集成提交后，A 在 `AccountLifecycleTest` 新增 1 个修改密码用例，最新 main 共 45 项，复跑 45/45 通过）。  
> 说明：本轮 `AgentClient` 使用 `@MockitoBean` 模拟，候选包由 `CandidateBundleFixture` 构造；J-08 步骤 3 额外调用 Python `validate_ir.py`；D 的 `agent/skills/document.py` 已随 PR #15 合入 `main`，但 JUnit 仍不代表真实 D Agent 端到端已验收。正式记录与证据见 `evaluation/report/junit-acceptance-run-2026-12-24.md`、`evaluation/report/evidence/junit/2026-12-24/`，历史记录见 `evaluation/report/junit-acceptance-run-2026-12-23.md`，运行说明见 `server/src/test/README.md`。

| 用例 | 测试类（`org.parsedock.acceptance`） | 方法数 | 结果 | 覆盖摘要 / 未覆盖说明 |
|---|---|---:|---|---|
| J-01 注册及停用 | `AccountLifecycleTest` | 6 | 6/6 PASS | 注册/重复拒绝/夹带 role 不提权/错密码与管理员停用/非管理员越权/LAST_ADMIN 不可停用/增加第二管理员后可停用其一；脚本更新后含修改密码用例（错误当前密码 `INVALID_PASSWORD`、新旧相同 `PASSWORD_UNCHANGED`、204、旧密码失效/新密码可登录） |
| J-02 会话失效 | `SessionInvalidationTest` | 5 | 5/5 PASS | logout 失效、重登轮换 sessionId、CSRF 刷新、伪造 session 拒绝、停用撤销会话 |
| J-03 跨账户下载 | `CrossAccountDownloadTest` | 3 | 3/3 PASS | 原件/文件列表/历史归属/结果详情、`revisions`、指定版本、资产、`export`、`location` 跨账户 404 且不泄露；ADMIN 仅可 `location` 且不含正文；owner 正常读取 |
| J-04 并发幂等 | `ConcurrentIdempotencyTest` | 4 | 4/4 PASS | 8 线程同键并发仅 1 个 202+7 个 200；顺序重放与冲突；非法/缺失键 400；人工重解析新请求号可重放；**步骤 8**：Agent 可重试异常后保留原请求号，租约到期自动重试沿用原 `request_no` 续跑、生成新 `claim_token`，不新建请求号/任务且不再次 `startRun` |
| J-05 跨任务换件 | `CrossTaskFileSwapTest` | 3 | 3/3 PASS | 额外 `file_id` 拒绝（B PR #12 修复后通过）、复合外键拒绝跨任务换件、T1/T2 运行隔离 |
| J-06 租约过期写回 | `LeaseExpiryWritebackTest` | 3 | 3/3 PASS | 领取写 token/lease 与过期重领、READY 候选包不重复 `startRun`、旧 token 迟到不能发布、新 token 正常发布 `DONE` 并写结果表；重试查回不重复 `startRun` |
| J-07 事务失败回滚 | `TransactionRollbackTest` | 6 | 6/6 PASS | 步骤 1~3：MySQL 临时 trigger 强制 `content_block` 失败回滚。步骤 4：4 个硬校验失败候选（`[[asset:3]]` 断链、孤儿资产、资产路径 `assets/../img1.png`、锚点 `part_no` 1→3 不连续）均 `FAILED`/`CANDIDATE_INVALID`，`GET /v1/runs/{r}` 错误码可查，结果五表/发布输出步骤 0、`published/<requestNo>` 无残留。步骤 5：清除 trigger 后在同一任务重新受理（reparse）并发布成功 rev1，原失败任务仍 0 行无残留 |
| J-08 跨版本引用 | `CrossVersionReferenceTest` | 6 | 6/6 PASS | 步骤 4/7：restore 生成 rev2（`restored_from=1`）、修改 rev2 不影响 rev1、版本列表顺序、两版本资产/定位、不存在版本 404、跨账户 404。步骤 1：重解析候选引用 rev1 才有的 `[[asset:3]]` 但自己无该资产（以及资产夹带 `rev_no=1`）均被拒 `CANDIDATE_INVALID`，不产生版本。步骤 2：quality 疑点指向不存在块号/越界 `part_no` 被拒。步骤 3：`validate_ir.py` 对合规 IR 退出 0、删资产后退出 1 且报“缺少对应资产”，与后端拒绝一致（原始导出 IR 含 `page_count`，直接校验，不再移除字段）。步骤 5：删除 rev2 的资产行后 `GET /revisions/2/assets/3` 返回 404 `ASSET_NOT_FOUND`，不回退读 rev1。步骤 6：`part=ir` 只含 rev1 正文/资产；`part=assets` 只含 rev1 的 `assets/img1.png`（不含 rev2 的 `rev2_only.png`）；`part=zip` 的 `manifest.json` 摘要逐项与 ZIP 内文件 SHA-256 自洽 |
| J-09 并发恢复 | `ConcurrentRestoreTest` | 5 | 5/5 PASS | 步骤 1~3：双会话并发 restore 恰好 1 个 201 + 1 个 409 `REV_CONFLICT`；仅 1 条 `RESTORE` 审计步骤，块数一致。步骤 4：插入 `eval_case(run_id, case_code, job_id, rev_no=1)` 后恢复出 rev2，引用仍为 `(job_id, rev_no=1)`。步骤 5：`expected_rev=0` 返回 400/422，`expected_rev=99` 返回 409 `REV_CONFLICT`，不新增版本。步骤 6：不存在的 `source_rev=99` 返回 404 `REVISION_NOT_FOUND`、`step_no=99` 返回 404 `STEP_NOT_FOUND`，不新增版本。步骤 7：其他 USER、ADMIN（非 owner）恢复均被拒 403/404，未登录 401/403，不新增版本 |
| J-10 评测基线隔离 | `EvalBaselineIsolationTest` | 4 | 4/4 PASS | ADMIN `/v1/eval/options`、创建方案（真实 `evaluation/` 资料）、方案列表可查；无基线 delta=null、基线 delta（RATIO `-15.0000` 百分点 / SECOND `2.500` 秒）；跨方案/未完成/不存在基线 409；非法 parser 422；缺字段/未知字段 400；方案只读（PATCH 404/405 且原方案不变、夹带 `plan_id` 400 拒绝、新建另得 `plan_id`）；后续复跑后历史 Evaluation 完整不变（含固定 `eval_case` 的 `request_no`/`rev_no`）；普通 USER 全端点 403、未登录全端点 401 |
| **合计** | 10 个测试类 | **45** | **45/45 PASS** | 全部用例启用，无 `@Disabled` 跳过 |

### 缺陷与测试夹具修正

- **D-J05-01**：重解析请求体夹带 `file_id` 曾返回 202 未拒绝；B 在 PR #12（`origin/main` `2a8c494`）为 `ReparseRequest` 增加 `@JsonAnySetter` + `@AssertTrue` 拒绝未知字段，本轮 J-05 复测通过。
- **D-J08-01（已关闭）**：B 的 V6 给结果响应/导出 IR 增加 `page_count` 字段，原 `contracts/ir.schema.json` 的 `IR` 定义是 `additionalProperties:false` 且未列 `page_count`，导致原始导出交给 `evaluation/scripts/validate_ir.py` 会因 `Additional properties are not allowed ('page_count' was unexpected)` 退出 1。A 确认后由 E 在 PR #13（已并入 `main` `72e7d96`）为 `contracts/ir.schema.json`、`contracts/openapi.json`、`contracts/examples.json`、`contracts/index.html` 的 `IR` / `Candidate` 补充可选 `page_count`（正整数或 `null`）；J-08 步骤 3 已改为直接校验原始导出 IR（不再移除 `page_count`），2026-12-23 23:27 复跑 44/44 通过。
- **2026-12-24 最新 main 补充**：A 在 `AccountLifecycleTest` 新增 `userCanChangePasswordAndReloginWithNewPassword`（修改密码接口 `POST /v1/me/password` 的错误码与旧密码失效验证），全量 45/45 通过。
- **T-JUNIT-01**：首轮自建 `CandidateBundleFixture` 的 NODE 锚点曾多带 `page_no`/`bbox` 等 null 字段，被严格结构校验判为 `CANDIDATE_INVALID`；修正夹具后 26/26 通过（非产品缺陷）；随后补齐 J-04 步骤 8 与 J-10 边界共 4 项、补齐 J-07/J-08/J-09 边界共 14 项，全量复跑 44/44 通过；2026-12-24 最新 main 复跑 45/45 通过。
- **T-JUNIT-02**：新增 J-07 硬校验测试最初误断言 `process_step` 为 0（实际上 Agent 阶段已落库 `txt_parse` 步骤），已改为断言“无发布输出步骤（`output_rev`/`snapshot_key` 均空）”；`CandidateBundleFixture` 的锚点列表不可变导致 `discontinuousAnchorParts` 报 `UnsupportedOperationException`，已改为先复制再追加。均为测试代码问题，非产品缺陷。

### 执行前提与命令

- `application-test.yml` 默认连接 `jdbc:mysql://127.0.0.1:3306/parsedock_test`（root 空密码），可通过 `TEST_MYSQL_URL`、`TEST_MYSQL_USER`、`TEST_MYSQL_PASSWORD`、`TEST_OBJECT_ROOT` 覆盖；定时任务 `worker`/`publish`/`evaluation` 与 `bootstrap` 均关闭；对象存储使用独立测试目录。
- 在 `server` 目录执行：`.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"`（需先将 `JAVA_HOME` 指向 JDK 21；J-08 步骤 3 需 Python 3.14 + `jsonschema`，本机为 `D:\Python\python.exe` + jsonschema 4.26.0）。
- 每用例使用唯一前缀并自动清理；本轮执行后 `parsedock_test` 核心表（`app_user`、`parse_job`、`result_rev`、`eval_plan`、`eval_run`、`eval_metric`、`eval_case`、`process_step`）计数均为 0。