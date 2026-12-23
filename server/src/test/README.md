# E 侧 JUnit 验收测试说明（服务端）

> 归属：E · 宿家铭（测试与质量评估）；被测代码：B · 都领宾（`server/`）。  
> 状态：**2026-12-23 首轮执行通过**：`Tests run: 30, Failures: 0, Errors: 0, Skipped: 0`（首轮 26 项通过后补齐 J-04 步骤 8 与 J-10 边界 4 项，复跑 30/30；JDK 21 + MySQL 8.4.10，`AgentClient` 模拟）。  
> 正式记录与证据：`evaluation/report/junit-acceptance-run-2026-12-23.md`、`evaluation/report/evidence/junit/2026-12-23/`。

## 1. 目录结构

```
server/src/test/
├── README.md
├── resources/
│   └── application-test.yml
└── java/org/parsedock/acceptance/
    ├── support/
    │   ├── ApiTestSupport.java          # 公共夹具：HTTP/CSRF/建用户/建任务/真实发布 helper/自动清理
    │   └── CandidateBundleFixture.java  # 构造合法 TXT 候选包 ZIP（可选图片与 WARN 质量问题）
    ├── AccountLifecycleTest.java        # J-01（5 个方法）
    ├── SessionInvalidationTest.java     # J-02（5 个方法）
    ├── CrossAccountDownloadTest.java    # J-03（3 个方法）
    ├── ConcurrentIdempotencyTest.java   # J-04（4 个方法，含步骤 8 自动重试沿用原请求号）
    ├── CrossTaskFileSwapTest.java       # J-05（3 个方法）
    ├── LeaseExpiryWritebackTest.java    # J-06（3 个方法）
    ├── TransactionRollbackTest.java     # J-07（1 个方法，步骤 4/5 未逐项覆盖）
    ├── CrossVersionReferenceTest.java   # J-08（1 个方法，步骤 1~3/5/6 未逐项覆盖）
    ├── ConcurrentRestoreTest.java       # J-09（1 个方法，步骤 4~7 未逐项覆盖）
    └── EvalBaselineIsolationTest.java   # J-10（4 个方法，含方案只读/历史结果不变/全端点 403/401）
```

当前无 `@Disabled` 跳过用例。

## 2. 环境与测试库

- JDK 21（`server/pom.xml` 要求 Spring Boot 3.5.7 / Java 21）；本机将 `JAVA_HOME` 指向 `D:\java\jdk-21.0.13.1+2`。
- MySQL 8.0.16+；建议独立测试库 `parsedock_test`，**不要连接开发库 `parsedock`**。Flyway 自动执行 `V1`~`V6`。
- 默认连接 `jdbc:mysql://127.0.0.1:3306/parsedock_test`，用户 `root`，密码空；可通过环境变量覆盖：

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `TEST_MYSQL_URL` | `jdbc:mysql://127.0.0.1:3306/parsedock_test?...` | 测试库 JDBC URL |
| `TEST_MYSQL_USER` | `root` | 测试库账号 |
| `TEST_MYSQL_PASSWORD` | 空 | 测试库口令 |
| `TEST_OBJECT_ROOT` | `${java.io.tmpdir}/parsedock-test-objects` | 独立测试对象存储目录 |

- 本机 MySQL 8.4.10（ZIP 安装）启停脚本：`D:\mysql\start-mysql.cmd`、`D:\mysql\stop-mysql.cmd`（重启电脑后需手动启动）。

## 3. 执行命令

PowerShell（窗口需为 PowerShell 7 或 Windows PowerShell 5.1，不要使用 `&&`），在 `server` 目录下：

```powershell
cd D:\Downloads\ParseDock\server
$env:JAVA_HOME = 'D:\java\jdk-21.0.13.1+2'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"
```

从仓库根目录执行：

```powershell
.\server\mvnw.cmd -f server\pom.xml test "-Dtest=org.parsedock.acceptance.*Test"
```

只编译不运行：`.\mvnw.cmd -DskipTests test-compile`。  
运行日志可重定向到 `target\junit-run.log`，各测试类汇总在 `target\surefire-reports\`。

## 4. 配置与设计要点

- `application-test.yml`：`parsedock.worker.enabled=false`、`parsedock.publish.enabled=false`、`parsedock.evaluation.enabled=false`、`parsedock.bootstrap.enabled=false`；租约 `lease-duration-ms=2000`、`poll-delay-ms=1000`、`max-jobs-per-tick=1`、`max-bundle-bytes=10485760`、`template-ver=1`；`parsedock.evaluation.root` 默认 `evaluation`（从 `server` 工作目录自动定位仓库根 `evaluation/`）。
- 使用 `@SpringBootTest(webEnvironment = RANDOM_PORT)` + 真实 Tomcat HTTP + MySQL 集成测试，不 mock 数据库约束。
- `AgentClient` 使用 `@MockitoBean` 替换：`isReachable()=true`，`probe(...)` 返回 `ProbeResult("TXT","AUTO")`，避免 JUnit 依赖 A/D 的 Python 服务。
- CSRF：先 `GET /v1/csrf` 拿 `JSESSIONID` 与 token；登录/注册后重新 `GET /v1/csrf` 刷新 token；写请求带 `X-CSRF-TOKEN`。
- 测试用管理员由 `ApiTestSupport` 通过 SQL 插入 BCrypt 哈希账号；`/v1/eval/**` 仅 ADMIN 可访问。
- `ApiTestSupport` 的发布 helper（`stageReadyJob` / `publishTxtRun` / `publishWarnedImageRun` / `publishStagedJob`）通过 mock `AgentClient.findWorker` 返回 READY 与测试夹具候选包，再手动调用 `WorkerService.tick()`、`CandidatePublishService.tick()` 驱动真实发布；`TransactionRollbackTest` 用 MySQL 临时 trigger 注入 `content_block` 插入失败，验证发布事务全表回滚。
- 每个用例使用唯一前缀账号/任务/文件，`@AfterEach` 清理自建数据（含评测方案/运行/指标/样例/资产对象/结果版本等）。

## 5. 覆盖边界（如实说明）

- 本轮通过 **30 项**，覆盖 J-01~J-10 的主链路与关键异常路径（J-04 步骤 8 与 J-10 全步骤边界已补齐），但仍以下内容**未逐项覆盖或未验证**，详细记录见 `evaluation/report/junit-acceptance-run-2026-12-23.md` 第 4 节：
  1. J-07 步骤 4、5：硬校验失败候选（断链/孤儿资产/路径越界等）拒绝发布，以及故障修复后重新受理/领取成功；当前只覆盖发布事务中途失败回滚；
  2. J-08 步骤 1~3、5、6：跨版本非法候选/非法疑点拒绝、`evaluate/scripts/validate_ir.py` 校验一致性、访问其他版本才有的资产 404、按版本导出 IR/assets ZIP；
  3. J-09 步骤 4~7：评测引用保持指向 rev1、`expected_rev` 非当前版本拒绝、`source_rev`/`step_no` 不存在拒绝、非本人/未授权 restore 拒绝；
  4. J-10 真实评测 worker/`evaluate.py` 执行未跑（测试配置关闭 `parsedock.evaluation.enabled`，通过 SQL 将 `eval_run` 置 DONE 并写入 `eval_metric`/`eval_case`）；
  5. 真实 D 侧 Python Agent 端到端未覆盖（`AgentClient` 模拟，候选包由 `CandidateBundleFixture` 构造；D 的 `agent/skills/document.py` 尚未合入 `main`）。