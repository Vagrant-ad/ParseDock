# E 侧 JUnit 验收测试草稿（半成品）

> 状态：**半成品草稿，尚未编译、尚未连接测试库、尚未运行**。  
> 归属：E · 宿家铭（测试与质量评估）；被测代码：B · 都领宾（`server/`）。  
> 本目录改动只存在于本地工作区，未 commit / 未 push，也不代表已通过。

## 1. 目录结构

```
server/src/test/
├── README.md
├── resources/
│   └── application-test.yml
└── java/org/parsedock/acceptance/
    ├── support/ApiTestSupport.java
    ├── AccountLifecycleTest.java          # J-01（已写断言）
    ├── SessionInvalidationTest.java       # J-02（已写断言）
    ├── CrossAccountDownloadTest.java      # J-03（原件/列表/归属已写；结果类 @Disabled）
    ├── ConcurrentIdempotencyTest.java     # J-04（并发/幂等/非法键/人工重解析已写；步骤 8 待补）
    ├── CrossTaskFileSwapTest.java         # J-05（换件/复合外键/任务隔离已写）
    ├── LeaseExpiryWritebackTest.java      # J-06（领取/过期重领/READY 候选包已写；旧令牌发布 @Disabled）
    ├── TransactionRollbackTest.java       # J-07（@Disabled 占位）
    ├── CrossVersionReferenceTest.java     # J-08（@Disabled 占位）
    └── ConcurrentRestoreTest.java         # J-09（@Disabled 占位）
```

未写：`EvalBaselineIsolationTest`（J-10）——当前 `server` 没有 `EvaluationController` / `/v1/eval/*` 实现。

## 2. 测试库要求（待 B 确认）

- MySQL 8.0.16+，空库即可；Flyway 自动执行 `V1`~`V4`。
- 建议独立测试库 `parsedock_test`，**不要指向开发/集成库**。
- 通过环境变量覆盖（`application-test.yml` 已写好默认值）：

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `TEST_MYSQL_URL` | `jdbc:mysql://127.0.0.1:3306/parsedock_test?...` | 测试库 JDBC URL |
| `TEST_MYSQL_USER` | `root` | 测试库账号 |
| `TEST_MYSQL_PASSWORD` | 空 | 测试库口令 |
| `TEST_OBJECT_ROOT` | `${java.io.tmpdir}/parsedock-test-objects` | 测试对象存储目录 |

- 本机目前只有 JDK 1.8、未检测到 MySQL；`server/pom.xml` 要求 Java 21 / Spring Boot 3.5.7。因此这些类**无法在当前本机直接编译运行**，需要：
  1. 安装 JDK 21（或使用 IDEA/Maven Toolchains 指向 JDK 21）；
  2. 准备测试用 MySQL 库，或等 B 提供测试库连接/执行命令；
  3. 运行 `.\server\mvnw.cmd -f server/pom.xml test -Dtest="org.parsedock.acceptance.*Test"`（命令是否可用待 B 确认；Windows PowerShell 5.1 不要用 `&&` 串行）。

## 3. 设计要点（供 B 核对）

- 使用 `@SpringBootTest(webEnvironment = RANDOM_PORT)` + 真实 Tomcat HTTP + MySQL 集成测试；不 mock 数据库约束。
- `AgentClient` 使用 `@MockitoBean` 替换：`isReachable()=true`、`probe(...)` 返回 `ProbeResult("TXT","AUTO")`，避免 JUnit 依赖 A/D 的 Python 服务。
- CSRF：先 `GET /v1/csrf` 拿 `JSESSIONID` 与 token；登录后重新 `GET /v1/csrf` 刷新 token；写请求带 `X-CSRF-TOKEN`。
- `parsedock.bootstrap.enabled=false`；管理员由测试用 SQL 直接插入（BCrypt 哈希），每个用例用唯一前缀并清理自己造的数据。
- `parsedock.worker.enabled=false`；J-06 手动调用 `WorkerService.tick()`，租约过期通过 SQL 改 `lease_until` 模拟（B 未注入 Clock）。
- J-06 租约参数：`parsedock.worker.lease-duration-ms=2000`、`poll-delay-ms=1000`、`max-jobs-per-tick=1`、`max-bundle-bytes=10485760`、`template-ver=1`。

## 4. 已知风险 / 待与 B 确认

1. **J-05 步骤 1 可能失败**：`ReparseRequest` 没有拒绝未知字段的配置，Spring Boot 默认 Jackson 会忽略额外的 `"file_id"` 并返回 `202`，而不是 `400/422`；这属于契约（`additionalProperties:false`）与当前实现不一致，需要 B 收紧反序列化配置或在评审中确认。
2. **J-06 发布层未实现**：B 的 `WorkerService` 目前只把候选包落库并置 `worker_state=READY`，不写 `result_rev`/`content_block`、也不写终态 `DONE/WARNED`；旧 `claim_token` 迟到发布拒绝逻辑还没有入口，因此相关断言先 `@Disabled` 占位。
3. **J-03 步骤 5–6、J-07、J-08、J-09 依赖 B 的发布/版本/恢复接口**（`/v1/runs/{r}/revisions`、`assets`、`export`、`location`、`restore`），当前只写了 `@Disabled` 占位。
4. **J-10** 依赖 `/v1/eval/*`，当前未创建测试类。
5. `@MockitoBean` 使用 Spring Framework 6.2 的 `org.springframework.test.context.bean.override.mockito.MockitoBean`；若 B 调整 Spring Boot 版本导致不兼容，可换回 `@MockBean`。
6. `ApiTestSupport` 中的 `TEST_OBJECT_ROOT` 默认值使用嵌套占位符，首次在真实环境运行前需确认 Spring 配置解析正常。