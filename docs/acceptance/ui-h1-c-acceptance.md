# ParseDock 桌面端 UI 验收记录 · UI-H1（C 端自查）

> 依据：`docs/frontend-uiux-spec.md`「可执行验收矩阵」。本轮只覆盖 C 端负责的 `web/` 公共框架、公共组件与页面（不含 `web/src/workbench/`），数据条件为本地 Mock/契约样例，**不能替代 UI-H3 真实服务验收**。E 端已有总表 `evaluation/report/ui-h1-acceptance.md`，本文件作为 C 端补充交接记录，不重复建立总报告。

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | UI-H1（C 端公共框架、组件与页面自查） |
| 日期 | 2026-12-23 |
| 候选提交 | `c47d09c`（`feature/frontend`）基础上本次 C 端工作区改动：`web/src/api/client.ts`、`web/src/components/Dialog.tsx`、`web/src/components/Shell.tsx`、`web/src/style.css`；记录与证据目录为 `docs/acceptance/`（改动尚未提交） |
| 被验对象 | C 前端 `web/`（不含 `web/src/workbench/`） |
| 环境 / 视口 | Windows 11 本地 PC；Node v22.23.2 / npm 10.9.8；Microsoft Edge（headless，Playwright-core）；1360×850、1280×800、1920×1080 |
| 数据条件 | 本地 Python Mock（`127.0.0.1:8080`）+ Vite（`127.0.0.1:5173`）；使用 Mock 测试账户与契约样例；本地 `server/` 已拉取到 B 的 `c47d09c`，但本机默认 JDK 14 与 B 要求的 Java 21 不匹配，未启动真实后端/MySQL/Agent，不将 Mock 结果当作真实联调 |
| 验收人 | C 端自查；A 审核、E 复核待定 |
| 证据目录 | `docs/acceptance/evidence/ui-h1-c/` |

## 1. 验收记录

| 编号 | 级别 | 检查项 | 候选提交 | 环境/视口 | 复现步骤 | 预期 | 实际 | 判定 | 证据路径 | 负责人 |
|---|---|---|---|---|---|---|---|---|---|---|
| UI-V01 | P0 | Token 与公共组件 | `c47d09c` + 本次工作区改动 | Windows 11 / 1360×850 | 登录 Mock 管理员，打开 `/tasks`、`/new`、`/users`，用 Playwright 读取 `getComputedStyle` 与几何尺寸，检查按钮、输入框、卡片、标签、标题、对话框 | 颜色、字号、圆角符合第 2 节；公共组件统一复用，无单页主题覆盖；A/C 同一套 Token | 实测：body 背景 `rgb(245,247,250)`、文字 `rgb(23,38,61)`、字体 `Segoe UI/Microsoft YaHei 14px`；侧栏白底 `#DFE5EE` 边、宽 218；顶栏白底 `#DFE5EE` 边、高 68；内容区 `max-width 1380px`、内边距 `28px 32px 48px`；主按钮 `#235BCA`、白字、7px 圆角、`min-height 36px`（内容区实测 38.4px，侧栏 CTA 44.4px）；卡片白底、`#DFE5EE` 边、12px 圆角、22px 内边距；状态标签 9999px 圆角、12px；输入框 7px 圆角、`#D4DEEA` 边；对话框 14px 圆角、500px 宽；h1 24px/600。公共样式集中在 `web/src/style.css` 与 `components/`；A 工作台尚未交付，跨方复用待 H2/H3 复核 | **PASS（C 端）** | `docs/acceptance/evidence/ui-h1-c/viewport-selfcheck.json`（`style`）、`selfcheck.log` | C，A 审核待定 |
| UI-V02 | P0 | AppShell 尺寸 | `c47d09c` + 本次工作区改动 | Windows 11 / 1360×850、1280×800、1920×1080 | 每个视口登录后依次打开 `/tasks`、`/docs`、`/new`、`/api`、`/trace`、`/ops`、`/evals`、`/users`、`/workbench`、结果占位路由，在侧栏展开与折叠两种状态下读取侧栏/顶栏尺寸以及 document、body、`#app`、`main` 的 `scrollWidth/clientWidth` | 侧栏展开 218 px、收起 74 px、顶栏 68 px（±1）；各视口展开/折叠后主页面 `scrollWidth ≤ clientWidth + 1 px` | 三个视口侧栏均实测展开 218px、折叠 74px，顶栏均 68px；10 条路由 × 2 状态均无横向溢出：1360×850 文档 1360/1360、主区 1142/1142；1280×800 文档 1280/1280、主区 1062/1062；1920×1080 文档 1920/1920、主区 1702/1702（前者为 scrollWidth，后者为 clientWidth） | **PASS** | `docs/acceptance/evidence/ui-h1-c/viewport-selfcheck.json`（`viewports`）、`selfcheck.log`、`1360x850-*.png`、`1280x800-*.png`、`1920x1080-*.png` | C |
| UI-V03 | P0 | 工作台布局与定位 | `c47d09c` | — | 在真实 PDF 中选同一标注块，100% 和 150% 缩放下核对来源位置、换页清理与左右独立滚动 | 位置对齐、换页无旧高亮、左右独立滚动 | 未执行：`web/src/workbench/` 仅有 `.gitkeep`，结果路由仍为占位挂载；无真实 PDF 解析结果 | NOT RUN | — | A |
| UI-V04 | P0 | 版本及返回 | `c47d09c` | — | 两个版本同编号不同块切换/快速返回、导出范围与无权正文请求检查 | 旧请求不覆盖新内容；导出只用当前 `request_no/rev_no`；无权不发起受限请求 | 未执行：依赖 A 的工作台与真实版本数据 | NOT RUN | — | A |
| UI-V05 | P0 | 公共状态与键盘 | `c47d09c` + 本次工作区改动 | Windows 11 / 1360×850（Mock） | 运行 `rework.mjs`、`interactions.mjs` 与 `selfcheck.mjs`：空筛选、请求失败/重试、文件拒收、表单错误、提交中禁用、非管理员拦截、401 过期跳转、模拟 403 `FORBIDDEN` 清理；键盘 Enter 打开账户菜单、Esc 关闭菜单与账户信息对话框并检查焦点返还；注入 `403 CSRF_INVALID` 检查自动刷新令牌并仅重试一次 | 空态/错误/权限提示与状态相符；提交中不重复发送；键盘可进入菜单/弹窗，Esc 关闭并返回触发控件焦点；CSRF 失效可恢复且不误触发 403 清理 | 回归脚本全部断言通过（`REWORK_VERIFICATION_PASSED`、`ALL_INTERACTIONS_PASSED`）：空筛选可重置、503 重试、拒收保持禁用、表单校验、非管理员隐藏管理入口、401 跳登录、403 `FORBIDDEN` 清理受限数据并返回任务页；账户菜单 Esc 与账户信息对话框 Esc 均关闭，焦点回到账户菜单按钮；`CSRF_INVALID` 首次 403 后刷新 `/v1/csrf` 并以新令牌重试成功，持续失败时仅重试 1 次并抛出 403 `CSRF_INVALID`，未触发 `parsedock:forbidden`。B 后端 `SecurityErrorWriter` 确认权限类 403 为 `FORBIDDEN`、CSRF 类为 `CSRF_INVALID`，前端分支已对齐 | **PASS（Mock / H1）** | `docs/acceptance/evidence/ui-h1-c/regression-rework.log`、`regression-interactions.log`、`selfcheck.log`、`state-*.png` | C |
| UI-V06 | P1 | Motion 与视觉一致性 | `c47d09c` + 本次工作区改动 | — | 同视口对比普通页、管理页、工作台；模拟 `prefers-reduced-motion: reduce` 并录像/人工判定 | 侧栏反向操作无跳变、无残留覆盖层、减少动态时无不必要位移 | 未执行：A 工作台未交付，且规范要求浏览器录像/人工操作判定；本轮仅确认 CSS `prefers-reduced-motion` 规则存在，不作 PASS 结论 | NOT RUN | — | A/C |
| UI-V07 | P0 | 真实流程 | `c47d09c` | — | 注册登录 → 上传 → 解析终态 → 打开真实结果 → 定位来源 → 下载核对，并测拒收/失败/权限受限 | 全链路无断点并记录请求号/版本号；Mock 不可替代 | 未执行：真实 B 服务/MySQL/Agent 未启动，A 工作台仍为占位；本轮仅完成 Mock 契约样例回归 | NOT RUN | — | A/C/E |
| UI-V08 | P0 | 编译与边界 | `c47d09c` + 本次工作区改动 | Windows 11；Node v22.23.2 / npm 10.9.8；`D:\2026实训\ParseDock\web` | `npm run build` → `npm exec -- tsc --noEmit`；静态检查凭据、重复 API Client、正式 Mock、Python 内部 API | 构建与类型检查退出码均为 0；无真实凭据、无重复 Client、无正式业务 Mock、不直连内部 API | `npm run build` 退出码 0（506 modules transformed，`vite build` 成功；仅有 `framer-motion` 的第三方 `"use client"` 打包警告）；`npm exec -- tsc --noEmit` 退出码 0；静态检查：凭据模式 0 命中，`fetch/axios/XMLHttpRequest` 仅 `web/src/api/client.ts` 1 个文件，mock/demo 关键词 0 命中，`/internal`/8000 直连 0 命中 | **PASS** | `docs/acceptance/evidence/ui-h1-c/ui-v08-build.txt`、`ui-v08-tsc.txt`、`ui-v08-boundary.txt`、`env.txt` | C |

## 2. 缺陷与复测

| 编号 | 关联验收项 | 现象 | 复现步骤 | 影响（P0 阻塞 / P1 体验） | 修复提交 | 复测结论 | 证据路径 |
|---|---|---|---|---|---|---|---|
| C-H1-01 | UI-V05 | 变更请求遇到 `403 CSRF_INVALID` 时只抛出错误，不刷新令牌也不重试，登录/登出后令牌轮换场景可能失败 | Mock 注入首次 `403 CSRF_INVALID` 后执行用户启用请求 | P0 | 工作区 `web/src/api/client.ts`（未提交） | PASS：首次 403 后 GET `/v1/csrf` 取新令牌并仅重试一次；持续失败时重试 1 次后抛出 `CSRF_INVALID`，未误触发 403 清理事件 | `selfcheck.log`、`viewport-selfcheck.json`（`csrf`） |
| C-H1-02 | UI-V05 | 账户菜单打开账户信息对话框后按 Esc 关闭，焦点未返回触发按钮 | Playwright 键盘打开菜单 → 账户信息 → Esc | P1（键盘可用性） | 工作区 `web/src/components/Dialog.tsx`、`web/src/components/Shell.tsx`（未提交） | PASS：菜单 Esc 与对话框 Esc 关闭后焦点均回到 `aria-label="账户菜单"` 按钮 | `selfcheck.log`、`viewport-selfcheck.json`（`keyboard`） |
| C-H1-03 | UI-V01 | 状态标签圆角 20px 未采用规范 9999px；Tailwind Preflight 将 h1 字重重置为 400，低于规范主标题 600–700 | 读取 `.tag` 与 `h1` 的 computed style | P1（视觉规范） | 工作区 `web/src/style.css`（未提交） | PASS：标签圆角实测 9999px，h1 24px/600；三视口截图已更新 | `selfcheck.log`、`viewport-selfcheck.json`（`style`） |

## 3. 未测项与说明

| 验收项 | 状态 | 未测原因 | 计划补测 |
|---|---|---|---|
| UI-V03 | NOT RUN | A 的 `web/src/workbench/` 仅有 `.gitkeep`，无真实 PDF/定位能力 | A 交付工作台后按 UI-H2/H3 验收 |
| UI-V04 | NOT RUN | 依赖 A 工作台、真实版本数据与导出链路 | H3 |
| UI-V06 | NOT RUN | 需 A 工作台同视口对比及浏览器录像/人工判定（P1） | H3 由 A/C 复核 |
| UI-V07 | NOT RUN | 真实 B 服务/MySQL/Agent 与 A 工作台未就绪；Mock 不可替代 | H3 使用真实服务验收 |

## 4. 结论

- 本轮判定：C 端 UI-H1 Mock 自查完成，C 端可测 P0 项 UI-V01、UI-V02、UI-V05、UI-V08 为 PASS；A 负责的 UI-V03、UI-V04、UI-V07 与 P1 UI-V06 为 NOT RUN。**不能视为 UI-H1/UI-H3 整体签收通过**。
- P0 通过数 / 总数：4 / 7（C 端可测项 4 / 4 PASS；A 工作台与真实链路 3 项 NOT RUN）；P1 通过数 / 总数：0 / 1（UI-V06 NOT RUN）；NOT RUN 数：4。
- 阻塞项：A 的真实工作台（`web/src/workbench/`）、B 真实服务/数据库/Agent 启动与真实登录/上传/解析链路。
- 备注：B 的权限错误码已与前端对齐（`FORBIDDEN` 权限拒绝、`CSRF_INVALID` CSRF 失败）；本轮新增 CSRF 刷新重试、对话框焦点返还、标签圆角与标题字重修正，改动尚未提交。Mock 数据与测试账户来自临时验证脚本，未写入仓库正式代码。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| C 端自查（记录人） | 王晟池 | C 端可测 P0 项 PASS；A/真实链路项 NOT RUN | 2026-12-23 |
| E 复核（验收） | 宿家铭 | 待复核 | — |
| A 审核（签收） | 崔哲超 | 待复核 | — |