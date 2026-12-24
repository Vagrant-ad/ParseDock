# ParseDock 桌面端 UI 验收记录 · UI-H3（最新前端真实服务）

> 依据：`docs/frontend-uiux-spec.md`「可执行验收矩阵」。本文件按 `evaluation/report/ui-acceptance-template.md` 填写，记录最新 `main` 集成后的真实服务验收。**本轮全部 UI-V01~UI-V08 均已执行；结论为不通过：UI-V04 存在 1 项 P0 缺陷（管理员仅定位权限被前端误判为 full 并请求受限正文接口），其余 6 项 P0 与 1 项 P1 通过。**

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | UI-H3（最新前端 + 真实服务全量验收） |
| 日期 | 2026-12-24 |
| 候选提交 | `test/e-junit-45-main` / `7ed0304`（`7ed0304155c764ab6d5233570f0a29422a0195ca`，基于 `main` `8ba8f3f`）；被验前端/工作台为当前 latest main 集成版本，本轮未修改被验业务代码 |
| 被验对象 | C 前端（`web/` 登录/AppShell/公共状态/键盘/动效/静态边界）+ A 工作台（`web/src/workbench` 布局定位、版本与导出） |
| 环境 / 视口 | Windows 11 本地 PC；Chrome 158.0.8127.109（Playwright 驱动系统 Chrome，headless）；Node v22.23.2 / npm 10.9.8；AppShell 视口 1360×850 / 1280×800 / 1920×1080；工作台 1460×850（fit-width=100%，再放大 5 档至 150%） |
| 数据条件 | **真实服务三端**：MySQL 8.4.10 + Java 8080 + Python Agent 8000 + Vite 5173；真实注册/登录、真实 `PDF-DIG-001.pdf` 解析（task 20 / `REQ-MY1C8NMV-0QC7I4Y0LL`）、真实 `POST /v1/runs/{r}/restore` 生成 rev2、真实损坏 Office 文件失败任务（task 22 / `REQ-MY1COIZM-SDQ5OC0LWF`）；非 Mock、非契约样例 |
| 验收人 | E · 宿家铭（A/C 复核：待复核） |
| 证据目录 | `evaluation/report/evidence/ui/ui-h3/`（脚本结果 JSON、截图、运行日志、构建/静态检查日志；脚本位于 E 自建测试目录，不在仓库业务源码内） |
| 测试数据 | 本地测试账号：所有者 `ui_eval_my1c8lbb`、非所有者 `ui_viewer_my1chiqe`、管理员 `e_admin`（本地 bootstrap 创建）；仅本地验证使用 |

## 1. 验收记录

| 编号 | 级别 | 检查项 | 候选提交 | 环境/视口 | 复现步骤 | 预期 | 实际 | 判定 | 证据路径 | 负责人 |
|---|---|---|---|---|---|---|---|---|---|---|
| UI-V01 | P0 | Token 与公共组件 | 7ed0304 | Chrome 158 / 桌面视口 | 登录后进入登录页与 `/new` 新建解析页；读取 `:root` 计算 Token 与登录输入框、主按钮、Card、页标题、标签、字体等计算样式，对照规范第 2 节；检查工作台生产文件对共享基础组件的引用 | 颜色、字号、圆角符合第 2 节；A/C 引用同一基础组件，无独立覆盖 | 规范 22 个 Token 中 21 个名称与值完全一致；唯一名称差异为规范 `--focus-ring`，实现使用 `--ring` 且值同为 `#7299ee`（实测焦点 ring/border=`rgb(114,153,238)`）。登录输入框：radius 7px / 14px / 高 40px；登录主按钮 `#235BCA` 白字 / 7px / 14px / 高 40px；通用 Card radius 12px、padding 22px；页标题 24px/600；标签 14px/500；字体 `Segoe UI / Microsoft YaHei`。工作台生产文件引用共享 `@/components/ui`（Button/Badge/Input），`workbench.css` 无 raw hex。观察：登录面板独立容器圆角 14px，与原型一致 | PASS | `v01-v02-results.json`、`v01-focus-token-note.json`、`v01-login-rendered.png`、`v01-new-page-components.png` | C，A 审核 |
| UI-V02 | P0 | AppShell 尺寸 | 7ed0304 | Chrome 158 / 1360×850、1280×800、1920×1080 | 登录进入主界面，分别在 3 个视口测量展开侧栏、顶栏；点击收起→重新展开并复测；计算主内容与文档 `scrollWidth - clientWidth` | 侧栏展开 218 px、收起 74 px、顶栏 68 px（±1 px）；3 个视口展开/折叠后主页面无横向溢出（`scrollWidth ≤ clientWidth + 1`） | 三个视口展开侧栏均为 218 px、收起 74 px、重新展开 218 px、顶栏 68 px；主内容 `scrollWidth-clientWidth=0`；文档 `scrollWidth-clientWidth=-15`（无横向溢出） | PASS | `v01-v02-results.json`、`v02-{1360x850,1280x800,1920x1080}-{expanded,collapsed}.png` | C |
| UI-V03 | P0 | 工作台布局与定位 | 7ed0304 | Chrome 158 / 1460×850 | 打开真实 `PDF-DIG-001.pdf` rev1 工作台（23 块 / 4 页）；fit-width=100% 后选 block 3，测量高亮框相对 IR PAGE bbox；再点 5 次放大到 150% 复测；翻到第 2 页检查旧高亮是否残留并选 page2 block 7；返回第 1 页复查；右侧结果滚至 650、左侧画布滚至 166 检查独立滚动 | 同一标注块在 100% / 150% 下与实际来源位置对齐；换页不残留旧高亮；左右独立滚动不互相跳动 | 100% 最大偏差 0.0018%，150% 最大偏差 0.0015%，高亮在画布内可见；翻到第 2 页旧选中高亮 hotspot 数 0 且显示“回到第 1 页”；选 page2 block 7 后高亮匹配并切页，返回第 1 页无残留；右侧滚到 650 时左侧 `canvasTop` 仍为 0，左侧滚到 166 时右侧 `tabTop` 仍为 650 | PASS | `v03-results.json`、`v03-100-selected-block3.png`、`v03-150-selected-block3.png`、`v03-page2-no-old-highlight.png`、`v03-page2-selected-block7.png`、`v03-page1-after-back-no-stale-highlight.png`、`v03-independent-scroll.png` | A |
| UI-V04 | P0 | 版本及返回 | 7ed0304 | Chrome 158 / 桌面视口 | ① 所有者登录打开 task 20 rev1，历史切到 rev2，导出 IR JSON 并核对请求 URL、文件名、`request_no`/`rev_no`；② 故障注入：拦截 rev1 的 GET 响应延迟 1500 ms 并把 block1 文本改为 `REV1_STALE_MARKER`，切 rev1 后立刻 Browser Back 回 rev2；③ 非所有者 `ui_viewer_my1chiqe` 打开同一 URL；④ 管理员 `e_admin` 打开同一 URL | 两个版本切换/快速返回时旧请求不覆盖新内容；导出只用当前 `request_no`/`rev_no`；无权正文不发起受限请求；仅定位权限进入仅定位视图 | ① 切到 v2 后导出 URL 为 `/v1/runs/REQ-MY1C8NMV-0QC7I4Y0LL/revisions/2/export?part=ir`，下载 `REQ-MY1C8NMV-0QC7I4Y0LL-rev2-ir.json`（6653 B），JSON 中 `request_no` 一致、`rev_no=2`，菜单与完成提示均显示当前 v2（通过；注：真实 restore 生成的 rev1/rev2 内容相同，见第 3 节）；② 延迟旧响应返回后最终 URL/界面仍为 v2，无 stale marker（通过）；③ 非所有者只发 `GET /v1/runs/{req}`，无 revisions/preview/export/assets 请求，页面显示“无权限 / 无法查看该解析结果”，未泄露正文（通过）；④ **管理员 FAIL**：后端 `GET /v1/runs/{req}` 返回 200 且 `access_level:"location"`、`GET .../location?rev_no=1` 返回 200（`locations:[]`），但前端仅凭 `getRun` 成功就按 full 处理，继续发起 `GET .../revisions/1`（404 `RUN_NOT_FOUND`）与 `GET .../revisions?page=1&size=100`，界面显示“v1 · 当前 / 无法加载解析结果”，未进入“仅定位”视图 | **FAIL** | `v04-results.json`、`v04-summary-corrected.json`、`v04-admin-access-evidence.json`、`v04-admin-access-error.png`、`v04-export-rev2-ir.json`、`v04-export-menu-rev2.png`、`v04-export-done-rev2.png`、`v04-race-back-to-rev2.png`、`v04-other-user-denied.png` | A（初步定位前端 `web/src/workbench/access.ts`，请 C/A 复核） |
| UI-V05 | P0 | 公共状态与键盘 | 7ed0304 | Chrome 158 / 桌面视口 | ① 登录/注册表单空用户名、缺密码、注册两次密码不一致；② 新用户空任务列表与空搜索；③ 拦截 `GET /v1/tasks` 返回 503 后点重试恢复；④ 普通用户访问 `/users`；⑤ 延迟真实 `POST /v1/tasks` 并在提交中再次点击；⑥ 键盘 Enter 打开账户菜单、Esc 关闭；键盘进入账户设置弹窗、Esc 关闭 | 空列表/空搜索/请求失败/表单错误/提交中/无权限均有相符提示；提交中不重复发送；键盘可进菜单/弹窗，Esc 关闭且焦点回触发控件 | 表单三类错误提示正确；空列表/无结果提示正确；503 时显示“请求异常 / 服务暂时不可用 / 重试”，点重试恢复显示真实 1 条；普通用户访问 `/users` 跳回 `/tasks` 并 toast“需要管理员权限。”，不显示用户表；提交中按钮 disabled、`aria-busy=true`，第二次 DOM 点击仍未增加请求，总计仅 1 次 POST 并进入 task 21 / `REQ-MY1CLDYI-5ICDLBV21L`；Enter 打开菜单首项聚焦“账户设置”，Esc 关闭焦点回“账户菜单”；弹窗 Esc 关闭焦点回“账户菜单” | PASS | `v05-results.json`、`v05-form-empty-username.png`、`v05-form-empty-password.png`、`v05-form-password-mismatch.png`、`v05-empty-search.png`、`v05-request-failed-503.png`、`v05-request-retry-recovered.png`、`v05-route-users-forbidden.png`、`v05-submit-pending-disabled.png`、`v05-account-menu-keyboard.png`、`v05-account-dialog-keyboard.png`、`v05-account-dialog-closed-focus-return.png` | C |
| UI-V06 | P1 | Motion 与视觉一致性 | 7ed0304 | Chrome 158 / 桌面视口 | ① 管理员登录后依次打开 `/tasks`、`/docs`、`/evals`、`/ops`、`/users`、`/api`、`/trace`，读取 AppShell 尺寸/溢出/背景/字族字号并截图对比；② 侧栏快速反向切换，采样宽度；③ 打开账户弹窗与退出确认后 Esc 关闭，检查 overlay 与焦点；④ 模拟 `prefers-reduced-motion: reduce`，观察 `scroll-behavior` 与折叠/展开到位耗时 | 同视口/数据/主题下普通页、管理页、工作台风格一致；侧栏连续反向操作无明显跳变，关闭后无残留覆盖层；减少动态时无不必要位移或平滑滚动 | 7 个页面均 `aside=218`、`header=68`、主内容 overflow≤1、body 背景 `rgb(245,247,250)`、字族/字号一致；侧栏快速反向 90 个采样宽度始终在 [74,218] 且最终 74/218；Esc 关闭后剩余 overlay=0，中心 element 回到正文、焦点回“账户菜单”；`reduce` 命中时 `scroll-behavior:auto`，折叠/展开 50 ms 内即达 74/218（无 180 ms 过渡） | PASS | `v06-results.json`、`v06-admin-{tasks,docs,evals,ops,users,api,trace}.png`、`v06-sidebar-after-rapid-toggle.png`、`v06-after-overlay-cleanup.png`、`v06-reduced-motion-{collapsed,expanded}.png` | A/C |
| UI-V07 | P0 | 真实流程 | 7ed0304 | Chrome 158 / 桌面视口 | ① 新用户经 UI 注册/登录 → `/new` 上传真实 `PDF-DIG-001.pdf` → 提交 → 轮询到 DONE → 打开结果 rev1 → 定位、翻页、导出；② 上传损坏 PDF `ERR-CORRUPT-001.pdf`；③ 选择 0 字节 TXT；④ 上传 `broken-for-ui.docx` 触发真实解析失败 → 点击重新解析 | 注册登录→上传有效文件→解析终态→打开实际结果→定位来源→下载核对全链路无断点并记录请求号/版本号；拒收、失败、权限受限路径有明确反馈且不建脏请求 | ① UI 注册 201，上传后 task 20 / `REQ-MY1C8NMV-0QC7I4Y0LL` 到 DONE，结果 rev1 显示 23 块 / 4 页，定位、翻页、导出可用；② 损坏 PDF 被真实预检拒收，显示“已拒收 / 不支持的或损坏的文件格式（UNSUPPORTED_FORMAT）/ 未创建解析请求”，未发 POST；③ 0 字节 TXT 本地拒收“文件为空”，未创建请求；④ 坏 docx 上传后 task 22 / `REQ-MY1COIZM-SDQ5OC0LWF` 真实终态 FAILED、`EXECUTION_FAILED`，显示“解析失败 / 重新解析该任务 / 更换文件新建”，点重新解析跳 `/new?file=22&task=22`。权限受限路径中普通非所有者拒绝 PASS（见 UI-V04）；管理员仅定位路径的缺陷统一记在 UI-V04 | PASS | `ui-h3-run-state.json`、`v07-refusal-failed-results.json`、`v07-tasks-empty-new-user.png`、`v07-new-parse-selected.png`、`v07-progress-running.png`、`v07-progress-done.png`、`v07-result-open.png`、`v07-refusal-corrupt-pdf.png`、`v07-refusal-empty-file.png`、`v07-broken-docx-uploaded.png`、`v07-failed-run-state.png`、`v07-failed-retry-page.png`、`v04-results.json` | A/C/E |
| UI-V08 | P0 | 编译与边界 | 7ed0304 | Windows 11；Node v22.23.2 / npm 10.9.8；`D:\Downloads\ParseDock\web` | ① `npm run build`；② `npm exec -- tsc --noEmit`；③ 源码静态检查凭据、重复 Client、`/internal`/8000、Mock、raw hex；④ 检查生产入口与 `dist` 产物中 dev-only mock 标记 | ①② 退出码均为 0；未提交真实凭据、无重复 Client、无正式业务 Mock、不直连 Python 内部 API | ① 退出码 0（2873 modules，`built in 2.86s`，仅有第三方 `"use client"` 忽略提示与 chunk>500 kB 警告，不影响产物）；② 退出码 0；③ 凭据 0 命中；`fetch/axios/XMLHttpRequest` 仅 `web/src/api/client.ts` 1 文件；`/internal`/8000 0 命中；Mock 命中仅在 `web/src/workbench/dev/main.tsx`（独立开发 harness，非生产入口）；生产入口 `web/index.html`→`/src/main.tsx`，`dist/assets/*.js` 中 dev mock 标记 0 命中；workbench 生产文件引用共享 `@/components/ui`，非 dev workbench 与 `workbench.css` raw hex 0 命中（raw hex 仅在 `web/src/workbench/dev/page.ts`） | PASS | `v08-env.txt`、`v08-build.txt`、`v08-tsc.txt`、`v08-static-checks.txt`、`v08-static-supplement.txt` | A/C（E 执行记录） |

## 2. 缺陷与复测

| 编号 | 关联验收项 | 现象 | 复现步骤 | 影响（P0 阻塞 / P1 体验） | 修复提交 | 复测结论 | 证据路径 |
|---|---|---|---|---|---|---|---|
| UI-H3-D01 | UI-V04（P0） | 管理员打开他人解析结果时，后端 `GET /v1/runs/{req}` 返回 200 且 `access_level:"location"`；前端 `resolveWorkbenchAccess` 仅凭 `getRun` 成功就判为 full，继续请求 `GET .../revisions/1`（404 `RUN_NOT_FOUND`）与 revisions 列表，页面显示“无法加载解析结果”，未进入“仅定位”视图，违反“仅定位权限不得请求正文/资产” | 用管理员 `e_admin` 登录 → 打开 `http://127.0.0.1:5173/tasks/20/runs/REQ-MY1C8NMV-0QC7I4Y0LL/revisions/1?tab=blocks&block=1&part=1` → 观察网络请求与页面文案；同时管理员直接调用 `GET /v1/runs/{req}/location?rev_no=1` 返回 200 `locations:[]`，确认后端仅定位接口可用 | **P0 阻塞**（未授权正文请求 + 仅定位视图不可用） | 未修复（待 A/C） | 待修复后复测 UI-V04 | `v04-admin-access-evidence.json`、`v04-admin-access-error.png`、`v04-results.json`、`evaluation/report/evidence/ui/ui-h3/run-log.txt` |

初步定位（供 A/C 复核，E 未改业务代码）：`web/src/workbench/access.ts` 的 `resolveWorkbenchAccess` 在 `getRun` 成功分支直接返回 `full`，未依据响应中的 `access_level === "location"` 分流到仅定位视图；应由 A/C 确认并修复后交 E 复测。

## 3. 未测项与说明

| 验收项 | 状态 | 未测原因 | 计划补测 |
|---|---|---|---|
| UI-V04 子条件：不同内容两版本切换/快速返回 | 部分覆盖（整体仍 FAIL） | 真实 `POST /v1/runs/{req}/restore` 生成的 rev1/rev2 均为 23 blocks，block1/block7 文本相同，无法通过真实数据构造“同编号不同块”的视觉差异；已用“延迟 1500 ms + 改写响应文本”的故障注入验证旧请求不覆盖新内容，并验证 v2 导出范围 | A/C 修复 UI-H3-D01 后复测 UI-V04；如需真实异内容两版本，另造合法版本数据补强 |
| UI-V01 Token 命名差异 | 观察记录（不判缺陷） | 规范写 `--focus-ring`，实际实现为 `--ring`，实测值同为 `#7299ee` 且焦点边框为 `rgb(114,153,238)` | 建议规范与实现统一命名；A/C 复核确认 |
| UI-V01 登录面板圆角 | 观察记录（不判缺陷） | 登录面板为独立容器，实测圆角 14px（通用 Card 为 12px），与原型一致 | 无需补测，A 复核确认 |
| UI-V08 dev-only Mock | 说明（不判缺陷） | `web/src/workbench/dev/` 存在独立开发 harness 与合成数据，`package.json` 仅测试脚本引用；生产入口 `/src/main.tsx` 未引用，构建产物中 mock 标记 0 命中 | 无需补测；若团队要求彻底移除 dev harness，另由 A/C 决定 |
| 管理员仅定位视图 | FAIL（已记 UI-V04） | 前端将 `getRun` 成功误判为 full，请求受限正文接口并报错，未进入仅定位视图 | A/C 修复 `access.ts` 后复测 |
| 其他 NOT RUN | 0 项 | UI-V01~UI-V08 全部执行；上述仅为子条件覆盖限制与观察记录 | — |

补充说明：

- 原始 `v04-results.json.summary` 中 `raceNoStaleOverwrite`、`otherUserDenied`、`revisionsIdentical` 因脚本等宽字符串/URL 判断与实际相反（实际竞态未覆盖、普通用户被拒、两版内容相同），本报告以原始细节和 `v04-summary-corrected.json` 的复核判读为准，未改动原始采集记录。
- 证据目录中 `v04-admin-location-only.png` 文件名易误解，其内容实际是管理员错误页；本报告统一引用命名准确的 `v04-admin-access-error.png`。
- 本地验收使用的 8000/8080/5173 服务与测试数据库为本机 `deploy/.env` 私有配置（已 gitignore），验收完可停止，不进入提交。

## 4. 结论

- 本轮判定：**不通过**。
- P0 通过数 / 总数：**6 / 7**（UI-V01、UI-V02、UI-V03、UI-V05、UI-V07、UI-V08 PASS；UI-V04 FAIL）；P1 通过数 / 总数：**1 / 1**（UI-V06 PASS）；NOT RUN 数：**0**。
- 阻塞项：**UI-H3-D01（UI-V04，P0）**——管理员仅定位权限被前端误判为 full，进入页面时请求受限正文接口并显示“无法加载解析结果”，未进入仅定位视图；责任归 A/C（工作台访问控制 `access.ts`），修复后需复测 UI-V04。
- 备注：本轮用最新 `main` 真实三端完成全量 UI-H3；真实 PDF 定位对齐、版本导出范围、普通非所有者拒绝、拒收/失败/键盘/动效/静态边界均通过。UI-V04 的“不同内容两真实版本”因子条件限制仅以故障注入验证竞态，A 审核时请一并确认。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（记录人） | 宿家铭 | 不通过（P0 6/7 PASS，UI-V04 FAIL，待 A/C 修复复测） | 2026-12-24 |
| A 审核（签收） | 崔哲超 | 待复核 | — |