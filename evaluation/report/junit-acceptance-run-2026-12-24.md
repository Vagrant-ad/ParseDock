# ParseDock 服务端 JUnit 验收执行记录（最新 main 基线，45 项）

> 归属：E · 宿家铭（测试与质量评估）；被测对象：B · 都领宾（`server/` 后端）。  
> 本记录只陈述 2026-12-24 在最新 `main` 上的实际执行结果；**未执行或未覆盖的项单独列出，不算通过**。  
> 历史记录：2026-12-23 四轮复跑（26 → 30 → 44 项）及 D-J08-01 发现/关闭过程见 `evaluation/report/junit-acceptance-run-2026-12-23.md`。

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | JUnit-H1 最新 main 回归复跑（含 A 新增的修改密码验收用例） |
| 执行日期 | 2026-12-24 15:40（UTC+8） |
| 执行人 | E · 宿家铭 |
| 分支 / 代码基线 | `main`；`8ba8f3f`（已包含 PR #3、#13、#14、#15 及 A 的集成/认证/前端提交） |
| 被测模块 | B 的 `server/`（Spring Boot 3.5.7，Flyway V1~V6） |
| 测试代码 | `server/src/test/java/org/parsedock/acceptance/`（10 个测试类 + `support/`，其中 `AccountLifecycleTest` 由 A 在最新 main 增加 1 个修改密码用例，共 6 个） |
| 测试配置 | `server/src/test/resources/application-test.yml` |
| 执行环境 | Windows 11 家庭版中文版（10.0.26300）；Microsoft OpenJDK 21.0.13.1+2；MySQL Community Server 8.4.10（`127.0.0.1:3306`，独立测试库 `parsedock_test`，root 空密码）；J-08 步骤 3 额外用 Python 3.14.5 + jsonschema 4.26.0（`D:\Python\python.exe`） |
| 执行命令 | `cd D:\Downloads\ParseDock\server` → 设置 `JAVA_HOME` 为 JDK 21 → `.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"` |
| 汇总结果 | **Tests run: 45, Failures: 0, Errors: 0, Skipped: 0；BUILD SUCCESS；总耗时 25.202 s** |
| 证据目录 | `evaluation/report/evidence/junit/2026-12-24/`（`env.txt`、`junit-run.txt`、`surefire-txt/`） |

## 1. 本轮变化与隔离措施

- 相对 2026-12-23 的 44 项基线，最新 `main` 合入了 PR #14（关闭 D-J08-01 的测试/记录）、PR #15（D 的 `feature/doc-ocr-yxd`）以及 A 的集成提交（真实解析全链路、候选 IR 补 `page_count`、工作台、修改密码接口等）。
- 最新 `main` 在 `AccountLifecycleTest` 新增 `userCanChangePasswordAndReloginWithNewPassword`：校验错误当前密码返回 400 `INVALID_PASSWORD`、新旧密码相同返回 400 `PASSWORD_UNCHANGED`、修改成功返回 204、旧密码不能再登录且新密码可登录；测试总数由 44 变为 **45**。
- 使用独立测试库 `parsedock_test`，不连接开发库 `parsedock`；对象存储使用独立 `TEST_OBJECT_ROOT` 临时目录；`worker`/`publish`/`evaluation`/`bootstrap` 均关闭。
- `AgentClient` 使用 `@MockitoBean` 模拟；候选包由 `CandidateBundleFixture` 构造。J-08 步骤 3 通过子进程调用 `evaluation/scripts/validate_ir.py`，直接校验原始导出 IR（含 `page_count`，不再移除字段）。
- 本次运行后核对 `parsedock_test`：`app_user=0`、`parse_job=0`、`result_rev=0`、`eval_plan=0`、`eval_run=0`、`eval_metric=0`、`eval_case=0`、`process_step=0`，无残留。

## 2. 分类执行结果

| 用例 | 测试类（`org.parsedock.acceptance`） | 方法数 | 通过 | 失败/错误/跳过 | 说明 |
|---|---|---:|---:|---:|---|
| J-01 注册及停用 | `AccountLifecycleTest` | 6 | 6 | 0/0/0 | 注册/重复拒绝/夹带 role 不提权/错密码登录与管理员停用/非管理员越权/LAST_ADMIN 不可停用；**新增修改密码用例 1 项**（错误码、204、旧密码失效） |
| J-02 会话失效 | `SessionInvalidationTest` | 5 | 5 | 0/0/0 | 登出、重登轮换 sessionId、CSRF 刷新、伪造 session、停用撤销会话 |
| J-03 跨账户下载 | `CrossAccountDownloadTest` | 3 | 3 | 0/0/0 | 跨账户原件/结果/资产/导出/定位均隔离，ADMIN 仅可读脱敏定位 |
| J-04 并发幂等 | `ConcurrentIdempotencyTest` | 4 | 4 | 0/0/0 | 并发同键仅 1 个 202 + 7 个 200；冲突 409；非法键 400；人工重解析新请求号；步骤 8 租约到期自动重试沿用原请求号 |
| J-05 跨任务换件 | `CrossTaskFileSwapTest` | 3 | 3 | 0/0/0 | 重解析夹带 `file_id` 拒绝、复合外键拒绝串件、任务运行隔离 |
| J-06 租约过期写回 | `LeaseExpiryWritebackTest` | 3 | 3 | 0/0/0 | 领取/过期重领、READY 不重复 `startRun`、旧 token 迟到不能发布、新 token 正常发布 |
| J-07 事务失败回滚 | `TransactionRollbackTest` | 6 | 6 | 0/0/0 | trigger 注入失败五表回滚；4 类硬校验失败；修复后同任务重解析成功且无残留 |
| J-08 跨版本引用 | `CrossVersionReferenceTest` | 6 | 6 | 0/0/0 | 版本隔离、非法候选/疑点拒绝、`validate_ir.py` 原始导出合规/篡改、资产 404、导出范围与 ZIP 摘要自洽 |
| J-09 并发恢复 | `ConcurrentRestoreTest` | 5 | 5 | 0/0/0 | 并发恢复仅 1 个 201 + 1 个 409；评测固定引用；非法参数/不存在资源/越权均拒绝且不新增版本 |
| J-10 评测基线隔离 | `EvalBaselineIsolationTest` | 4 | 4 | 0/0/0 | 方案创建/只读/历史结果不变、基线 delta、权限全端点 403/401 |
| **合计** | 10 个测试类 | **45** | **45** | **0/0/0** | 全部启用，无 `@Disabled` 跳过 |

## 3. 缺陷与历史发现状态

| 编号 | 状态 | 说明 |
|---|---|---|
| D-J05-01 | 已修复 | 重解析夹带 `file_id` 未拒绝；B 在 PR #12 修复，本轮 `CrossTaskFileSwapTest` 通过 |
| D-J08-01 | 已关闭 | PR #13 为 `contracts` 的 `IR` / `Candidate` 补充可选 `page_count`（正整数或 `null`）；J-08 直接校验原始导出 IR，本轮通过 |
| T-JUNIT-01 / T-JUNIT-02 | 已修正 | 测试夹具 NODE 锚点多余 null 字段、J-07 断言与不可变列表问题已在第三轮修正；历史细节见 2026-12-23 报告 |

## 4. 未覆盖 / 不能宣称通过的部分

| 项 | 状态 | 说明 |
|---|---|---|
| J-10 真实评测执行 | **未跑真实 evaluate.py/评测 worker** | 测试配置关闭 `parsedock.evaluation.enabled`，通过 SQL 置 DONE 并写指标/样例，只验证查询、delta 与隔离；真实评测需另跑 `evaluation/scripts/evaluate.py` |
| 真实 D 侧 Python Agent 端到端 | **未在 JUnit 中覆盖** | D 的 `agent/skills/document.py` 已随 PR #15 合入，但 JUnit 仍用 `AgentClient` 模拟 + 夹具候选包；真实全链路需启动 Python/Java/Web 另测 |
| 真实 `evaluation/scripts/evaluate.py` 指标输出 / 完整回归报告 | **未生成** | `evaluation/results/` 下当前只有模板，尚无 19 个 case 的真实结果；依赖真实端到端运行结果 |
| 前端 UI 复验 | **未更新** | 现有 `ui-h1-acceptance.md` 基于旧提交，需要按最新前端另做 UI-H3 验收 |
| 智能体单测归属 | **待 A 确认** | README §3 写 D 维护智能体单测，§8 E 清单也列出；当前未由 E 执行记录 |

## 5. 结论与复现

- 最新 `main`（`8ba8f3f`）在真实 Spring Boot + MySQL 8.4 测试环境下执行 `org.parsedock.acceptance.*Test` 共 **45 项，全部通过：0 失败/0 错误/0 跳过**。
- 结论适用范围：服务端 JUnit 验收 **45/45 通过**；不能据此宣称“真实 D Agent 端到端已验收”“真实评测指标已产出”或“前端 UI 已验收”。
- 复现命令（PowerShell）：

```powershell
cd D:\Downloads\ParseDock\server
$env:JAVA_HOME = 'D:\java\jdk-21.0.13.1+2'
$env:Path = "C:\Windows\System32;C:\Windows;C:\Windows\System32\WindowsPowerShell\v1.0;$env:JAVA_HOME\bin;$env:Path"
$env:PARSEDOCK_PYTHON = 'D:\Python\python.exe'
.\mvnw.cmd test "-Dtest=org.parsedock.acceptance.*Test"
```

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 执行与记录 | 宿家铭 | 最新 main 45/45 通过（0 失败/0 错误/0 跳过）；未验证项已如实列明 | 2026-12-24 |
| B 确认（被测方） | 都领宾 | 待确认 | — |
| A 审核（签收） | 崔哲超 | 待复核 | — |