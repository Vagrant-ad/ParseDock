# ParseDock 桌面端 UI 全项复测记录（R4 final · 2026-12-24）

> 背景：A 在 `d508b10`、`8766cce` 等提交中重构了前端与工作台。R4 最初只复测了 UI-V04，本记录为在最终 `main` `0714f3e`（本地 E 分支 `d4bb869`，业务代码同 main）上补跑其余全部 UI-H3 项的真实服务验收，按 `docs/frontend-uiux-spec.md` 可执行验收矩阵与 `evaluation/report/ui-h3-acceptance.md` 口径执行。

## 0. 批次信息

| 字段 | 内容 |
|---|---|
| 验收批次 | UI-R4 全项补跑（最终 main 真实服务） |
| 日期 | 2026-12-24 |
| 候选提交 | `origin/main` `0714f3e`（本地 E 分支合并提交 `d4bb869`、文档提交 `72ae8f5`）；被验前端源码即该工作区 |
| 环境 | Windows 11；Chrome 158.0.8127.109（Playwright 驱动，headless）；Node v22.23.2；Vite 5173 + Java 8080 + Agent 8000 + MySQL 8.4.10 真实三端 |
| 测试数据 | 所有者 `ui_eval_my1c8lbb`（task 20 / `REQ-MY1C8NMV-0QC7I4Y0LL`，rev1/rev2）；管理员 `e_admin`；新注册用户 `ui_eval_my1oa66u`（task 127 / `REQ-MY1OA8NB-GGJTMWWCCA`，UI 注册→上传→解析→打开结果全流程）；损坏文件任务 task 126 / `REQ-MY1O9MZX-D2V6ALGRCI` |
| 证据目录 | `evaluation/report/evidence/ui/ui-r4full/`（含各脚本 results JSON、截图、日志与 `e2e/` 子目录）；历史 UI-H3 证据保留在 `ui-h3/`，不覆盖 |
| 说明 | 旧脚本仅把证据目录改为 `ui-r4full` 后复跑，未改业务源码；v03 的 `summary.pageSwitchNoStale` 旧判定因新版交互变化为 false，其余结论按实测结果与截图复核 |

## 1. 验收结果

| 编号 | 级别 | 检查项 | 候选提交 | 实际结果 | 判定 | 证据 |
|---|---|---|---|---|---|---|
| UI-V01 | P0 | Token 与公共组件 | 0714f3e | 22 个 Token 中 21 个完全一致；唯一名称差异仍为规范 `--focus-ring` / 实现 `--ring`，值同为 `#7299ee`（观察项，不判缺陷）；登录输入框、主按钮、Card、标题、标签、字族样式与规范一致；工作台生产文件引用共享 `@/components/ui` | **PASS**（保留原观察项） | `v01-v02-results.json`、`v01-login-rendered.png`、`v01-new-page-components.png` |
| UI-V02 | P0 | AppShell 尺寸 | 0714f3e | 1360×850、1280×800、1920×1080 三个视口：展开侧栏 218、收起 74、重新展开 218、顶栏 68；主内容横向溢出 0，文档 `scrollWidth-clientWidth=-15`（无横向溢出） | **PASS** | `v01-v02-results.json`、`v02-*.png` |
| UI-V03 | P0 | 工作台布局与定位 | 0714f3e | 100% 与 150% 下块 3 高亮相对 IR PAGE bbox 最大绝对偏差 0.0018% / 0.0015%，150% 时仍可见；切到第 2 页后画布无旧高亮框，顶部上下文显示“#3 … 第 1 页 / 回到第 1 页”，选中块 7 后正确切回第 2 页并匹配；左右独立滚动（右滚 650 时左仍 0，左滚 180 时右仍 650）<br>**交互变更**：新版在第 2 页保留块 3 的选中上下文并提供“回到第 1 页”入口，`.wb-hotspot[data-selected=true]` 仍为 1，旧脚本“换页后选中数必须为 0”的布尔值因此为 false；截图画布无残留高亮。建议 A 确认是否接受该交互变更 | **PASS（功能与视觉无残留；交互口径变更需 A 知悉）** | `v03-results.json`、`v03-100-selected-block3.png`、`v03-150-selected-block3.png`、`v03-page2-no-old-highlight.png`、`v03-page2-selected-block7.png`、`v03-page1-after-back-no-stale-highlight.png`、`v03-independent-scroll.png` |
| UI-V04 | P0 | 版本及返回 | 0714f3e | 所有者 rev1→rev2 切换、导出 IR JSON（`rev_no=2`）正确；延迟旧响应竞态无 stale、最终仍 rev2；普通非所有者被拒且无受限请求、无正文泄露；管理员仅请求 `GET /v1/runs/{req}` 与 `/location?rev_no=1`，进入“仅定位 / 仅定位视图”，无受限请求无正文泄露，UI-H3-D01 已修复 | **PASS** | `../ui-r4/v04-results.json`、`../ui-r4/v04-summary-corrected.json`、截图与 `v04-export-rev2-ir.json` |
| UI-V05 | P0 | 公共状态与键盘 | 0714f3e | 登录表单空用户名/空密码提示、注册两次密码不一致提示正确；空搜索提示正确；`GET /v1/tasks` 503 显示“请求异常/服务暂时不可用/重试”并可恢复；普通用户访问 `/users` 跳回 `/tasks` 并 toast“需要管理员权限。”、不显示用户表；延迟提交期间按钮 disabled、`aria-busy=true`，二次点击不重复发 POST（总 1 次，task 125 / `REQ-MY1O8J9J-SNT8I1ISZF`）；Enter 打开账户菜单聚焦“账户设置”、Esc 关闭焦点回“账户菜单”；焦点进账户设置弹窗、Esc 关闭焦点回“账户菜单” | **PASS** | `v05-results.json`、`v05-*.png`、`e2e/v05-*.png`、`e2e/run-log.txt` |
| UI-V06 | P1 | Motion 与视觉一致性 | 0714f3e | 管理员访问 `/tasks`、`/docs`、`/evals`、`/ops`、`/users`、`/api`、`/trace`：各页 `aside=218`、`header=68`、`mainOverflow=0`、body 背景 `rgb(245,247,250)`、字族与 14px 字号一致；侧栏快速反向 94 次采样宽度始终在 [74,218]，最终 74/218；账户弹窗+退出确认 Esc 关闭后剩余 overlay 0、中心回到正文、焦点回“账户菜单”；`prefers-reduced-motion: reduce` 下 `scroll-behavior=auto`，折叠/展开 50ms 内到位 | **PASS** | `v06-results.json`、`v06-admin-*.png`、`v06-*.png` |
| UI-V07 | P0 | 真实流程 | 0714f3e | ① 新用户 `ui_eval_my1oa66u` 经 UI 注册 201 → `/tasks` 空列表 → `/new` 选择真实 `PDF-DIG-001.pdf` → 提交解析 → 轮询到 DONE → 打开结果 rev1（真实 25 块/4 页，正文显示正常，见 `e2e/v07-result-open.png`）；② 损坏 PDF 被真实预检拒收，显示“已拒收/UNSUPPORTED_FORMAT”，未发 `POST /v1/tasks`（createCount=0）；③ 0 字节 TXT 本地拒收“文件为空”，未创建请求；④ 坏 DOCX 上传通过预检后真实解析 FAILED（task 126 / `REQ-MY1O9MZX-D2V6ALGRCI`，`EXECUTION_FAILED`），显示“解析失败”、重新解析按钮跳 `/new?file=126&task=126`、更换文件新建入口存在 | **PASS** | `e2e/run-log.txt`、`v07-refusal-failed-results.json`、`e2e/v07-*.png`、`v07-*.png` |
| UI-V08 | P0 | 编译与边界 | 0714f3e | `npm run build` 退出 0（Vite 5.82s，仅 chunk>500kB 警告）；`npm exec -- tsc --noEmit` 退出 0；源码凭据扫描 0 命中；`fetch/axios/XMLHttpRequest` 仅 `web/src/api/client.ts` 1 文件；`/internal`、`:8000` 0 命中；Mock 命中仅在 `web/src/workbench/dev/` 开发 harness，生产入口 `/src/main.tsx` 与构建产物中 dev mock 0 命中；`web/src/workbench` 生产文件与 `workbench.css` 无 raw hex | **PASS** | `v08-build.txt`、`v08-tsc.txt`、`v08-static-checks.txt` |

## 2. 观察项与范围说明

- **V01 Token 命名**：规范 `--focus-ring` 与实现 `--ring` 名称不同但值同为 `#7299ee`，沿用 UI-H3 观察结论，不判缺陷。
- **V03 交互变更**：新版工作台翻页后保留选中块上下文并显示“回到第 1 页”，画布无旧高亮；旧 UI-H3 的“换页必须清空选中”字面口径已不适用。若 A 要求严格保持“翻页即清空选中”，需 A/C 调整或确认接受新交互。
- **V04 真实异内容版本**：真实 restore 生成的 rev1/rev2 仍为相同内容，异内容版本竞态由故障注入验证（沿用 R3/R4 口径）。
- 本轮 UI 全项均基于最终 `0714f3e` 前端源码与真实三端环境重新执行，未使用旧 `7ed0304` 结果替代；截图与 JSON 均位于 `ui-r4full/` 与 `ui-r4/`。

## 3. 结论

- UI-V01~UI-V08 全部 **PASS**（其中 V03 存在已注明的交互变更，建议 A 知悉/确认；其余无阻塞缺陷）。
- UI-H3 的 P0 缺陷 `UI-H3-D01` 已由 A 在 `4c857b5` 修复，R4 最终复测 PASS。

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| E 验收（记录人） | 宿家铭 | 通过（UI-V01~V08 全项 PASS；V03 交互变更已注记） | 2026-12-24 |
| A 审核（签收） | 崔哲超 | 待复核 | 2026-12-24 |