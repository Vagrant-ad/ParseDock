# ParseDock · 多源异构解析智能体

## 1. 技术栈与实施路线

|板块|技术选型|职责|
|---|---|---|
|桌面 Web|React 19、TypeScript、Vite 7、Tailwind CSS 4、Motion、按需引入 shadcn/ui|文件提交、解析任务、原文对照、资产与质量复核、运行治理和评测|
|业务服务|Java 21、Maven Wrapper 3.9.9、Spring Boot 3.5.7、Spring Security Session、MyBatis-Plus 3.5.14|唯一对外业务入口，负责认证、授权、异步受理、发布、版本、导出和专项交接|
|存储|MySQL 8.0.16+、InnoDB、utf8mb4、域内文件目录|数据库保存业务关系、队列与索引，原件、附件、预览和快照按不可变对象键存储|
|智能体|独立 CPython 3.13.2、FastAPI、LangGraph、LangChain|固定工作流、异常策略选择、一次自动重试、调用审计|
|解析|Docling 2.159.1、Heron、RapidOCR 3.10.1、ONNX Runtime 1.32.0、原生格式适配器|数字页直抽、图像区域识别、结构重建、定位、资产分离、质量检查|
|测试与集成|JUnit、pytest、Python 独立评测、OpenAPI 3.1、JSON Schema 2020-12|契约、事务、权限、离线回归、跨端验收与可复现实测|

**当前已进入全链路联调与回归验收阶段。** 桌面 Web 工作台（含原文对照、资产/质量复核与管理评测页）、Java 业务服务（41 个对外 API + Flyway V1–V6 迁移）、Python 智能体（5 个内网 API、LangGraph 编排与 `DocumentParsingSkills` 多格式解析引擎）及评测样本/脚本均已实现并完成首轮真实端到端闭环验证。交付窗口为 2026-12-22 至 12-25，按交接成果推进，最迟 25 日交付。

[桌面原型 3.1](docs/prototypes/prototype.html) · [接口手册](contracts/index.html) · [OpenAPI](contracts/openapi.json) · [IR Schema](contracts/ir.schema.json) · [联调样例](contracts/examples.json) · [数据库原设计](docs/references/database-reference.pdf) · [实测结果](evaluation/probes/docling/results.json)

### 数据流与边界

```text
桌面工作台 / 上游流水线 / 评测执行器
  └─ HTTP /v1 → Java 业务服务
                 ├─ MySQL        用户、文档、任务、运行、版本、步骤、评测
                 ├─ 域内存储     原件、预览、资产、快照
                 └─ 后台执行器 → /internal/v1 → Python 解析服务
                                               └─ LangGraph → Skills → 候选结果包
Java 校验候选包 → 事务发布 → 工作台复核 / ZIP 与单项导出 / 下游专项交接
```

1. 注册登录后上传文件，先检查格式及可读性，再确认策略。拒收不建解析请求。上游通过单步接口复用相同逻辑。
2. Java 受理后立即返回任务和请求号。后台领取任务，Python 处理候选结果，Java 独占业务库写权限。前端仅请求 Java。
3. 发布后用请求号和版本号固定读取范围。支持从疑点到片段、从占位符到资产、从历史版本到当时的原文。复杂表格深度还原、图表数据化由下游承担。
4. 默认关闭大模型，规则可处理时不调用模型。域内可启用本地模型，明确获准出域后才允许外部 API，且仅传脱敏诊断。

## 2. 仓库结构

下列为 Git 提交范围。空目录以 `.gitkeep` 跟踪，省略本地依赖、构建产物和 Git 元数据。

```text
ParseDock/
├── .github/
│   ├── workflows/                     # CI 预留
│   └── pull_request_template.md
├── web/                               # React 桌面工作台
│   ├── src/
│   │   ├── components/                # 通用组件
│   │   ├── workbench/                 # 原文对照、资产与质量
│   │   ├── api/                       # Java 接口客户端
│   │   ├── types/                     # 公共类型
│   │   ├── env.d.ts
│   │   ├── main.tsx
│   │   └── style.css
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── server/                            # Java 业务服务
│   ├── src/
│   │   ├── main/
│   │   │   ├── java/org/parsedock/
│   │   │   └── resources/db/migration/
│   │   └── test/java/org/parsedock/
│   ├── .mvn/wrapper/
│   │   └── maven-wrapper.properties
│   ├── mvnw
│   ├── mvnw.cmd
│   └── pom.xml
├── agent/                             # Python 解析服务
│   ├── app/                           # FastAPI、配置与服务鉴权
│   ├── workflow/                      # LangGraph、LangChain
│   ├── skills/                        # 单次解析与质量检查
│   ├── tests/                         # 智能体单元测试
│   ├── pyproject.toml
│   └── uv.lock
├── contracts/                         # 版本化契约
│   ├── openapi.json
│   ├── ir.schema.json
│   ├── examples.json
│   ├── index.html                     # 离线接口手册
│   └── check.py                       # 样例与结构一致性检查
├── evaluation/
│   ├── cases/                         # 正式评测样本清单
│   └── probes/
│       └── docling/                   # 选型验证，独立于服务
│           ├── probe.py
│           ├── results.json
│           └── windows-py313.txt
├── tests/                             # 跨模块集成测试
├── deploy/
│   └── .env.example                   # 无密钥的配置样例
├── docs/
│   ├── prototypes/
│   │   └── prototype.html             # 自包含 3.1 原型
│   └── references/
│       └── database-reference.pdf     # 原始字段字典与约束
├── .editorconfig
├── .gitignore
├── AGENTS.md                          # Agent 操作规则
└── README.md                          # 唯一开发文档
```

## 3. 模块分工与交接接口

|成员|维护范围|对外交付|
|---|---|---|
|A · 队长|contracts、agent/app、agent/workflow、web/src/workbench、deploy、根配置|审核契约和 UI，向 B 提供内网服务，向 C 提供工作台与导航约定，统一集成、部署和发布|
|B · 后端|server 主代码、迁移、构建、Mock|向 C/A 提供业务 API 与模拟响应，向 E 提供测试库和执行入口|
|C · 前端|web 内除 workbench 以外的代码|账户、路由、侧栏、通用组件、API 客户端、管理和评测界面，交 A 构建产物|
|D · 解析|agent/skills、对应单元测试及引擎依赖|向 A 提供单次解析能力和候选包，向 E 提供逐格式结果、耗时与失败明细|
|E · 验收|server/src/test、evaluation、tests|向 D 提供人工标注，向 B 提供 JUnit 用例和指标输出，向 A 提交复现记录与回归报告|

## 4. 桌面前端开发清单

### P6-A 工作台独立验证

在 `web/` 使用已有 lockfile 安装依赖后运行 `npm run dev`，打开终端给出的地址下的 `/src/workbench/dev/index.html`。顶部场景和版本选择器仅用于合成测试（正常、无资产与疑点、仅定位、无权限、网络异常、版本不存在、预览失败、导出失败、慢响应、文本片段、工作表样本、缺失锚点、版本列表失败、长文档、宽表格）。`web/src/workbench/dev/` 的 fixture、PNG 与 mock 只服务开发入口与回归测试，禁止正式入口引用，也不得作为真实联调验收数据。合成样本已对齐来源关系：页面绘制区域直接取自 IR 的 PAGE bbox；表格 CSV 数据、页面表格文字与续表一致；图片资产与页面图表由同一绘制函数生成；公式文本与公式资产一致；长文档、宽表格、缺失锚点与工作表样本为独立场景。验证命令：`npm test`（Vitest + `node --test src/workbench/dev/access.test.mjs`）、`npx tsc --noEmit`、`npm run build`。

正式入口 `WorkbenchMount` 直接渲染 `<Workbench taskId={taskId} requestNo={requestNo} revNo={revNo} client={api} access={access} filename={filename} search={search} notice={notice} onOpenRevision={...} onBack={...} onRetryAccess={...} />`，复用 AppShell 的 68px 顶栏，不套普通 `Content`；返回路径会导航到 `/tasks`。三个路由参数均为字符串，按任务、请求、版本及权限隔离视图；查询串保存 `tab=blocks|assets|quality&block=<块号>&part=<片段号>` 深链接，缺少来源锚点的块只保存块号。`access` 不由结果接口返回，由宿主 `resolveWorkbenchAccess` 按现有服务端语义确认：`getRun` 仅对文件所有者成功，成功且任务号匹配才传 `full`；文件名仅从所有者文档列表补充，读取失败回退“任务 #N”。管理员在 `getRun` 返回 403/404 时传 `location`；其余及无法确认权限时传 `denied` 并附说明，网络异常时由宿主提供“重新检查权限”。仅 `full` 通过公共客户端调用结果、预览、资产与导出接口；`location` 只调用 `getLocation` 展示脱敏规则码与允许位置；`denied` 不请求正文、预览、资产或定位。服务端仍须鉴权，本次未修改后端或契约。

整改后的工作台：默认 53:47 双栏，支持可拖动分隔线（键盘方向键/Home/End、双击复位）与单栏最大化；“专注”视图全宽覆盖侧栏并保留 68px 顶栏，兼容 AppShell 侧栏展开/折叠。浏览页与复核选区分离：普通翻页只改变当前浏览页，不改变选中内容块与 URL；当前复核对象、来源页与片段在上下文条与内容块内直接展示并可切换。缩放支持适应宽度、适应页面、加减与复位，图片百分比相对原图像素尺寸，文本相对 100% 基准阅读布局并限制最大阅读宽度，容器尺寸变化由 ResizeObserver 重算。定位框支持整体显示/隐藏，非选中框为轻量轮廓、选中框突出高亮；选中后滚动到高亮区域。右侧内容块支持搜索、类型筛选、疑点状态筛选、文本选择与复制、按标题/正文/列表/代码/表格/图片/公式差异化展示、正文内直接“查看表格/图片/公式”进入资产详情；文档大纲可折叠并高亮当前章节；置信度保持中性，疑点徽标仅来自 quality 规则。质量页区分质量得分、检查范围、预警单元与疑点数量，支持严重程度与关键词筛选、逐条定位及无法定位说明。资产页为列表+详情双栏：CSV/TSV 结构化表格与原始文本切换、下载，图片缩放与“查看大图”对话框（Esc 关闭并返回焦点），公式/文本预览；资产无来源锚点或关联内容块缺失时仍可预览与下载，仅禁用回链并说明原因。导出菜单按“复核交付/结构化数据”分组并标明格式与请求版本；历史版本列表含加载、失败重试、当前/历史分组，切换后按路由清空旧选区并取消过期请求；预览/资产/导出失败均保留可用内容与恢复操作。左右面板独立滚动，切换 Tab 不重新挂载预览并保留缩放与滚动；减少动态效果时关闭过渡并使用即时滚动。

已知边界与后端依赖：当 IR 提供 `page_count` 时工作台支持按总页数完整翻页，缺省时回退到结果 PAGE 锚点推导出的已知页间翻页（工具条明确标注“已知锚点页 i/k”）；NODE/GRID 预览按后端返回的安全文本或资产显示，文本降级保留行列并支持横向滚动，接口未提供图片坐标映射时不伪造高亮；资产页面内预览仅放行位图与 UTF-8 文本，其余提示下载；质量规则码中文名称、得分口径说明、真实文件 MIME/下载名与 NODE/GRID 图片坐标映射需后端进一步提供；真实“上传→解析→发布→工作台结果”链路仍依赖 D 侧解析 Skill 装配与真实联调，UI-V03、UI-V04、UI-V07 及 H2/H3 尚未在真实服务验收，合成测试与截图不能替代真实验收。

原型用桌面浏览器本地打开。默认进入管理员对照页，右上角头像可切换账户或退出，亦可直接访问 `#login`、`#register`。演示账户林川、周宁的口令为 `demo`，仅用于原型。数据在页面内存中模拟，刷新重置。本地选件不上传，导出菜单提供固定示例包。正式实现使用 API 返回值，禁止把演示账号、计时和静态结果带入业务代码。

|页面 / 责任|交互与实现清单|主要接口|
|---|---|---|
|账户与布局 · C|注册、密码确认、登录、会话恢复、右上角头像菜单、角色、退出。侧栏按权限展示。401 回登录，403 清理受限数据|csrf、register、login、me、logout|
|用户管理 · C|按账户、角色和启用状态筛选。停启二次确认，停用后会话失效，保护最后一个管理员|users、setEnabled|
|文档库 · C|文件名筛选、格式过滤、详情、原件下载、发起解析、归档恢复。区分没有数据、无匹配、请求异常|files、original、archive_files|
|新建解析 · C|拖入或选择单文件，显示预检格式、路线、定位类型。拒收可重选，配置确认后锁定提交按钮。同次重送沿用幂等键|upload、createTask|
|任务与历史 · C|状态筛选、排队进度、失败原因、请求查询、历史版本、重新解析和归档。约 2 秒轮询，终态和离页停止|tasks、run、history、rerun、archive_tasks|
|原文对照 · A|左栏原文、缩放、翻页、网格与节点定位。右栏目录、内容块、资产、质量。切换版本清空旧选区，跨页保留片段，返回恢复滚动位置|result、preview、revisions、location|
|资产、质量与导出 · A|图片、表格、公式预览与单独下载，正文回链，疑点跳转，完整 ZIP 与单项导出。仅定位权限时不请求正文|asset、quality、exportResult|
|运行追溯 · C|请求检索、步骤、终止原因、原值与新值、回放差异、快照确认和取消。无变化禁用恢复，409 重新核对|steps、replay、restore|
|接口集成 · C|注册清单、异步调用、专项参数、复制示例与样例资产回查|manifest、parse、handoff_table、handoff_chart|
|运行配置 · C|健康与注册状态、策略版本、生效时间、模型选择及分项调用统计。当前策略与最近一次请求分开展示|runtime、policy|
|回归评测 · C|选择数据集、脚本、指标，锁定方案，选择基线与解析器，复跑、差值、失败样例定位与记录导出|evalOptions、savePlan、plans、startEvaluation、evalHistory、evaluation|

**布局与组件。** 目标为桌面浏览器，不纳入手机端开发与验收。以 1360×850 为参考，侧栏展开 218 px、收起 74 px，顶栏 68 px。原文与结果约 53∶47，独立滚动。主色 `#235BCA`，底色 `#F5F7FA`，正文 `#17263D`，边线 `#DFE5EE`。正文 14 px，标题 18–24 px，选区蓝色，预警琥珀色，状态附文字。Motion 用于侧栏、抽屉和定位反馈，支持减少动态效果。shadcn/ui 按需接入。PDF、虚拟表格或图表可引入专项库，统一主题与键盘交互。

**客户端边界。** `web/src/api` 统一携带 Cookie、处理 CSRF、取消过期请求及错误映射。`types` 与 OpenAPI 对齐。结果页路由约定为 `/tasks/{task_id}/runs/{request_no}/revisions/{rev_no}?tab=blocks&block=3&part=2`，tab 支持 blocks、assets、quality。缓存键必须包含请求和版本。

## 5. Java 后端与数据库开发清单

- **认证与资源归属**　开放注册仅 USER，ADMIN 由部署初始化。按用户、文件、任务、请求及版本逐层授权。管理角色无权直接取得他人的原件、正文、资产和 ZIP。服务账户使用专用普通账号。
- **文件与对象**　校验字节数、签名、格式和摘要。禁执行宏、脚本或文档中的外部资源。对象键由服务端生成；上传名只用于展示。限制大小和解压规模，确保支持百页样本。
- **异步调度**　按状态与创建时间领取 QUEUED。短事务改为 RUNNING，写 claim_token 和 lease_until。耗时调用在事务外执行。租约过期先向 Python 查回同号请求，禁止旧令牌发布及盲目重复解析。
- **事务发布**　先暂存并校验附件，再锁 job。一次提交版本、块、锚点、资产、疑点、步骤和终态。事务失败单独记错，清理无引用的暂存对象。硬校验失败不得发布。
- **历史恢复**　回放只读。恢复时锁请求并核对 expected_rev，基于同请求历史版本或步骤前完整快照重新校验，新增版本与 RESTORE 记录。并发冲突返回 409，旧版本和评测引用保持不变。
- **评测与注册**　按方案逐例复用同一受理入口，调用受控脚本并核对清单后入库。通过 manifest 实现注册、健康探测、注销、重新注册，未接真实流水线时由模拟接收端验证。

### 15 张业务表

基于[数据库原设计](docs/references/database-reference.pdf)表 3–15 保留 13 张表，新增用户和任务两表。时间使用 UTC 毫秒。新增及变更项如下。

|表|关系与关键约束|
|---|---|
|app_user|user_id 主键、username 唯一、password_hash、role、enabled、created_at。用户 ID 与 owner_id 同型|
|source_file、parse_task|一个原件可建立多个逻辑任务。任务含 task_id、file_id、created_at。文件与任务各有 archived_at。任务保留唯一组合 (task_id,file_id)|
|parse_job|一次人工运行一行，复合外键绑定任务与原件。request_no 全局唯一，增加 config、input_hash、lease_until、claim_token。索引 (task_id,created_at,job_id)|
|result_rev、content_block|请求内 rev_no 递增。块号归属于版本，read_order 唯一，父标题同版且先于子块。当前版取该请求最大版本|
|source_anchor、asset、quality_issue|按 job_id、rev_no、block_no 关联。跨页按 part_no 分段，每个占位块一份资产，增加 sha256。疑点不得跨版引用|
|run_policy、process_step|策略只追加，非 OFF 留模型版本。步骤按请求递增，记录 attempt、调用类型、变更前后值、依据、快照、输入输出版本和耗时|
|eval_plan、eval_run、eval_case、eval_metric|方案只读，基线限同方案已完成运行。每例独立 job，锁定实际 rev_no。指标保留分子、分母、排除项及缺测原因|

## 6. HTTP API 契约与实现清单

共 41 个 Java 操作和 5 个 Python 内部操作。完整必填项、结构、枚举、媒体类型以 [OpenAPI](contracts/openapi.json) 为准。

- **鉴权**　先 GET /v1/csrf，保留 JSESSIONID。写请求携带 X-CSRF-TOKEN，登录成功后刷新 token。内网仅允许 Java 使用 Bearer 凭据。前端不得访问内网接口。
- **传输**　JSON 字段用 snake_case，BIGINT 标识按十进制字符串传输，序号为正整数，时间为 UTC ISO 8601。分页 page 从 1 开始，size 默认 20、上限 100，返回 items 与 total。
- **幂等**　创建任务、重新解析和单步解析必须提供 Idempotency-Key，作为 request_no。键长 1–64，仅字母、数字、下划线和连字符。同主体、同操作、同原件、同目标任务及配置重送返回 200，冲突 409。人工重解析换键，自动重试沿用原请求号。
- **状态**　QUEUED → RUNNING → DONE / WARNED / FAILED。未发布 rev_no 为空，失败带 error_code。Python READY 只表示有候选包，必须经过 Java 发布才可展示。
- **错误体**　`{"request_no":"REQ-0246","code":"REV_CONFLICT","message":"版本已更新，请重新核对。","retryable":false}`。受理前编号可空。400 参数、401 未登录、403 无权、404 不存在、409 冲突、413 过大、415 格式、422 结构或引用错误、503 服务不可用。
- **路径**　下表 r 为 request_no，v 为 rev_no，b 为 block_no。id 按所属资源解释。


### 身份与运维入口

|方法与路径|权限 · 成功码|作用与实现|
|---|---|---|
| `GET /v1/health` | 公开 · 200 | 读数据库、存储和 Python 就绪状态，返回 ready，未就绪暂停接单 |
| `GET /v1/csrf` | 公开 · 200 | 创建会话上下文，返回 token，登录后重新获取 |
| `POST /v1/register` | 公开 · 201 | username、password → User。校验唯一性、密码散列入库，角色固定 USER |
| `POST /v1/login` | 公开 · 200 | 校验密码与 enabled，更新会话 ID 并返回 User |
| `POST /v1/logout` | 登录 · 204 | 销毁 Session，清除 Cookie |
| `GET /v1/me` | 登录 · 200 | 从当前会话返回 user_id、username、role |
| `POST /v1/me/password` | 登录 · 204 | 校验当前密码后更新口令并刷新 CSRF 令牌 |
| `GET /v1/users` | 管理员 · 200 | 分页查询 Account，附 enabled，不返回密码散列 |
| `PATCH /v1/users/{id}` | 管理员 · 200 | 传 enabled。事务内保护最后一个有效管理员，禁用后撤销会话 |

### 文档、任务与异步运行

|方法与路径|权限 · 成功码|作用与实现|
|---|---|---|
| `POST /v1/files` | 登录 · 201 | multipart file → FileInfo。检查大小、签名、可读性，调用 probe，保存原件摘要和对象键 |
| `GET /v1/files` | 登录 · 200 | 按 owner_id 与 archived 分页查询 FileInfo |
| `GET /v1/files/{id}/original` | 登录 · 200 | 重新验证归属，按对象键流式下载原件 |
| `PATCH /v1/files/{id}` | 登录 · 200 | 传 archived，更新文件归档时间，归档期间禁止新解析，保留历史 |
| `PATCH /v1/tasks/{id}` | 登录 · 200 | 传 archived，修改逻辑任务可见性，不删除运行和版本 |
| `POST /v1/tasks` | 登录 · 202/200 | Create 包含 file_id、schema_ver、config。同一事务创建任务及首次运行，返回 Run |
| `GET /v1/tasks` | 登录 · 200 | 按 status、request_no、file_id、archived 过滤，按任务取最近一次 Run |
| `POST /v1/tasks/{id}/runs` | 登录 · 202/200 | Reparse 包含 schema_ver、config，复用原件和任务，新建请求号 |
| `GET /v1/tasks/{id}/runs` | 登录 · 200 | 按任务和时间倒序返回各次 Run，包括失败记录 |
| `POST /v1/parse` | 登录 · 202/200 | multipart file、schema、config 文本，一步复用预检、存档、受理逻辑，返回 Run |
| `GET /v1/runs/{r}` | 登录 · 200 | 按请求号及主体查询 Run，返回状态、进度、错误码、可用版本号 |

### 版本、预览与追溯

|方法与路径|权限 · 成功码|作用与实现|
|---|---|---|
| `GET /v1/runs/{r}/revisions` | 登录 · 200 | 按版本号降序列出 Revision，含发布时间和恢复来源 |
| `GET /v1/runs/{r}/revisions/{v}` | 登录 · 200 | 按请求和版本拼装 IR，内容块按 read_order 排序 |
| `GET /v1/runs/{r}/revisions/{v}/preview` | 登录 · 200 | page_no、node_path 或 cell_range 三选一，工作表附 sheet_name，返回安全渲染片段 |
| `GET /v1/runs/{r}/revisions/{v}/assets/{b}` | 登录 · 200 | 按版本和块号核验资产及下载权限，返回文件流 |
| `GET /v1/runs/{r}/revisions/{v}/quality` | 登录 · 200 | 汇总检查结果与定位疑点，返回 Quality |
| `GET /v1/runs/{r}/revisions/{v}/export` | 登录 · 200 | 必传 part，按固定版本生成 ZIP 或单项，校验清单及文件摘要 |
| `GET /v1/runs/{r}/location` | 登录 · 200 | 可传 rev_no。本人或管理员仅取脱敏规则码和允许展示的位置 |
| `GET /v1/runs/{r}/steps` | 登录 · 200 | 按 step_no 分页查询 Step，包含尝试序号、调用类型、变更值、依据与可恢复性 |
| `POST /v1/runs/{r}/replay` | 登录 · 200 | 传 step_no，读取输入快照并按原规则复算，返回 Diff，不修改原始数据 |
| `POST /v1/runs/{r}/restore` | 登录 · 201 | 传 expected_rev 和 source_rev 或 step_no，锁请求、校验、发布新版本，返回 Run |

### 服务集成与模型治理

|方法与路径|权限 · 成功码|作用与实现|
|---|---|---|
| `GET /v1/manifest` | 登录 · 200 | 读注册清单，返回 parser.document、健康地址、版本及专项接口 |
| `POST /v1/handoff/table` | 登录 · 200 | 按 request_no、rev_no、block_no 验证 TABLE，返回 Handoff 及受控下载地址 |
| `POST /v1/handoff/chart` | 登录 · 200 | 同上，仅允许 IMAGE，交给图表数据化服务 |
| `GET /v1/runtime` | 管理员 · 200 | 汇总注册、健康、策略和最近请求的实际调用计数，BLOCKED 单列 |
| `POST /v1/policies` | 管理员 · 201 | 传 model_mode、model_ver，检查出域权限和模型可用性，追加策略，返回生效时间与 ID |

### 评测

|方法与路径|权限 · 成功码|作用与实现|
|---|---|---|
| `GET /v1/eval/options` | 管理员 · 200 | 返回允许使用的数据集、指标、脚本、解析器和策略版本列表 |
| `POST /v1/eval/plans` | 管理员 · 201 | PlanInput 锁定 dataset_ver、metric_ver、script_ver、policy_id，补环境及清单，返回 Plan |
| `GET /v1/eval/plans` | 管理员 · 200 | 分页列出只读方案，修改条件需另建 |
| `POST /v1/eval/plans/{id}/runs` | 管理员 · 202 | 传 parser_ver、baseline_id，校验同方案已完成基线，异步创建 EvalRun，首跑基线为空 |
| `GET /v1/eval/plans/{id}/runs` | 管理员 · 200 | 按 plan_id 分页列出各批次、版本和执行状态 |
| `GET /v1/eval/runs/{id}` | 管理员 · 200 | 返回 Evaluation，包含指标、差值、样例判定、请求号和固定版本或失败原因 |

### 内部解析服务

|方法与路径|权限 · 成功码|作用与实现|
|---|---|---|
| `POST /internal/v1/probe` | 内网 · 200 | multipart file → format_code、route_code，仅探测，不发布任务 |
| `POST /internal/v1/runs` | 内网 · 202 | multipart file 与 JSON meta（Internal），按 request_no 去重，返回执行状态 |
| `GET /internal/v1/runs/{r}` | 内网 · 200 | 返回 Worker，含 RUNNING / READY / FAILED、进度、步骤和错误码 |
| `GET /internal/v1/runs/{r}/bundle` | 内网 · 200 | 仅 READY 可取候选 ZIP，包含 candidate.json、steps.json、assets/、previews/、snapshots/ 和摘要清单 |
| `POST /internal/v1/replay` | 内网 · 200 | multipart snapshot、step_no、rule_ver，使用原规则只读复算，返回 Diff |

### 端到端请求示例

```http
POST /v1/tasks HTTP/1.1
Content-Type: application/json
Idempotency-Key: REQ-0246
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <token>

{"file_id":"17","schema_ver":"1.0","config":{"route":"AUTO"}}
```

首次受理返回 202。按 `GET /v1/runs/REQ-0246` 轮询，取得版本后再访问 `GET /v1/runs/REQ-0246/revisions/1`。路线为 AUTO、TEXT、OCR、MIXED 或 NATIVE。示例终态如下。

```json
{"request_no":"REQ-0246","task_id":"41","file_id":"17","rev_no":1,"status":"WARNED","progress":100,"error_code":null}
```

专项表格交接传 `{"request_no":"REQ-0246","rev_no":1,"block_no":3}`。恢复第 1 版时，若当前为第 2 版则传 `{"expected_rev":2,"source_rev":1}`，成功创建第 3 版。步骤恢复则将 source_rev 换成 step_no。

## 7. 智能体编排与解析能力

### A · 服务与受控工作流

Python 侧已实现五个内网入口和 P1～P5 编排逻辑，见[启动与验证](#9-开发环境和集成部署)及[只读回放](#智能体只读回放)。以下清单保留为集成验收项。独立测试使用 Mock Skill，默认工厂不会把测试替身加载为正式解析器。

- [ ] FastAPI 实现上表 5 个内网操作。meta 使用 [examples.internal](contracts/examples.json)，固定请求号、策略、模型、解析器、模板、路线及 max_attempts=2。候选包不带业务版本号。
- [ ] LangGraph 固化探测 → 路由 → 单次解析 → 结构与资产组装 → 硬校验 → 质量自评 → 返回候选。图状态保存页批次、尝试次数、候选、疑点、步骤与受控引用。按页批处理，保留原页码。
- [ ] 异常先走确定性规则。必要时用 LangChain 将脱敏诊断约束为切换文本层或 OCR、加强预处理、切换已验证适配器、停止。禁止改写原文或执行任意工具。超时、输出非法时回退规则。
- [ ] 每次运行全图最多自动重试一次。只重跑失败部分，合并后全量复检。优先选择有效且预警少的候选，同分取首次。低质有效返回 WARNED，无有效候选返回 FAILED。
- [ ] OFF 禁止大模型，LOCAL 只允许域内模型，EXTERNAL 还需部署授权。执行时复查限制，记录 OCR_LOCAL、LLM_LOCAL、EXTERNAL 和被阻断动作。策略收紧立即生效。

### D · 格式适配与 IR 1.0

|输入|开发清单|来源定位|
|---|---|---|
|数字 PDF|文本层抽取、版面与多栏排序、图像区域缺字检测、页眉页脚过滤|PAGE，原始页码和归一化框|
|扫描、混合 PDF、图片|逐页及区域分流、本地 OCR、纠偏去噪、坐标逆变换|PAGE，独立图片页号为 1|
|Word、PPT|段落样式、编号、形状、图片关系与标题树。旧二进制 Office 验证隔离转换及映射|DOCX 段落 NODE，幻灯片 PAGE 与形状框|
|Excel、CSV|工作表、原始行列、编码、分隔符与合并区域|GRID，A1 闭区间，Excel 必填 sheet_name，CSV 行号含表头|
|HTML、TXT、Markdown|安全读取 DOM、行段、列表、代码与标题|NODE，原始 DOM 路径或从 1 开始的行列闭区间|

1. **结构**　遵循 [IR Schema](contracts/ir.schema.json)。IR 包含 schema_ver、request_no、rev_no、blocks、assets、quality。Candidate 省略 rev_no。块类型 heading、paragraph、list、code、image、table、formula。块号唯一，read_order 从 1 连续；父标题在前，根 parent_no 为空，标题必须具备正层级。
2. **锚点**　每块至少一个真实锚点，part_no 连续。PAGE 原点左上，满足 0 ≤ x1 < x2 ≤ 1、0 ≤ y1 < y2 ≤ 1。跨页表保留多个片段及一份资产。非分页来源不得伪造页框。
3. **资产**　图片、基础表格、公式外置。正文保留 `[[asset:3]]` 形式，占位符与同版同号同类型资产一一对应。记录路径、说明、媒体类型、来源和置信度。拒绝缺文件、孤儿资产、路径越界及跨版引用。
4. **质量**　检查结构、锚点和回链。初始预警条件包括 OCR 置信度低于 0.80、乱码占比超过 2%、结构残缺和阅读顺序不明。quality_score 按无预警单元占比计算。记录规则版本、观测值、阈值、块号和片段号，区分 INFO 与 WARN。运行自评不能替代人工标注评测。
5. **导出**　part 为 zip、ir、body、assets、quality、steps、manifest。完整 ZIP 含 ir.json、body.md、assets/、quality.json、steps.json、manifest.json。清单含请求、版本及各文件 SHA-256，清单自身除外。单项与整包内容一致，禁止导出凭据、内部对象键和私有快照。

## 8. E · 测试、评测与验收

- [ ] **JUnit**　注册及停用、会话失效、跨账户下载、并发幂等、跨任务换件、租约过期写回、事务失败回滚、跨版本引用、并发恢复和评测基线隔离。
- [ ] **智能体单测**　文件探测、页级路由、坐标边界、跨页表、占位符断链、低质量有效候选、两轮均失败、禁止第三次尝试、模型关闭或外呼被阻断。
- [ ] **桌面端与 API**　拒收与受理后失败、刷新与重复提交、受限视图、疑点跳转、资产返回、历史与回滚、导出摘要、注册注销、两类专项模拟接收、评测失败回查。
- [ ] **数据集**　每种格式至少一份真实可核文件，另备混排、跨页、低清、损坏和独立百页件。记录 case_code、原件摘要、人工标注、规则和依赖版本。未授权原文不得入库。
- [ ] **评测脚本**　按 case_code 对齐固定请求版本和标注，输出 cases 与 metrics。标明 PASS / FAIL / ERROR、分子分母、排除项和资源消耗。同一锁定方案比较基线与候选；零分母记 null，比例差用百分点，耗时差用秒。失败例附复现、预期、实际、原因和复测。

|任务书建议指标|计算与验收口径|
|---|---|
|数字字符准确率 ≥99%，扫描 CER ≤5%|统一 NFC 和换行。累计编辑距离除以参考字符数为 CER，数字准确率取 1−CER|
|阅读顺序 ≥90%，标题树 ≥85%|标注相邻有向块对正确率；标题文本、层级、父节点同时正确比例。未匹配计错|
|结构和锚点完整率各 100%|有效输入中通过结构校验的结果比例，发布块具备合法来源的比例。另抽查实际位置|
|资产正确抽取并回链 ≥95%，遗漏为零|按标注图、表、公式分报，漏提和错提分别统计，断链禁止发布|
|低质量页预警召回 ≥90%|命中标注低质量页数除以标注低质量页总数，另报误报与漏报|
|100 页数字 PDF ≤180 秒|固定硬件，单任务从受理到可读结果，包含排队、重试和发布。冷热分别记录|

### 集成交接

|节点|交付与签收条件|
|---|---|
|H0 方案与环境|A 固定契约、原型及权限；B 核对表结构，D/E 确认样本与引擎。未验证项进入风险清单|
|H1 独立开发|B 提供 Mock、迁移和测试入口，C 交付导航壳，D 提供真实候选包，A 接通内部服务，E 跑正反例。各端独立复现|
|H2 纵向闭环|同一真实 PDF 从注册上传到发布、定位、下载。另测拒收与受理后失败，禁止使用 Mock 签收|
|H3 全功能汇合|全格式、权限、回放恢复、离线策略、专项交接、评测复跑和导出逐项留证。修复后按相同条件回归|
|H4 最迟 12 月 25 日|A 在集成机部署、断网、重启及回退演练。提交代码、锁文件、接口规范、样例、测试报告、失败分析、部署说明与技术报告|

## 9. 开发环境和集成部署

以下命令从仓库根目录执行。各成员只安装负责模块的工具。开发不强制 WSL 或 Docker，首套集成环境为队长 Windows 笔记本。

```powershell
# Web · Node 24 / npm
npm --prefix web ci
npm --prefix web run build
npm --prefix web run dev

# Java · JDK 21，首次运行 Wrapper 需要下载 Maven
.\server\mvnw.cmd -f server/pom.xml validate

# Python 服务与解析依赖（已合并 FastAPI/LangGraph/Docling/RapidOCR/原生格式适配器到 agent/pyproject.toml 与 uv.lock）
uv sync --directory agent --frozen --python 3.13.2
uv run --directory agent --frozen python -m pytest -q

# 先按 deploy/.env.example 准备本地 deploy/.env（填齐 MYSQL_USER、MYSQL_PASSWORD、AGENT_TOKEN），再按依赖顺序启动：
# 1) Python 解析服务（端口 8000，加载 deploy/.env 后单进程启动；模型已缓存时可加 HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1）
uv run --directory agent --frozen uvicorn app.main:create_production_app --factory --host 127.0.0.1 --port 8000

# 2) Java 业务服务（端口 8080，加载 deploy/.env 后运行；建议将 EVALUATION_PYTHON 指向 agent/.venv/Scripts/python.exe）
.\server\mvnw.cmd -f server/pom.xml spring-boot:run

# 3) 桌面 Web 前端（端口 5173，代理 /v1 到 8080）
npm --prefix web run dev

# 契约 · 在已安装 jsonschema 的环境执行
python contracts/check.py
```

**Python 依赖与本地模型。** `agent/pyproject.toml` 与 `agent/uv.lock` 已统一锁定服务编排依赖与 D 侧解析引擎依赖（`docling`、`pypdfium2`、`rapidocr`、`onnxruntime`、`pillow`、`opencv-python-headless`、`python-docx`、`python-pptx`、`openpyxl`、`beautifulsoup4`、`lxml`、`olefile`，以及 Windows 下旧版 `.doc/.xls/.ppt` COM 转换所需的 `pywin32`；旧版 Office 转换另需本机安装 Microsoft Office）。首次解析 PDF/图片时，Docling 会从 HuggingFace 缓存两套纯视觉推理模型到用户目录 `~/.cache/huggingface/hub/`：`docling-project/docling-layout-heron`（版面分析，约 174 MB）和 `docling-project/docling-models`（`v2.3.0` TableFormer 表格结构识别，约 332 MB）；RapidOCR 的 3 个中文 ONNX 模型（约 30 MB）随 `rapidocr` 包内置安装。`agent/skills/document.py` 已默认设置 `HF_HUB_DISABLE_XET=1` 避免 Windows 弱网挂起；权重缓存完成后可设置 `HF_HUB_OFFLINE=1` 与 `TRANSFORMERS_OFFLINE=1` 纯离线运行。

**Python 服务。** 五个内网入口均要求 Bearer 凭据。未接入探测、执行或回放能力时，相应新请求返回 503。使用上述命令时，原件、执行状态和候选包保存在 `agent/runtime/runs`，可用 `AGENT_RUN_ROOT` 指定私有目录。请勿让多个进程共享该目录。重启从 `execution.json` 重建内存索引，中断的运行记为 `FAILED`，错误码为 `RUN_INTERRUPTED`，保留步骤和进度。同号重送不会重新执行。

预检、解析与回放共用一个引擎线程。单条执行记录不可读时，服务隔离对应目录，保留原件并拒绝同号重送，其他运行仍可查询。恢复时从可信备份还原对应运行目录后重启。下载前重新核对候选包与执行记录中的 SHA-256，缺少摘要或校验失败时返回 503，禁止交付。

**受控编排。** `create_app(skills=...)` 接收 [ParsingSkills](agent/workflow/skills.py)，启动时编译 LangGraph。默认入口不加载测试替身。混合文档按原页序合并相邻同路线页，首轮每批最多 10 页，非分页输入使用空页号序列。每个节点和解析批次完成后持久化步骤，候选包就绪后进度才到 100%。内部 ZIP 的 `manifest.json` 记录请求号、Schema 版本和文件 SHA-256，排除目录及清单自身。

**局部重试。** 全图共用一次自动重试。显式 TEXT、OCR、NATIVE 锁定路线，AUTO 和 MIXED 可按范围分流。Skill 通过 `Detection.actions` 声明可执行的修复动作。[决策规则](agent/workflow/decision.py) 只处理能定位且有对应动作的 WARN。硬校验可通过 `RepairRequired` 指明异常规则和块号。临时解析错误用 `TemporaryParseError` 指明当前批次可同路线重试。无法补齐缺失批次时禁止交付。

**合并与择优。** 分页时 `BatchResult.parts` 按原页序每页一项。页内区域或原生片段使用全局唯一的 `BatchResult.units` 与各项一一对应，`Document.block_units` 给出块到片段键的映射。关联片段共同替换或回退，合并后重新组装、全量校验并自评。两轮输出独立存放在运行目录的 `attempts/1` 和 `attempts/2`。有效候选按质量分降序、预警数升序选择，同等条件保留首轮。ZIP 只取获选文件并保留全部步骤。用 `uv run --directory agent --frozen python -m pytest -q tests/test_workflow.py tests/test_retry.py` 验证合成场景，真实引擎需单独联调。

**模型决策。** 同一范围按路线和 Skill 能力过滤后仍有多个不同修复动作时，LangChain 才参与选择。一次运行合并为一次请求，超时 10 秒，关闭 SDK 自动重试。请求只包含匿名编号、路线、规则代码和允许动作。模型可以对某一范围选择 `STOP`，不能增加范围或重试次数。输出缺项、重复、越权或调用失败时，整组沿用原规则。步骤 `MODEL` 分别记录成功、失败和阻断。工作流禁用外部追踪。

部署时按 [环境变量样例](deploy/.env.example) 向 Python 进程注入配置。默认 `MODEL_MODE=OFF`。请求、部署配置与最新策略的模式和模型版本必须一致。应用工厂的 `current_policy(policy_id)` 需返回当前生效的 `Policy`，不能只读取受理时的历史策略。未接入、读取失败或权限收紧均阻断调用。P4-B 已用合成冲突和真实百炼模型验证决策，Java 策略查询与解析 Skill 仍使用测试替身。

- `LOCAL` 仅允许回环或私网 IP 的 OpenAI 兼容地址，`MODEL_BASE_URL` 含 API 前缀，不含 `/chat/completions`。不需要认证的本地服务可留空 `MODEL_API_KEY`。
- `EXTERNAL` 还需 `ALLOW_EXTERNAL=true` 和私有的 `MODEL_API_KEY`。首选 `MODEL_VER=qwen-flash` 与百炼北京 HTTPS 兼容端点，关闭思考模式。密钥只在本机配置。执行 `uv run --directory agent --frozen python -m pytest -q tests/test_model.py` 可离线验证，无需真实密钥。

**步骤快照。** 内部 ZIP 的 `snapshots/000001.json` 等按步骤编号保存版本、输入、步骤及变更前后的有效候选轮次。模型步骤只记录匿名选项和校验后的选择，不保存原始响应。组装输入按 `assembled_attempt` 关联 `snapshots/documents/{轮次}/`。通过校验和自评的轮次保留 `candidate.json` 及其资产，未通过的组装件仅保留 `document.json` 供诊断。首个有效候选产生前使用编排规则版本 `1`，之后记录有效候选的质量规则版本。

`can_restore` 表示步骤开始前已有完整有效候选，不代表与当前业务版本存在差异。快照文件在登记和打包时核对 SHA-256，缺失或摘要不一致时禁止交付。快照仅供域内使用，不进入用户导出包。

### 智能体只读回放

`POST /internal/v1/replay` 使用与运行接口相同的 Bearer 凭据。通过 multipart 传入 `snapshot`、正整数 `step_no` 和快照内的 `rule_ver`。当前支持快照格式 1 和规则 1。可上传从内部 ZIP 直接提取的单步 JSON 原始字节（上限 16 MiB），也可上传未经重新打包的整个内部 ZIP。不要传用户导出包。

在 PowerShell 7 中，先把目标运行的内部候选包保存为 `bundle.zip`，并将 `AGENT_TOKEN` 注入本地环境。下面复算第 2 步的路线选择。

```powershell
$headers = @{ Authorization = "Bearer $env:AGENT_TOKEN" }
$form = @{ snapshot = Get-Item -LiteralPath ./bundle.zip; step_no = '2'; rule_ver = '1' }
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8000/internal/v1/replay' -Headers $headers -Form $form
```

成功时返回 `Diff`，其中 `step_no` 对应原步骤，`original` 为历史值，`replayed` 为复算值，`changed` 表示两者是否不同。回放不写业务版本、步骤、候选包和重试计数。历史恢复仍由业务服务执行。

| 步骤 | 复算依据与比较范围 |
|---|---|
| PROBE、PARSE、RETRY | 核对原件摘要后在临时副本上调用 Skill，比较格式或 OCR 使用标志 |
| ASSEMBLE、MERGE | 按历史批次重建成功的解析片段，保留失败范围标记，比较块数或修复、保留数量。大文档可能再次消耗解析时间 |
| VALIDATE、ASSESS | 使用对应轮次的文档和校验所需资产。硬校验比较结果，质量检查比较完整报告，包括分数、规则、疑点和位置 |
| MODEL | 依据历史质检、路线、重试预算与可用动作重新校验选择，比较调用结果、历史选择和修复计划。关闭、阻断或失败时复算规则计划。全程不查询实时策略、不调用模型 |
| ROUTE、DIAGNOSE、DECIDE、SELECT、FALLBACK、FINALIZE | 使用原始配置、批次、历史候选和已记录的计划复算对应步骤输出。交付步骤同时核对获选候选与包内结果 |

**部署与留存。** 在 `create_app(skills=...)` 注入匹配历史解析器和模板版本的 Skill。回放与解析共用单工队列，重启后纯规则步骤可在未加载 Skill 时执行。保留整个 `AGENT_RUN_ROOT`，尤其是 `execution.json`、`input` 和 `bundle.zip`。服务在运行就绪时将内部 ZIP 的 SHA-256 单独写入执行记录。上传 ZIP 必须匹配本机留存摘要，单步 JSON 还需匹配已验证的本地包中对应条目。没有独立摘要的旧运行仍可查询，不能直接回放。执行记录及原件需由部署环境保护，摘要校验无法防止有人同时改写文件和可信记录。

| HTTP | 处理方式 |
|---|---|
| 400 / 401 / 403 | 核对表单字段、步骤编号和服务凭据 |
| 404 | 检查已完成运行、步骤、本地候选包或原件是否留存 |
| 409 | 检查规则版本和快照格式，禁止改用最新规则替代 |
| 413 | 单步 JSON 过大，改传原始内部 ZIP |
| 422 | 快照、原件或步骤不匹配，或非模型失败步骤没有可比较的成功输出。保留原始记录供诊断 |
| 503 | 当前能力未接入或执行失败，检查 Skill 部署与服务日志 |

**复验。** 从仓库根目录执行以下命令。测试使用合成输入和 Mock Skill，不需要百炼密钥。HTTP 测试在 `127.0.0.1` 随机端口启动 Uvicorn，结束后自动关闭。

```powershell
uv run --directory agent --frozen python -m pytest -q tests/test_snapshots.py tests/test_replay.py
uv run --directory agent --frozen python -m pytest -qs tests/test_replay_http.py
```

百页合成样本包含第 5、23 页的成功修复及第 67～68 页的跨页回退。一次本机 HTTP 验证得到 26 个步骤，ZIP 共 18,586 字节，快照条目压缩数据共 10,679 字节，SELECT 回放耗时 12.4 ms。样本只有三个内容块，这些数据仅说明测试流程和开销口径，不代表真实百页 PDF 的性能。

### 解析环境与部署记录

**本机实测。** Windows 11、Ryzen 9 7940HX、约 32 GB 内存、RTX 4060 Laptop 8 GB。使用独立 CPython 3.13.2、PyTorch 2.16.0 CPU、8 线程。默认 Conda 解释器在本机触发 DLL 加载错误。首套部署使用常驻单进程，预热后接单。未验证 GPU。

- 任务书关闭 OCR 时漏读图片中的 99%，开启后检出。DOCX 有 98 个文本项、零位置记录，必须补原生定位。
- 任务书前四页重复 25 次得到的百页件，预热后 66.803 秒，峰值工作集 1750 MiB。此项关闭 OCR 和深度表格推理，未计排队和入库，不能作为 H4 达标证明。复杂表格、公式、旧 Office 和真实百页件仍需验证。
- D 使用 [Windows 锁定依赖](evaluation/probes/docling/windows-py313.txt) 创建独立验证环境。预置 [Heron 模型](https://huggingface.co/docling-project/docling-layout-heron) 修订 `8f39ad3c0b4c58e9c2d2c84a38465abf757272d8` 的配置及权重后，运行 `python evaluation/probes/docling/probe.py pdf sample.pdf` 或 `python evaluation/probes/docling/probe.py ocr scan.pdf`。A/D 需在 H1 验证引擎与服务依赖合并后的兼容性。
- A 从 [环境变量样例](deploy/.env.example) 准备本地私有配置。规划端口为 Web 5173、Java 8080、Python 8000、MySQL 3306。集成环境使用同源入口，内网服务仅绑定受控地址。按数据库与对象目录 → Python → Java → Web 顺序启动，验证断网、历史下载和恢复。升级前备份库、对象与构建版本，按匹配版本成套回退。

**协作与提交。** 单一仓库按职责分支开发。公共字段变更先更新 OpenAPI、Schema、样例及离线手册，由 A 和受影响方复核，再合并实现。PR 提供需求、环境、复现命令、结果、未测项和回退步骤。不得提交密钥、私有配置、用户文档、模型、日志或构建产物。

依据为课程任务书第 1–5 页、业务与用户需求、功能需求 FP-01–17、原架构 M1–M7、数据库设计、开发决策与用户后续确认。界面以 3.1 桌面原型为准。
