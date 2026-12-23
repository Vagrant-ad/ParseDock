# ParseDock 桌面端 UI 验收记录 · UI-H1（C 端自查）

> 依据：`docs/frontend-uiux-spec.md`「可执行验收矩阵」。本轮只覆盖 C 端负责的 `web/` 公共框架、公共组件与页面（不含 `web/src/workbench/`），数据条件为本地 Mock/契约样例，**不能替代 UI-H3 真实服务验收**。E 端已有总表 `evaluation/report/ui-h1-acceptance.md`，本文件作为 C 端补充交接记录，不重复建立总报告。

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | UI-H1（C 端公共框架、组件与页面自查；含 shadcn/ui 迁移及安全修复复核） |
| 日期 | 2026-12-23 |
| 候选提交 | `82c898e`（`feature/frontend`，含 shadcn/ui 组件基座与页面迁移）+ 本次工作区改动：`web/src/utils/format.ts`、`web/src/pages/AuthPage.tsx`、`web/src/router.tsx`、`web/package.json`、`web/package-lock.json`、`web/src/**/*.test.*`、`docs/frontend-uiux-spec.md` 及本验收记录；改动尚未提交 |
| 被验对象 | C 前端 `web/`（不含 `web/src/workbench/`）；当前组件基座为 shadcn/ui + Radix + Tailwind CSS 4 + Lucide + Motion |
| 环境 / 视口 | Windows 11；Node v24.22.1 / npm 11.19.1；Microsoft Edge headless + Playwright-core；1360×850、1280×800、1920×1080；另在 `prefers-reduced-motion: reduce` 下打开主要页面 |
| 数据条件 | 本地 Mock（`127.0.0.1:8080` 路由拦截）+ Vite（`127.0.0.1:5173`）；仓库已包含 B 的 `server/` 源码，IDEA 运行配置为 Spring Boot `ParseDockApplication` + `openjdk-23`；本轮未启动真实 MySQL/Agent，不以 Mock 结果代替真实联调 |
| 验收人 | C 端自查；A 审核、E 复核待定 |
| 证据目录 | `docs/acceptance/evidence/ui-h1-c/`；本轮新增 `shadcn/` 截图与回归日志、`ui-v08-test.txt` |

## 1. 验收记录

| 编号 | 级别 | 检查项 | 候选提交 | 环境/视口 | 复现步骤 | 预期 | 实际 | 判定 | 证据路径 | 负责人 |
|---|---|---|---|---|---|---|---|---|---|---|
| UI-V01 | P0 | Token 与公共组件 | `82c898e` + 本次工作区改动 | Windows 11 / 1360×850 | 登录 Mock 管理员，打开 `/tasks`、`/docs`、`/new`、`/users`、`/evals`，检查公共组件与 Token；浏览器读取主按钮计算样式并截图 | 颜色、字号、圆角符合第 2 节；公共组件统一复用，无单页主题覆盖；A/C 同一套 Token | Token 定义于 `web/src/style.css`（主色 `#235BCA`、背景 `#F5F7FA`、正文 `#17263D`、边线 `#DFE5EE`；控件/提示/卡片/对话框圆角 7/8/12/14px）；浏览器验证 shadcn Button 的 `data-slot`、主按钮背景 `rgb(35,91,202)`、7px 圆角；Card/Dialog/AlertDialog/DropdownMenu/Tabs/Table/Select/Progress/Badge/Alert 均来自 `web/src/components/ui/` 或公共组合组件；旧自研通用控件样式已清理；标题实测 24px/600。A 工作台尚未交付，跨方复用待 H2/H3 | **PASS（C 端）** | `docs/acceptance/evidence/ui-h1-c/shadcn/tasks.png`、`users.png`、`evals.png`、`profile-dialog.png`、`verification-core.log` | C，A 审核待定 |
| UI-V02 | P0 | AppShell 尺寸 | `82c898e` + 本次工作区改动 | Windows 11 / 1360×850、1280×800、1920×1080 | 登录后打开主要页面，读取侧栏/顶栏尺寸及 document、main 的 `scrollWidth/clientWidth`；在侧栏展开与折叠状态检查布局 | 侧栏展开 218 px、收起 74 px、顶栏 68 px（±1）；各视口无页面级横向溢出 | 侧栏/顶栏尺寸规则保持 218/74/68，沿用既有 `viewport-selfcheck.json` 实测；本次迁移后在 1280×800、1920×1080 打开 `/tasks`、`/docs`、`/users`、`/new`、`/ops`，`document` 与 `main` 横向溢出均为 0，并刷新 1280/1920 截图 | **PASS** | `docs/acceptance/evidence/ui-h1-c/viewport-selfcheck.json`、`shadcn/verification-responsive.log`、`shadcn/1280x800-*.png`、`shadcn/1920x1080-*.png` | C |
| UI-V03 | P0 | 工作台布局与定位 | `82c898e` + 本次工作区改动 | — | 在真实 PDF 中选同一标注块，100% 和 150% 缩放下核对来源位置、换页清理与左右独立滚动 | 位置对齐、换页无旧高亮、左右独立滚动 | 未执行：`web/src/workbench/` 仅有 `.gitkeep`，结果路由仍为占位挂载；无真实 PDF 解析结果 | NOT RUN | — | A |
| UI-V04 | P0 | 版本及返回 | `82c898e` + 本次工作区改动 | — | 两个版本同编号不同块切换/快速返回、导出范围与无权正文请求检查 | 旧请求不覆盖新内容；导出只用当前 `request_no/rev_no`；无权不发起受限请求 | 未执行：依赖 A 的工作台与真实版本数据 | NOT RUN | — | A |
| UI-V05 | P0 | 公共状态与键盘 | `82c898e` + 本次工作区改动 | Windows 11 / 1360×850（Mock） | 上一轮 CSRF/401/403 与状态回归记录保留；本轮使用无头 Edge 复核账户菜单 Esc、账户信息 Dialog Esc 焦点返回、归档确认 AlertDialog 取消、Select 状态筛选、Tabs 切换、接口 Tab URL 同步及主要页面渲染 | 空态/错误/权限提示与状态相符；提交中不重复发送；键盘可进入菜单/弹窗，Esc 关闭并返回触发控件焦点；筛选与 Tab 不改变原业务请求语义 | 既有 CSRF/401/403 回归证据（`regression-rework.log`、`regression-interactions.log`、`selfcheck.log`）保留；本轮迁移后核心交互 14/14 断言通过、页面渲染 12/12 断言通过：Select 选择失败发送 `status=FAILED`；账户菜单与 Dialog 关闭后焦点回到“账户菜单”按钮；AlertDialog 取消后关闭；Tabs 切换触发对应请求/URL；无控制台异常 | **PASS（Mock / H1）** | `docs/acceptance/evidence/ui-h1-c/shadcn/verification-core.log`、`verification-pages.log`、`account-menu.png`、`profile-dialog.png`、`archive-confirm.png`；上一轮回归日志 | C |
| UI-V06 | P1 | Motion 与视觉一致性 | `82c898e` + 本次工作区改动 | — | 同视口对比普通页、管理页、工作台；模拟 `prefers-reduced-motion: reduce` 并录像/人工判定 | 侧栏反向操作无跳变、无残留覆盖层、减少动态时无不必要位移 | 未执行完整录像/人工视觉对比；仅在 `prefers-reduced-motion: reduce` 下打开主要页面确认可渲染、无横向溢出，不作 PASS 结论 | NOT RUN | `shadcn/verification-responsive.log` | A/C |
| UI-V07 | P0 | 真实流程 | `82c898e` + 本次工作区改动 | — | 注册登录 → 上传 → 解析终态 → 打开真实结果 → 定位来源 → 下载核对，并测拒收/失败/权限受限 | 全链路无断点并记录请求号/版本号；Mock 不可替代 | 未执行：真实 B 服务/MySQL/Agent 未启动，A 工作台仍为占位；本轮仅完成 Mock 契约样例回归 | NOT RUN | — | A/C/E |
| UI-V08 | P0 | 编译与边界 | `82c898e` + 本次工作区改动 | Windows 11；Node v24.22.1 / npm 11.19.1；`D:\2026实训\ParseDock\web` | `npm test`、`npm exec -- tsc --noEmit`、`npm run build`；静态检查凭据、重复 API Client、正式 Mock、Python 内部 API | 单测、类型检查与构建退出码均为 0；无真实凭据、无重复 Client、无正式业务 Mock、不直连内部 API | `npm test`：2 个测试文件、21 个用例全部通过（Vitest 5.1.2）；`npm exec -- tsc --noEmit` 退出码 0；`npm run build` 退出码 0（2863 modules；主 JS 636.32 kB / gzip 203.01 kB；仅有第三方 `"use client"` 与 chunk >500 kB 警告）；`fetch/axios/XMLHttpRequest` 仍仅在 `web/src/api/client.ts`，内网 API 直连 0 命中 | **PASS** | `docs/acceptance/evidence/ui-h1-c/ui-v08-test.txt`、`ui-v08-build.txt`、`ui-v08-tsc.txt`、`ui-v08-boundary.txt`、`env.txt` | C |

## 2. 缺陷与复测

| 编号 | 关联验收项 | 现象 | 复现步骤 | 影响（P0 阻塞 / P1 体验） | 修复提交 | 复测结论 | 证据路径 |
|---|---|---|---|---|---|---|---|
| C-H1-01 | UI-V05 | 变更请求遇到 `403 CSRF_INVALID` 时只抛出错误，不刷新令牌也不重试，登录/登出后令牌轮换场景可能失败 | Mock 注入首次 `403 CSRF_INVALID` 后执行用户启用请求 | P0 | `82c898e`（`web/src/api/client.ts`） | PASS：首次 403 后 GET `/v1/csrf` 取新令牌并仅重试一次；持续失败时重试 1 次后抛出 `CSRF_INVALID`，未误触发 403 清理事件 | `selfcheck.log`、`viewport-selfcheck.json`（`csrf`） |
| C-H1-02 | UI-V05 | 账户菜单打开账户信息对话框后按 Esc 关闭，焦点未返回触发按钮 | Playwright 键盘打开菜单 → 账户信息 → Esc | P1（键盘可用性） | `82c898e`（`Dialog.tsx` 改为 Radix Dialog，`components/layout/AppShell.tsx` 使用 DropdownMenu） | PASS：迁移后复测菜单 Esc 与对话框 Esc 关闭后焦点均回到 `aria-label="账户菜单"` 按钮 | `shadcn/verification-core.log`、`account-menu.png`、`profile-dialog.png` |
| C-H1-03 | UI-V01 | 状态标签圆角 20px 未采用规范 9999px；Tailwind Preflight 将 h1 字重重置为 400，低于规范主标题 600–700 | 读取状态标签与 h1 的 computed style | P1（视觉规范） | `82c898e`（状态标签统一由 shadcn Badge 实现，`style.css` 保留标题字重基线） | PASS：状态标签使用 Badge 的 `rounded-full`；主标题 24px/600 | `shadcn/users.png`、`shadcn/verification-core.log` |
| C-H1-04 | UI-V08（单测补充） | `formatMetricDelta` 对 `RATIO` 的 delta 在 `abs(delta) <= 1` 时再次乘 100，`0.5` 被错误显示为 `+50.00 个百分点` | 调用 `formatMetricDelta(0.5, "RATIO")` | P1（评测差值展示正确性） | 本次工作区 `web/src/utils/format.ts`，新增 `web/src/utils/format.test.ts` | PASS：`0.5` 显示 `+0.50 个百分点`；`-0.5`、`1.25`、`0`、`null`、`NaN`、秒数场景均通过单测 | `ui-v08-test.txt` |
| C-H1-05 | UI-V08（安全 / 单测补充） | `safeNext` 只检查前导 `/`，未拒绝反斜杠、控制字符及解析后外站 origin，`/\evil.example`、`/%5Cevil.example` 等可能造成外部跳转 | 直接调用 `safeNext` 或打开带恶意 `next` 参数的登录地址 | P0（安全 / 外部跳转） | 本次工作区 `web/src/pages/AuthPage.tsx`、`web/src/router.tsx`，新增 `web/src/router.test.ts` | PASS：拒绝反斜杠及编码形式、C0/C1 控制字符、`//`、编码双斜杠、外站 origin、登录/注册页和外部绝对地址；保留合法站内路径与查询参数；21 个单测全部通过；`navigate` 不再执行跨域 `location.assign` | `ui-v08-test.txt` |

## 3. 未测项与说明

| 验收项 | 状态 | 未测原因 | 计划补测 |
|---|---|---|---|
| UI-V03 | NOT RUN | A 的 `web/src/workbench/` 仅有 `.gitkeep`，无真实 PDF/定位能力 | A 交付工作台后按 UI-H2/H3 验收 |
| UI-V04 | NOT RUN | 依赖 A 工作台、真实版本数据与导出链路 | H3 |
| UI-V06 | NOT RUN | 需 A 工作台同视口对比及浏览器录像/人工判定（P1）；本轮只验证了 reduced-motion 下页面可加载 | H3 由 A/C 复核 |
| UI-V07 | NOT RUN | 真实 B 服务/MySQL/Agent 与 A 工作台未就绪；Mock 不可替代 | H3 使用真实服务验收 |

> 说明：UI-V05 中的完整 CSRF/401/403 注入与状态回归沿用上一轮 C 端记录；本轮迁移后未重跑该注入脚本，但复核了公共组件交互、焦点返回与全部页面渲染，并新增 `safeNext` 安全边界单测。

## 4. 结论

- 本轮判定：C 端 UI-H1 Mock 自查完成，C 端可测 P0 项 UI-V01、UI-V02、UI-V05、UI-V08 为 PASS；A 负责的 UI-V03、UI-V04、UI-V07 与 P1 UI-V06 为 NOT RUN。**不能视为 UI-H1/UI-H3 整体签收通过**。
- P0 通过数 / 总数：4 / 7（C 端可测项 4 / 4 PASS；A 工作台与真实链路 3 项 NOT RUN）；P1 通过数 / 总数：0 / 1（UI-V06 NOT RUN）；NOT RUN 数：4。
- 阻塞项：A 的真实工作台（`web/src/workbench/`）、B 真实服务/数据库/Agent 启动与真实登录/上传/解析链路。
- 备注：`82c898e` 已包含 shadcn/ui 组件基座、页面迁移、CSRF 刷新重试、对话框焦点返还与 Token/标题样式修正；本次工作区在此基础上新增 `formatMetricDelta` 修复、`safeNext` 安全校验、Vitest 单测与验收文档同步，改动尚未提交。Mock 数据与测试账户来自临时验证脚本，未写入仓库正式代码。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| C 端自查（记录人） | 王晟池 | C 端可测 P0 项 PASS；A/真实链路项 NOT RUN | 2026-12-23 |
| E 复核（验收） | 宿家铭 | 待复核 | — |
| A 审核（签收） | 崔哲超 | 待复核 | — |
