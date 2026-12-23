# ParseDock 桌面端 UI 验收记录 · UI-H1（首轮）

> 依据：`docs/frontend-uiux-spec.md`「可执行验收矩阵」。本文件按 `evaluation/report/ui-acceptance-template.md` 填写，记录 UI-H1 首轮可执行项的结果。**本轮只完成了不依赖后端的 UI-V08；其余项为 NOT RUN（不算 PASS）。**

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | UI-H1（首轮，仅编译与静态边界） |
| 日期 | 2026-12-22 |
| 候选提交 | `wsc` 分支 `1bb16f2`（`feat(web): 补齐 C 端前端实现与返工项`） |
| 被验对象 | C 前端（`web/`） |
| 环境 / 视口 | Windows 11 本地 PC；Node v22.23.2 / npm 10.9.8（README 规划 Node 24，本机版本较低但构建与类型检查均通过，如实记录）；本轮未进入浏览器视口渲染验收 |
| 数据条件 | **未启动后端**（B 的 server 未交付，Java 8080 不存在）；本轮仅做 CLI 构建、类型检查与源码静态检查 |
| 验收人 | E · 宿家铭（A/C 复核：待复核） |
| 证据目录 | `evaluation/report/evidence/ui/ui-h1/`（`env.txt`、`ui-v08-build.txt`、`ui-v08-tsc.txt`） |
| 隔离方式 | `git worktree add --detach D:\Downloads\ParseDock-wsc origin/wsc` 独立检出 `wsc@1bb16f2`；未修改任何被跟踪文件（`git status` 干净），`node_modules/`、`dist/` 被 `.gitignore` 忽略；未触碰 `feature/evaluation-test` 工作区 |

## 1. 验收记录

| 编号 | 级别 | 检查项 | 候选提交 | 环境/视口 | 复现步骤 | 预期 | 实际 | 判定 | 证据路径 | 负责人 |
|---|---|---|---|---|---|---|---|---|---|---|
| UI-V01 | P0 | Token 与公共组件 | wsc@1bb16f2 | — | 需要渲染登录后页面检查按钮/输入框/卡片/标签与第 2 节是否一致 | 颜色、字号、圆角符合第 2 节；A/C 引用同一基础组件 | 未执行：未启动后端，登录不可用，无法进入主界面 | NOT RUN | — | C，A 审核 |
| UI-V02 | P0 | AppShell 尺寸 | wsc@1bb16f2 | — | 浏览器读取计算尺寸（1360×850 / 1280×800 / 1920×1080） | 侧栏 218/74 px、顶栏 68 px（±1 px）；展开/折叠后 scrollWidth ≤ clientWidth+1 | 未执行：需登录进入 AppShell，当前无后端 | NOT RUN | — | C |
| UI-V03 | P0 | 工作台布局与定位 | wsc@1bb16f2 | — | 真实 PDF 选同一标注块，100%/150% 对齐检查 | 位置对齐、换页无旧高亮、左右独立滚动 | 未执行：属 H2/H3 项，依赖 A 的工作台与真实解析结果 | NOT RUN | — | A |
| UI-V04 | P0 | 版本及返回 | wsc@1bb16f2 | — | 两个版本切换/快速返回、导出范围、无权正文请求 | 旧请求不覆盖新内容；导出只用当前 request_no/rev_no | 未执行：属 H3 项，依赖真实版本数据 | NOT RUN | — | A |
| UI-V05 | P0 | 公共状态与键盘 | wsc@1bb16f2 | — | 触发空列表/空搜索/请求失败/表单错误/提交中/无权限并测键盘与 Esc | 提示与状态相符、提交中不重发、焦点返回 | 未执行：需运行页面并配合后端/可控请求状态 | NOT RUN | — | C |
| UI-V06 | P1 | Motion 与视觉一致性 | wsc@1bb16f2 | — | 同视口对比普通页/管理页/工作台；模拟 prefers-reduced-motion | 侧栏无跳变、无残留覆盖层、减少动态时无必要位移 | 未执行：需浏览器操作与录像证据 | NOT RUN | — | A/C |
| UI-V07 | P0 | 真实流程 | wsc@1bb16f2 | — | 注册登录→上传→解析终态→打开结果→定位→下载核对；另测拒收/失败/权限路径 | 全链路无断点，记录请求号与版本号，Mock 不可替代 | 未执行：属 H3 项，依赖 B 后端 + D 解析 + A 集成部署 | NOT RUN | — | A/C/E |
| UI-V08 | P0 | 编译与边界 | wsc@1bb16f2 | Windows 11；Node v22.23.2 / npm 10.9.8；`D:\Downloads\ParseDock-wsc\web` | ① `npm ci` → ② `npm run build` → ③ `npm exec -- tsc --noEmit` → ④ 源码静态检查（见下方明细） | ②③ 退出码均为 0；未提交真实凭据；无重复 Client；无正式业务 Mock；不直连 Python 内部 API | ② 退出码 **0**（506 modules transformed，`✓ built in 2.45s`，产物 `dist/index.html`、`dist/assets/*`；仅 `node_modules/framer-motion` 的 `"use client"` 被忽略的第三方打包警告，不影响结果）；③ 退出码 **0**（无输出）；④ 静态检查全部通过（0 命中），详见明细 | **PASS** | `evaluation/report/evidence/ui/ui-h1/ui-v08-build.txt`、`ui-v08-tsc.txt`、`env.txt` | A/C（E 执行记录） |

### UI-V08 静态边界明细（工作树 `wsc@1bb16f2`，检查 `web/src` 与 `web/vite.config.ts`）

| 检查项 | 方法 | 结果 |
|---|---|---|
| 依赖安装与构建 | `cd web; npm ci; npm run build` | `npm ci` 成功（added 44 packages）；`npm run build` 退出码 0；`dist/` 生成（index.html 0.75 kB、CSS 16.43 kB、JS 429.71 kB + 分包） |
| TypeScript 检查 | `npm exec -- tsc --noEmit` | 退出码 0，无类型错误 |
| 未提交真实凭据 | `git grep -n -I -E "secret\|api[_-]?key\|Bearer [A-Za-z0-9]\|password\s*[:=]\s*['\"]\|token\s*[:=]\s*['\"]" -- web/src web/*.ts web/*.json web/index.html` | 0 命中；`password` 仅出现在 `AuthPage.tsx` 的表单状态/输入框与 `types/api.ts` 的 `Credentials` 类型中；`localStorage` 仅存侧栏折叠偏好 `parsedock.slim`（Shell.tsx:66,81），无凭据持久化 |
| 无重复 API Client | `git grep -l -E "fetch\(\|axios\|XMLHttpRequest" -- web/src` | 仅 1 个文件：`web/src/api/client.ts` |
| 无正式业务 Mock | `git grep -n -i -E "mock\|demo\|示例账户\|演示账户" -- web/src` | 0 命中（`api/examples.ts` 仅放契约示例常量，未当作业务数据源被 Mock 化使用） |
| 不直连 Python 内部 API | `git grep -n -E "/internal\|:8000\|localhost:8000\|127\.0\.0\.1:8000" -- web/` | 0 命中；`vite.config.ts` 仅代理 `/v1` → `http://127.0.0.1:8080`（Java 业务服务），未代理 `/internal` |
| 工作区未受污染 | `git -C D:\Downloads\ParseDock-wsc status --short` | 空（无被跟踪文件改动；`node_modules/`、`dist/` 在 `.gitignore` 中） |

## 2. 缺陷与复测

| 编号 | 关联验收项 | 现象 | 复现步骤 | 影响（P0 阻塞 / P1 体验） | 修复提交 | 复测结论 | 证据路径 |
|---|---|---|---|---|---|---|---|
| — | — | 本轮无失败项；仅有 `framer-motion` 的 `"use client"` 打包警告（第三方依赖产生，不影响退出码和产物） | `npm run build` | 非缺陷（提示） | — | — | `ui-v08-build.txt` |

## 3. 未测项与说明

| 验收项 | 状态 | 未测原因 | 计划补测 |
|---|---|---|---|
| UI-V01 | NOT RUN | 需渲染页面；登录依赖 B 的 `/v1/register`、`/v1/login` 等接口，当前无后端 | B 后端（或 Mock）就绪后补 UI-H1 / H3 |
| UI-V02 | NOT RUN | 需登录进入 AppShell 后在浏览器读取元素计算尺寸；当前无后端 | B 后端就绪后用浏览器 DevTools 在 1360×850 / 1280×800 / 1920×1080 测量 |
| UI-V03 | NOT RUN | 依赖 A 的 `web/src/workbench` 工作台与真实 PDF 解析结果 | H2 / H3 |
| UI-V04 | NOT RUN | 依赖真实版本/请求数据与工作台 | H3 |
| UI-V05 | NOT RUN | 需运行页面并制造空/错/提交中等状态 | B 后端（或 Mock）就绪后补 |
| UI-V06 | NOT RUN | 需浏览器人工操作/录像判定（P1） | H3（A/C 判定） |
| UI-V07 | NOT RUN | 依赖 B 后端 + D 解析 + A 集成部署的真实链路 | H3 |

## 4. 结论

- 本轮判定：**未完成 UI-H1 全部验收**（仅 UI-V08 一项 PASS，其余 7 项 NOT RUN）。按规范 NOT RUN 不算 PASS，不能当作 H1 UI 通过。
- P0 通过数 / 总数：1 / 7（UI-V08 PASS；UI-V01、02、03、04、05、07 NOT RUN）；P1 通过数 / 总数：0 / 1（UI-V06 NOT RUN）；NOT RUN 数：7。
- 阻塞项：UI-V01 / UI-V02 / UI-V05 / UI-V06 的渲染类检查需 B 的 server 启动后才能登录进入；UI-V03 / UI-V04 / UI-V07 属 H2/H3。
- 备注：本轮验证了 C 前端 `wsc@1bb16f2` 在 Node v22.23.2 下可安装依赖、可构建、可通过类型检查，且无凭据泄露、无重复 Client、无业务 Mock、无直连 `/internal`。环境与 README 规划的 Node 24 有差异，如实记录；A 集成机复验时以 A 的环境为准。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（记录人） | 宿家铭 | UI-V08 PASS；其余 NOT RUN，待补测 | 2026-12-22 |
| A 审核（签收） | 崔哲超 | 待复核 | — |