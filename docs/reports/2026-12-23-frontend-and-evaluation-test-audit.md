# ParseDock 前端现状与 `origin/feature/evaluation-test` 检查报告

> 检查日期：2026-12-23（Asia/Shanghai）  
> 检查范围：当前工作区前端（含未提交工作台 WIP）、后端现有 API 实现、`origin/feature/evaluation-test` 分支。  
> 结论口径：代码与脚本均已实际检查；前端执行了类型检查、生产构建和现有单测；评测分支脚本在临时目录中复跑。**未启动 Java + MySQL + Python 做真实端到端联调，也未做浏览器 UI 走查**，相关结论明确标为“代码层面”或“未验证”。

## 1. 结论摘要

| 检查面 | 结论 |
|---|---|
| 前端总体完成度 | C 端账户、文档库、新建解析、任务、进度、追溯、接口集成、运行配置、回归评测、用户管理共 10 个业务页面模块已有代码实现；**核心工作台未完成**，正式路由仍是占位页，工作台 WIP 未提交、未接入正式入口。 |
| 前端可运行性 | `npx tsc --noEmit` 退出码 0；`npm run build`（输出到临时目录）退出码 0，506 个模块；工作台现有 3 个单测全部通过。构建仅有 `framer-motion` 的第三方 `"use client"` 警告。 |
| 前后端交接 | **契约覆盖高，后端实现覆盖低**。前端 `api/client.ts` 覆盖 OpenAPI 中全部 40 个对外业务操作；但当前 Java 生产端点只有 8 个，主要是认证、用户管理和健康检查。真实业务链路尚未打通。 |
| 组件库与资源 | React 19.3.1、TypeScript 5.9.3、Vite 7.3.8、Tailwind CSS 4.3.5、Motion 15.0.3。**未接入 shadcn/ui、Radix、Lucide 等组件库**，实际是自研 CSS 原语 + 内联 SVG 图标；Tailwind 在正式页面中基本未使用。 |
| Motion 使用 | 仅用于页面内容进入、侧栏宽度、Toast 进出；配合 CSS 过渡和 `prefers-reduced-motion`，未发现装饰性动画泛滥。 |
| `evaluation-test` 完成度 | 6 个提交、全部改动仅在 `evaluation/`，56 个文件、7149 行新增。完成了评测规范、19 个合成样本及标注、离线校验/评测脚本、JUnit 用例设计文档、UI 验收记录（仅 UI-V08 PASS）。**真实结果、可执行 JUnit、真实评测报告和浏览器验收均未完成**。 |
| 能否直接合并到 `main` | **Git 层面可以无冲突合并**：相对 `origin/main` 无重叠路径，`git merge-tree` 退出码 0。分支基于早期初始提交，落后 `origin/main` 16 个提交，但改动范围完全隔离。 |
| 合并后是否直接可用 | **不能直接作为完成的评测能力或业务功能使用**。它是一套离线评测资产包，不是可运行功能；需补真实解析结果、JUnit 实现、真实 UI 验收并清理样本细节后，才具备验收价值。 |

---

## 2. 检查基线与工作区状态

| 项 | 值 |
|---|---|
| 当前分支 | `feat/core-workbench` |
| 当前 HEAD | `1879797`（与检查时 `origin/main` 相同） |
| 远端评测分支 | `origin/feature/evaluation-test` @ `c06856f` |
| 工作区未提交改动 | `AGENTS.md`（已暂存）、`README.md`（已修改）；`web/src/workbench/` 下 7 个文件/目录未跟踪 |
| 前端运行环境 | Node v24.15.0、npm 11.12.1、Python 3.13.2（仅用于评测脚本验证） |

当前工作区包含未提交的工作台 WIP，因此本报告区分两类事实：

- **已进入正式入口的代码**：除工作台外的页面、`Shell`、API 客户端等，来自 `1879797`（含未提交的 README 说明）。
- **未提交的工作台 WIP**：`web/src/workbench/` 下的 `Workbench.tsx`、`Preview.tsx`、`Results.tsx`、`access.ts`、`types.ts`、`workbench.css`、`dev/`。正式入口没有引用它们。

---

## 3. 前端完成度

### 3.1 页面与模块完成度

| 模块 / 路由 | 当前完成度 | 已实现内容 | 未完成项 / 风险 | 依赖的 Java API |
|---|---|---|---|---|
| 登录 / 注册 `/login` `/register` | 代码已实现，可对接现有生产认证接口 | 登录、注册、确认密码、会话恢复、`next` 回跳、401 失效事件、退出登录 | `safeNext` 存在外部跳转边界问题（见第 6 节） | `csrf`、`register`、`login`、`me`、`logout` |
| AppShell / 路由守卫 | 已实现 | 侧栏展开 218px / 收起 74px、顶栏、角色导航、账户菜单、账户信息弹窗、管理员路由拦截、History API 路由 | 账户菜单缺少完整键盘方向键/焦点管理；无路由懒加载 | `me` |
| 文档库 `/docs` | 界面与交互已实现，未真实联调 | 使用中/已归档、文件列表、详情、原件下载、归档/恢复、发起解析、空态/错误态 | 筛选只作用于当前页，单页最多 100 条；后端文档接口未实现 | `files`、`original`、`files/{id}` |
| 新建解析 `/new` | 界面与交互已实现，未真实联调 | 拖放/单文件上传、空文件前端拦截、已有文档选择、路线选择、幂等键复用、重新解析、提交中锁定 | 依赖的文件/任务接口大部分仅 Mock 或尚未实现 | `files`、`createTask`、`rerunTask` |
| 解析任务 `/tasks` | 界面与交互已实现，未真实联调 | 状态/请求号筛选、约 2 秒轮询、历史运行弹窗、版本列表、重新解析、归档/恢复、分页 | 真实后端缺少列表/历史/归档/重跑接口 | `tasks`、`tasks/{id}/runs`、`revisions`、`tasks/{id}` |
| 任务进度 `/tasks/{id}/runs/{requestNo}` | 界面与交互已实现，未真实联调 | 状态标签、真实 `progress` 展示、2 秒轮询、失败原因、跳转追溯/结果 | 阶段名称（探测文件、恢复版面等）是前端按进度百分比推断，并非 API 返回；后端 `run` 仅 Mock 有 | `run`、`files` |
| **原文对照工作台** `/tasks/{id}/runs/{requestNo}/revisions/{revNo}`、`/workbench` | **未完成 / 正式入口为占位** | `/workbench` 会查找最近一条已完成的运行并跳转；`WorkbenchMount` 仅显示“由 workbench 模块提供”的占位卡片和参数 | 正式入口没有渲染 `workbench/Workbench`；工作台 WIP 未跟踪、缺少核心联调能力（见 3.2） | `result`、`preview`、`assets`、`quality`、`export`、`location`、`revisions`、`tasks` |
| 运行追溯 `/trace/{requestNo}` | 界面与交互已实现，未真实联调 | 请求号查询、请求切换、步骤时间线、前后值、只读回放弹窗、版本恢复、409 重新加载、终态/空态 | 后端步骤/回放/恢复接口未实现 | `getRun`、`steps`、`revisions`、`replay`、`restore` |
| 接口集成 `/api` | 已实现，部分依赖真实接口 | 标准解析/表格/图表三个 Tab、请求与响应示例、复制、服务清单弹窗、handoff 调用、按请求号查任务并跳转 | `/v1/parse` 只展示示例和查询结果，没有实际提交表单；`manifest`/`handoff` 后端未实现 | `manifest`、`handoffTable`、`handoffChart`、`tasks` |
| 运行配置 `/ops`（管理员） | 界面与交互已实现，未真实联调 | 策略展示/修改/确认弹窗、模型版本校验、服务注册与健康状态、调用计数、最近请求跳转 | 后端 `runtime`/`policies` 未实现 | `runtime`、`createPolicy` |
| 回归评测 `/evals`（管理员） | 界面与交互已实现，未真实联调 | 方案创建并锁定、方案列表、运行列表、基线选择、启动/复跑、指标表、样例明细、导出记录 JSON | 后端评测接口未实现；**差值展示存在二次放大 bug**（见第 6 节） | `evalOptions`、`plans`、`savePlan`、`startEvaluation`、`evalHistory`、`evaluation` |
| 用户管理 `/users`（管理员） | 代码已实现，可对接现有生产认证/管理接口 | 账户/角色/状态筛选、分页、启停确认、当前账户保护说明、最后管理员保护由后端返回 | 筛选通过循环拉取全量账户后前端过滤；无独立组件化表格/筛选器 | `users`、`setUserEnabled` |
| 404 页面 | 已实现 | 返回任务列表入口 | — | — |

**完成度判断：**

- 除工作台外，10 个业务页面模块均有实现，页面级空态、错误态、加载态、确认弹窗和主要交互已具备。
- 但“页面代码存在”不等于“业务可用”：能直接依托当前生产后端工作的只有登录/注册/退出、用户管理、健康检查；其余页面缺后端接口或仅 Mock 提供局部能力。
- 按 `docs/frontend-uiux-spec.md` 的验收节点，目前没有 UI-H1 全量通过，也没有 H3/真实流程通过证据。已有 UI-H1 记录仅证明旧提交 `1bb16f2` 的 UI-V08 编译与静态边界通过。

### 3.2 工作台（当前主要未完成项）

正式路由在 [App.tsx](../../web/src/App.tsx#L69-L79) 指向 `WorkbenchMount`，而 [WorkbenchMount.tsx](../../web/src/pages/WorkbenchMount.tsx#L67-L107) 仍是占位实现：只显示请求号、任务号、版本号和说明文字，不加载 IR/预览。生产构建也不会打包未跟踪的 `web/src/workbench/` 组件。

未提交的 WIP 已具备的部分：

- [access.ts](../../web/src/workbench/access.ts)：`readRevision` 根据 `access` 拒绝 `location`/`denied`；校验版本号、请求号安全整数、响应中的 `request_no`/`rev_no`/`schema_ver`，支持 AbortSignal。
- [Preview.tsx](../../web/src/workbench/Preview.tsx)：只取**阅读顺序第一个块的第 1 个锚点**请求预览；支持 PNG 魔数识别或纯文本解码；70%–160% 缩放、重试、加载/错误态。
- [Results.tsx](../../web/src/workbench/Results.tsx)：内容块/资产/质量三个 Tab，方向键切换，块选择，资产与疑点跳回内容块。
- 现有 3 个工作台访问层单测通过。

尚未完成的关键能力：

- 未集成到 `WorkbenchMount`，正式入口不可用、未提交、无集成测试。
- 选择结果块不会驱动原文预览定位；原文与结果没有双向联动，也没有 bbox 高亮或缩放坐标换算。
- 仅第一个块第一个片段；前/后翻页按钮在 [Preview.tsx](../../web/src/workbench/Preview.tsx#L49-L51) 被禁用；多片段、多页、真实翻页未实现。
- 资产 Tab 只有“查看正文”，没有资产预览/下载；质量 Tab 只有列表跳转；没有 ZIP 或单项导出。
- 没有读取 URL 查询 `tab/block/part` 的深链接；没有按权限展示 `location` 的脱敏定位视图；没有滚动位置保持。
- 正式页面仍使用普通 `Content` 容器，未落实工作台独立双栏定位与 `Shell` 顶栏下的专用布局。

[README.md](../../README.md#L117-L121) 新增的 P6-A 段落也明确写明当前“仅展示首个阅读块的首个安全片段”等限制，与此一致。

---

## 4. 技术栈、组件库、Motion 与其他资源

### 4.1 依赖与工程配置

| 项目 | 声明 / 实际安装 | 说明 |
|---|---|---|
| React | `react` / `react-dom` 19.3.1 | 函数组件、Hooks、StrictMode |
| 类型与构建 | TypeScript 5.9.3、Vite 7.3.8 | `tsconfig.json` 开启 `strict`；无 ESLint/Prettier；无测试脚本 |
| 样式 | Tailwind CSS 4.3.5、`@tailwindcss/vite` 4.3.5 | `style.css` 顶部 `@import "tailwindcss"`，但正式页面几乎全部使用自研 class 和少量 inline style |
| 动效 | Motion 15.0.3 | 实际子依赖含 `framer-motion` 15.0.3；使用 `motion/react` |
| 组件库 | **无 shadcn/ui、Radix、Lucide、CVA、clsx、tailwind-merge** | 未发现 `components.json`、`components/ui/` 目录或 Tailwind 配置 |
| 图标 | 自研内联 SVG | [Icon.tsx](../../web/src/components/Icon.tsx) 定义 14 个单色线性图标，另含品牌 Logo 与头像 SVG |
| 路由与状态 | 自研 History API 路由 + React Context | 无 React Router、Redux、Zustand、TanStack Query；Auth/Toast 用 Context，页面状态本地管理 |
| 网络层 | 原生 `fetch` | Cookie `credentials: include`、CSRF、`Idempotency-Key`、AbortSignal、统一错误映射、Blob 下载 |
| 测试 | Node 内置 `node:test` | 仅 `web/src/workbench/dev/access.test.mjs`；无 Vitest/Playwright 配置；`.github/workflows/` 只有 `.gitkeep` |

### 4.2 组件库与设计系统现状

- 计划采用 shadcn/ui，但实际**没有接入**：没有 shadcn 生成的基础组件，也没有 Radix/CVA 等常规配套依赖。
- 现有基础控件是“语义 class + 原生元素”：`.primary`、`.line`、`.danger`、`.link`、`.card`、`.tag`、`.note`、`.tools`、`nav`、`table`、`dialog` 等，定义在 `style.css`。
- 设计 Token 仅在 `body` 上定义了 `--blue`、`--line`、`--muted`、`--tint` 等少量变量；规范要求的完整语义 Token（`--primary`、`--surface`、`--foreground`、`--success` 等）未系统落地，页面中仍有大量硬编码色值和 inline style。工作台 CSS 通过 `var(--primary, var(--blue, #235bca))` 的 fallback 兼容现有变量。
- 因此 UI-V01 所要求的“C 引用同一基础组件、Token 统一映射到 Tailwind/shadcn”目前只能算**部分满足视觉一致性，未满足组件抽象与 Token 体系要求**。

### 4.3 Motion 与交互资源

| 使用点 | 实现 | 评价 |
|---|---|---|
| 页面内容进入 | [Common.tsx](../../web/src/components/Common.tsx#L8-L20) `motion.div`：淡入 + 最多 4px 位移，180ms，easeOut | 符合规范，路由变化时触发，不重复播放入口动画 |
| 侧栏展开/收起 | [Shell.tsx](../../web/src/components/Shell.tsx#L128-L132) `motion.aside` 宽度 218/74px，180ms easeOut | 符合规范；labels 通过 CSS 立即显隐，非逐字动画 |
| Toast | [Toast.tsx](../../web/src/components/Toast.tsx#L42-L58) `AnimatePresence` + opacity/y/scale，160ms | 仅短反馈，支持减少动态效果 |
| Dialog | [style.css](../../web/src/style.css#L656-L658) 原生 `<dialog>` 打开 180ms CSS 动画 | 无关闭动画；原生焦点圈定与 Esc 由 `<dialog>` 提供 |
| Hover / 进度条 | CSS `transition: background/color 0.15s`，进度条 `width 0.3s` | 轻量，不延迟真实状态 |
| 减少动态 | React `useReducedMotion()` + 全局 `@media (prefers-reduced-motion: reduce)` 禁用 animation/transition | 基础适配已实现；工作台 WIP 无额外 Motion 逻辑 |

构建产物：主 JS 429.71 kB（gzip 139.01 kB），Motion 分包 `measure` 2.91 kB、`drag-measure` 15.09 kB、`layout-fetched` 37.45 kB，CSS 17.18 kB（gzip 5.25 kB）。无路由级 code splitting，工作台 WIP 未进入生产包。

---

## 5. 已实现的公共组件与复用能力

| 资源 | 位置 | 内容与评价 |
|---|---|---|
| AppShell | [Shell.tsx](../../web/src/components/Shell.tsx) | 侧栏、顶栏面包屑、角色导航、账户菜单/信息弹窗、侧栏折叠偏好持久化（`localStorage` 仅存 `parsedock.slim`） |
| 页面/状态原语 | [Common.tsx](../../web/src/components/Common.tsx) | `Content`、`PageIntro`、`Tag`、`RunStatusTag`、`EvalStatusTag`、`LoadingBlock`、`ErrorBlock`、`InlineError`、`ConfirmDialog`、`Pagination` |
| Dialog | [Dialog.tsx](../../web/src/components/Dialog.tsx) | 原生 `<dialog>.showModal()`，标题、关闭按钮、遮罩点击关闭、Esc 取消、可配宽版/底部操作区 |
| Toast | [Toast.tsx](../../web/src/components/Toast.tsx) | Provider + `useToast`，最多保留最近 3 条，4.2 秒自动消失，`aria-live` |
| 图标与品牌 | [Icon.tsx](../../web/src/components/Icon.tsx) | 14 个通用图标、`BrandLogo`、`AvatarMark` |
| 会话状态 | [AuthContext.tsx](../../web/src/auth/AuthContext.tsx) | 启动恢复会话、登录/注册/退出、401 跳登录并带 `next/expired`、403 重新拉取 `/me` 并清理受限页面 |
| 路由工具 | [router.tsx](../../web/src/router.tsx) | `RouterProvider`、`useRouter`、`useSearchParams`、`buildQuery`；popstate、替换/压栈导航 |
| API 客户端 | [api/client.ts](../../web/src/api/client.ts) | 统一请求、CSRF 获取/刷新、幂等键、错误对象 `ApiError(status, code, requestNo, retryable)`、取消请求、下载 Blob；覆盖全部 40 个外部操作 |
| 类型定义 | [types/api.ts](../../web/src/types/api.ts) | 与 OpenAPI 对齐的 TypeScript 接口（抽查 User/Account/FileInfo/Run/IR/Evaluation 等字段一致） |
| 格式化工具 | [utils/format.ts](../../web/src/utils/format.ts) | 状态/角色/路线标签、日期、字节、错误码文案、JSON 展示、Blob/文本下载、剪贴板、幂等键生成、格式分类 |
| 全局样式 | [style.css](../../web/src/style.css) | 表单、按钮、卡片、表格、标签、提示、弹窗、拖拽区、空态、响应式断点（最小宽度 1060px） |

缺口：

- 没有把 Button/Input/Select/Card/Tabs/DataTable 等抽象成可复用 React 组件，页面通过 class 和原生标签拼装；后续主题或行为调整成本较高。
- 没有 Storybook、组件单测或视觉回归截图；工作台内部组件目前不构成公共组件。
- 部分列表页重复实现筛选/加载/错误逻辑，未抽共享 hook。

---

## 6. 前后端交接程度与当前问题

### 6.1 契约覆盖 vs 后端实现

- 前端统一只请求 Java `/v1`，`vite.config.ts` 仅代理 `/v1` 到 `http://127.0.0.1:8080`，未发现前端直连 Python `/internal` 或 `:8000` 的代码。
- [client.ts](../../web/src/api/client.ts#L239-L368) 实现的前端 API 方法覆盖 OpenAPI 的 40 个对外操作（健康检查、认证、用户、文件、任务、运行、版本、预览、资产、质量、导出、定位、步骤、回放、恢复、manifest、handoff、runtime、policy、评测）。
- **实际 Java 生产代码只有 8 个端点**：

| 生产控制器 | 端点 |
|---|---|
| `HealthController` | `GET /v1/health` |
| `CsrfController` | `GET /v1/csrf` |
| `AccountController`（`@Profile("!mock")`） | `POST /v1/register`、`POST /v1/login`、`POST /v1/logout`、`GET /v1/me` |
| `AdminUserController`（`@Profile("!mock")`） | `GET /v1/users`、`PATCH /v1/users/{id}` |

其余 32 个契约操作（文件上传/列表/原件/归档、任务创建/列表/归档/重跑/历史、运行状态、版本、预览、资产、质量、导出、定位、步骤、回放、恢复、manifest、handoff、runtime、policy、评测全套）在当前 `server/` 生产代码中**没有控制器实现**。

### 6.2 Mock 能支撑到什么程度

`@Profile("mock")` 下另有 8 个 Mock 端点：

- `POST /v1/register`、`POST /v1/login`、`GET /v1/me`
- `POST /v1/files`、`GET /v1/files`
- `POST /v1/tasks`、`GET /v1/tasks`
- `GET /v1/runs/{r}`

限制：

- 没有 Mock 的 `POST /v1/logout`，Mock Profile 下前端退出登录会落到未映射端点；没有 Mock 用户管理接口，管理员页无法使用。
- [MockTaskStore.java](../../server/src/main/java/org/parsedock/mock/MockTaskStore.java#L62-L70) 创建的运行固定为 `QUEUED`、`progress=0`、`rev_no=null`，没有状态推进机制；任务进度页会一直轮询，无法到达“查看结果”。
- 没有 Mock 的文件原件下载/归档、任务归档/重跑/历史、结果/预览/导出/追溯/评测等接口。
- Mock 只能用于局部契约演示，不是验收或真实联调依据。

### 6.3 交接结论

**已完成的交接：**

- 类型、错误处理、CSRF、幂等键、轮询、权限路由等前端 API 基础设施完整，后续 B 补齐端点时前端接入点明确。
- 认证和用户管理已有真实后端实现（代码层面含会话撤销、最后管理员保护），这两个页面具备真实联调基础。

**未完成的交接：**

- 没有一条真实链路能从上传运行到“发布结果 → 工作台原文/结果联动 → 导出”。
- 前端工作台 WIP 需要 C 接入 `WorkbenchMount` 并由服务端提供 `access` 授权上下文；目前 `access` 无真实来源。
- 前端页面中大量调用的业务 API 未实现，直接在真实生产后端运行会得到 404/未映射错误；当前不能宣称 H2/H3 通过。

### 6.4 当前前端需优先处理的问题

| 优先级 | 问题 | 证据与影响 | 建议 |
|---|---|---|---|
| P0 | 工作台未完成且未接入正式入口 | [WorkbenchMount.tsx](../../web/src/pages/WorkbenchMount.tsx#L67-L107) 占位；WIP 在 `web/src/workbench/` 未跟踪；核心定位、翻页、资源、导出均缺失 | 完成并提交工作台，C 在 `WorkbenchMount` 直接接入并传真实 client/access；补齐 UI-V03/UI-V04/UI-V07 验收 |
| P0 | 后端业务接口缺口 | 40 个对外操作仅 8 个生产端点；Mock 任务永不完成 | B 按契约补齐核心纵向链路（文件→任务→运行→发布结果→预览/导出），联调不使用 Mock 签收 |
| P1 | 评测差值展示会二次放大 | [format.ts](../../web/src/utils/format.ts#L103-L109) 对 `abs(delta) <= 1` 的比例差值再乘 100；规范 [README.md](../../README.md#L307) 和评测口径均定义 `delta` 已是“百分点”。例如后端返回 `0.5` 个百分点会被显示成 `+50.00 个百分点` | 去掉 `formatMetricDelta` 中对已是百分点值的二次乘 100；补一个 `delta=0.5/2.0/-0.5` 的单测 |
| P1 | 登录 `next` 参数可被构造成外部跳转 | [AuthPage.tsx](../../web/src/pages/AuthPage.tsx#L7-L12) 只拦截 `//`；`/\evil.example` 能通过校验，[router.tsx](../../web/src/router.tsx#L28-L32) 用 `new URL(to, origin)` 解析为外部 origin 后执行 `window.location.assign(to)`。已用 Node 验证 `new URL('/\\evil.example', origin).href === 'http://evil.example/'` | 拒绝含反斜杠/控制字符的 `next`，或在 `safeNext` 中拒绝解析后 origin 不同的值；补单测 |
| P1 | 验收证据不足、自动化测试极少 | 只有工作台访问层 3 个 Node 单测；无页面/E2E 测试；UI-H1 7 项 NOT RUN；CI 为空 | 在真实/可控后端上补 Playwright 或等价浏览器验收，覆盖登录、上传、任务、工作台、导出；至少把构建与类型检查加入 CI |
| P2 | 组件体系与设计 Token 偏离规范 | shadcn/ui 未接入，Tailwind 基本未用，语义 Token 不完整，页面存在硬编码样式 | 明确二选一：按规范接入 shadcn 原语并统一 Token，或正式修订规范认可当前自研体系；在此之前不要宣称 UI-V01 通过 |
| P2 | 可访问性与交互细节 | 账户菜单无方向键 roving tabindex、Esc 关闭后未显式回焦触发按钮；`brandWrap` 仅响应 Enter 不响应 Space；进度阶段文案为百分比推断而非服务端返回 | 修复键盘操作与焦点恢复；阶段文案改为中性进度展示或由 API 提供；文档库筛选跨页问题一并处理 |

---

## 7. `origin/feature/evaluation-test` 专项检查

### 7.1 Git 状态与合并关系

| 项 | 结果 |
|---|---|
| 分支头提交 | `c06856f`（2026-12-22 23:33） |
| 提交数 | 6 个：`5a8a919` 评测规范与校验脚本；`308c623` JUnit 用例清单；`3663758` 交付说明与模板；`2444572` 生成 19 个样本与基线标注；`0f0c0d6` UI-H1 首轮记录；`c06856f` 修正 UI-V08 证据后缀 |
| 与 `origin/main` 的 merge-base | `c2f5593`（初始提交） |
| 相对 `origin/main` | 分支落后 16 个提交；检查时 `origin/main` 已有 112 个文件变更，但分支改动全部在 `evaluation/`，双方无重叠路径 |
| 分支改动规模 | 56 个文件、7149 行新增；**只新增/修改 `evaluation/`，未改 `web/`、`server/`、`agent/`、`contracts/` 或 CI** |
| 合并冲突检查 | `git merge-tree --write-tree origin/main origin/feature/evaluation-test` 退出码 0，无冲突，生成树 `e74cd08...` |

**Git 判断：** 可以直接合入当前 `origin/main`，不会产生文件冲突，也不会覆盖现有应用代码。风险仅在于分支基于早期提交，但变更路径与应用代码完全隔离。

### 7.2 分支实际完成内容

| 交付物 | 状态与事实 | 还需什么 |
|---|---|---|
| `evaluation/metrics.md` | 已写好 12 项指标口径、阈值、PASS/FAIL/ERROR 规则、输入输出格式 | 规范层面的交付完成 |
| 样本集与标注 | 19 个合成文件、19 份标注，`cases.json` 19 个 case 均 `status=ready`；格式分布含 4 个数字 PDF、2 个扫描 PDF、1 个混合 PDF、图片、DOC/DOCX、PPTX、XLSX、CSV、HTML、TXT、MD、3 个错误/边界样本；17 个 P0、2 个 P1。按 Git 原始 blob 计算，19/19 的 SHA-256 与 `cases.json` 一致 | 属自造合成基线，不是真实扫描件/旧作业；替换真实文件后需重做标注与摘要；`~$PPT-PPTX-001.pptx` 是误提交的 165 字节 Office 锁临时文件，应删除 |
| `evaluation/annotations/` | 19 份 JSON 与 case 一一对应；3 个错误/边界样本只有 `expected_outcome`，没有 `expected_blocks`（属设计） | 真实文件替换后需重写标注 |
| `evaluation/scripts/validate_ir.py`、`evaluate.py` | 在临时目录用 `agent/.venv` Python 3.13.2 + jsonschema 4.26.0 复跑：`contracts/check.py` 退出码 0；`validate_ir.py` 退出码 0；`evaluate.py --self-test` 退出码 0（样例 9 项指标达标、反例 FAIL、输出通过 Evaluation 契约校验） | 自测只证明脚本本身；不能替代真实解析结果 |
| `evaluation/results/_template.json`、`evaluation/report/` | 结果模板存在；`evaluation/results/` 下除模板外 **0 个真实结果**；`evaluation/report/evaluation.json` 不存在；回归报告仍是模板 | 需要 B/D 提供每个 case 的 `results/<case_code>.json`（真实发布 IR、请求号、版本、耗时），再生成真实 `evaluation.json` 与填写的回归报告 |
| JUnit 用例清单 | `evaluation/junit-test-cases.md` 定义了 10 类用例（J-01～J-10），是设计基线；其中测试类路径、测试库/命令、租约属性仍标“待 B 回填” | **不是可执行测试代码**：`server/src/test/` 和 `tests/` 目前都只有 `.gitkeep`，没有任何 JUnit/集成测试实现，也没有执行记录 |
| UI 验收 | `evaluation/report/ui-h1-acceptance.md`：仅 UI-V08 PASS；UI-V01/02/03/04/05/06/07 全部 NOT RUN；P0 通过 1/7，P1 通过 0/1 | 记录针对旧提交 `wsc@1bb16f2`，不是当前 `1879797` 或未提交工作台；没有浏览器视口/流程/截图或录像证据，不能作为 H1 或 H3 通过依据 |
| 模板与证据文件 | `ui-acceptance-template.md`、`regression-report-template.md`、UI-V08 的 `env.txt`、`tsc.txt`、`build.txt` 存在 | 模板未填写；验收报告需在真实联调后重做 |

> 分支自带说明 `evaluation/README.md`（该文件仅位于分支，不在当前工作区）第 5 节也明确承认：真实结果未生成、真实评测 JSON/回归报告待 B/D 交付、UI-H1 仅 UI-V08 PASS、JUnit 三项待回填。分支自身不宣称已完成验收。

### 7.3 使用该分支时的具体风险与质量缺口

1. **“全缺结果”也会输出 `status: DONE` 且退出码 0**  
   在临时目录用空结果目录实际执行 `evaluate.py --cases ... --annotations ... --results ...`：输出 19 个 `ERROR`、12 项指标 `null`，但顶层 `status` 仍为 `DONE`、`failure_reason=null`、命令退出码 0。作为离线汇总脚本可解释，但若接入 CI 作为门禁会被误判成功。建议增加“无有效结果/存在 ERROR/契约校验失败”时的显式失败门禁。

2. **错误与边界样本不计入 PASS/FAIL**  
   `ERR-CORRUPT-001`、`ERR-FAKE-001`、`EDGE-EMPTY-001` 没有结果时记 `ERROR` 并排除；即使错误输入被受理后失败，也只会是 `ERROR`，脚本不会校验“应返回 415/422 或不创建任务”的预期 `expected_outcome`。这使错误样本只能算保留用例，不能算已自动验收。

3. **脚本与规范仍有实现差距**  
   `metrics.md` 要求 `TIME_100P` 分冷/热启动记录，但 `evaluate.py` 的聚合只取 `max(elapsed)`，未产出 cold/warm 证据；`ASSET_*` 的 `evidence.extra` 目前只在 IMAGE 指标中累加，TABLE/FORMULA 为 `None`。指标口径与实现应在真实评测前对齐并补测。

4. **样本生成/复现不够自包含**  
   `evaluation/cases/generate_dataset.py` 依赖 PIL、python-docx、python-pptx、openpyxl、fpdf，不在 `evaluation/README.md` 列出的“仅 Python 3.11+ 与 jsonschema”依赖内；字体硬编码为 `C:\Windows\Fonts\simhei.ttf`，Linux/macOS 或缺少该字体时不可直接复现；`DOC-DOC-001.doc` 并非脚本生成，而需 Word/WPS 手动另存。建议补 `requirements`/锁文件、可配置字体，并记录 DOC 的生成步骤。

5. **Windows 换行与摘要校验陷阱**  
   `cases.json` 中的 SHA-256 对应 Git 原始 LF blob。当前环境 `core.autocrlf=true`，归档导出后的 5 个文本样本（CSV、HTML、TXT、MD、ERR-FAKE）工作区哈希会因 CRLF 与清单不一致；按原始 blob 校验则 19/19 一致。建议在 `.gitattributes` 固定这些样本为 LF，或在验收文档中明确按原始 blob/固定换行校验。

6. **临时文件与证据路径卫生**  
   `evaluation/datasets/~$PPT-PPTX-001.pptx` 是多余的 Office 锁文件，未被 `cases.json` 引用；`ui-h1-acceptance.md` 记录的候选提交是旧 `wsc@1bb16f2`，证据路径仍写本地 worktree `D:\Downloads\ParseDock-wsc`，不适合作为当前主干验收证据。

### 7.4 合并与直接可用性判断

| 问题 | 判断 |
|---|---|
| 是否可以直接 `git merge` 到 `main`？ | **可以**。检查时 `origin/main` 与分支无冲突，改动只在 `evaluation/` 下新增文件。建议先删除 `~$PPT-PPTX-001.pptx` 等临时文件再合并，并保留评测脚本自测结果。 |
| 合并后能否直接跑真实评测，产出可信指标？ | **不能**。分支不含真实解析结果，也没有生成 `evaluation.json` 的数据；当前实际可跑的只有样例自测和全缺结果的空壳输出。需 B/D 将真实发布结果写入 `evaluation/results/`。 |
| 合并后能否直接提供 JUnit/自动化测试保障？ | **不能**。JUnit 只有用例清单文档，`server/src/test`、`tests` 没有实现，CI 也没有评测任务。 |
| 合并后能否当作前端/整体验收通过？ | **不能**。UI 验收仅旧提交的 UI-V08 PASS，其余 7 项 NOT RUN；当前工作台未完成且不在该分支。 |
| 推荐处理方式 | 将其作为“评测规范 + 基线样本/标注 + 离线脚本 + 模板”的资产包合并入库；不要把合并标记为评测/验收完成。后续按“清理临时文件 → 接入真实结果 → 补可执行 JUnit → 在当前提交重跑 UI-H3 → 修正脚本门禁/指标缺口”的顺序收口。 |

---

## 8. 建议的下一步

### P0（影响可交付）

1. **工作台收口**：完成并提交 `web/src/workbench/`，在 `WorkbenchMount` 注入真实 `api` 与基于服务端授权的 `access`；至少实现结果选择驱动原文预览定位、多片段/翻页、bbox 高亮、资产预览/下载与导出，并补 UI-V03/04/07 证据。
2. **后端补齐纵向链路**：优先实现“文件上传/列表/下载 → 创建任务/运行 → 发布结果/版本 → 预览/质量/导出”，再补追溯、回放、恢复、运行配置、handoff 与评测接口；Mock 仅保留在独立开发 Profile。
3. **完成真实联调与验收**：以真实后端和 `contracts` 样例做登录→上传→任务→结果→定位→导出，记录请求号/版本与截图/录像；不再用 Mock 或空结果目录作为通过依据。

### P1（影响正确性与安全）

4. 修复 `formatMetricDelta` 的百分点二次放大，并增加对应单测；在真实评测接口可用后核对 `metric_value`/`delta` 的单位展示。
5. 收紧 `safeNext` 与 `navigate` 的外部跳转边界，补反斜杠/编码/控制字符测试。
6. 建立最小自动化门禁：至少 `tsc --noEmit`、`vite build`、工作台单测和核心页面 E2E；把 UI 验收从人工记录提升为可重复执行。

### P2（质量与体系）

7. 明确组件路线：按规范接入 shadcn/ui 原语与语义 Token，或修订规范正式承认当前自研 class 体系；同步修正文档、统一 Token 后再评 UI-V01。
8. 修复账户菜单/品牌入口的键盘焦点、文档库筛选跨页与进度阶段文案等体验问题；补工作台外页面的测试与 CI。

### 对评测分支的具体动作

9. 先合并资产包（清理 `~$PPT-PPTX-001.pptx`）；将 `evaluation/junit-test-cases.md` 转为可执行 JUnit/集成测试并记录运行结果；由 B/D 产出 `evaluation/results/<case>.json` 后运行真实评测，填写 `regression-report-*.md`；对当前主干提交重新填写 UI-H3 验收，而非沿用旧 `1bb16f2` 记录。

---

## 9. 检查证据与验证记录

### 前端

| 检查 | 命令 / 方法 | 结果 |
|---|---|---|
| 依赖版本 | `npm ls --depth=0`（`web/`） | 见 4.1，安装版本与 lockfile 一致 |
| TypeScript | `npx tsc --noEmit` | 退出码 0 |
| 生产构建 | `npm run build -- --outDir <临时目录>` | 退出码 0；506 modules transformed；仅 `framer-motion` 的第三方 `"use client"` 警告 |
| 工作台单测 | `node --test src/workbench/dev/access.test.mjs` | 3 tests / 3 pass / 0 fail |
| API 契约盘点 | 解析 `contracts/openapi.json` 与 `web/src/api/client.ts` | OpenAPI 45 操作（40 对外 + 5 内部）；客户端覆盖 40 个对外操作；Java 生产实现 8 个端点、Mock 实现 8 个端点 |
| 外部跳转边界 | Node `new URL('/\\evil.example', 'http://127.0.0.1:1986')` | 解析为 `http://evil.example/`，`safeNext` 的判断会放行 |

### 评测分支

| 检查 | 方法 | 结果 |
|---|---|---|
| 分支差异 | `git rev-list --left-right --count origin/main...origin/feature/evaluation-test`、`git diff --stat c2f5593...origin/feature/evaluation-test` | 6 个提交、56 个文件新增、仅 `evaluation/`；落后 `origin/main` 16 个提交，无重叠路径 |
| 合并冲突 | `git merge-tree --write-tree origin/main origin/feature/evaluation-test` | 退出码 0，无冲突 |
| 样本/摘要 | 按 `git show origin/feature/evaluation-test:<path>` 读取原始 blob 计算 SHA-256 | 19/19 与 `cases.json` 一致；标注 19/19 与 case 对应；存在未引用的 `~$PPT-PPTX-001.pptx` |
| 分支脚本 | 在临时解压目录用 `agent/.venv/Scripts/python.exe` 执行 `contracts/check.py`、`evaluation/scripts/validate_ir.py`、`evaluation/scripts/evaluate.py --self-test` | 三个命令退出码均为 0 |
| 空结果真实运行 | `evaluate.py --cases ... --results evaluation/results --out <临时输出>` | 19 例全部 `ERROR`，12 项指标 `null`，顶层仍为 `status=DONE`，退出码 0 |
| JUnit/UI 证据 | 检查分支 tree 及 `ui-h1-acceptance.md` | `server/src/test`、`tests` 无实现；UI-H1 仅 UI-V08 PASS，其余 NOT RUN |

### 未执行项（明确不据此下结论）

- 未启动 Java 服务、MySQL、FastAPI，也未在浏览器中登录走流程；页面能否在真实网络/真实数据下无异常，需要后续联调验证。
- 未对 `origin/feature/evaluation-test` 执行真实 `git merge`（仅用 `git merge-tree` 验证无冲突），未改动工作区分支或远端。
- 临时构建、脚本输出均放在系统临时目录，未覆盖工作区 `web/dist` 或添加临时文件到仓库。
