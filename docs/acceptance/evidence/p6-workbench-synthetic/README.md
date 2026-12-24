# P6 原文对照工作台 · 合成数据快照与前端自查证据

> 本目录只用于记录当前未提交工作区的**前端实现可观察状态**。全部数据来自 `web/src/workbench/dev/` 的合成 fixture、浏览器画布生成的合成 PNG，或 CDP 拦截 `/v1/*` 返回的合成接口响应；**不是真实解析结果，不能替代 UI-V03、UI-V04、UI-V07、H2/H3 真实链路验收**。
>
> **本目录已作为整改前（before）基线保留，不再更新。** 整改后的实现、快照与回归结果见 [../p6-workbench-remediation/README.md](../p6-workbench-remediation/README.md)。

## 批次信息

| 字段 | 内容 |
|---|---|
| 记录日期 | 2026-12-23 |
| 分支 / 基线 | `feat/core-workbench`，HEAD `origin/main@79e3012`，工作区含未提交工作台实现 |
| 数据条件 | `web/src/workbench/dev/` 合成 fixture（请求 `SYN-101`，12 个内容块、2 个资产、5 条质量疑点）；另以 CDP Fetch 拦截合成接口响应验证正式入口挂载 |
| 视口 | 1360×850（主）；另含 1280×800、1920×1080、1060×800（布局检查） |
| 截图生成方式 | Vite 本地开发服务器（临时端口 5199）+ 隔离无头 Chrome 159，通过 CDP 操作真实页面后截图；临时进程与脚本已清理 |
| 集成边界 | 正式入口 `WorkbenchMount` 已渲染 `<Workbench>`，复用 AppShell 68px 顶栏且不套普通 `Content`；后端、`contracts/` 未改动 |

## 快照索引

| 文件 | 场景与可见内容 |
|---|---|
| [00-formal-entry-synthetic-api.png](00-formal-entry-synthetic-api.png) | 正式入口挂载：AppShell（218px 侧栏、68px 顶栏）+ 路由 `/tasks/5/runs/SYN-101/revisions/1` + `<Workbench>`；接口为拦截的合成响应，文件名与版本列表来自宿主探测 |
| [01-blocks-page1.png](01-blocks-page1.png) | 完整权限：53:47 双栏、文档目录、阅读顺序内容块、第 1 页合成原文与 PAGE bbox 高亮 |
| [02-multipart-page2.png](02-multipart-page2.png) | 多片段跨页：内容块 3 切到片段 2，预览加载第 2 页且只保留新页高亮 |
| [03-quality-tab.png](03-quality-tab.png) | 质量复核：得分、检查项、WARN/INFO 疑点、定位按钮与无法定位疑点说明 |
| [04-asset-csv.png](04-asset-csv.png) | 资产复核：内容块 3 CSV 文本预览、下载与回链操作 |
| [05-asset-image.png](05-asset-image.png) | 资产复核：内容块 11 图片预览，左侧同步定位第 2 页锚点 |
| [06-node-text.png](06-node-text.png) | NODE 锚点：原生节点文本预览与对应内容块回链，不伪造页面坐标 |
| [07-grid-text.png](07-grid-text.png) | GRID 锚点：工作表名与单元格范围文本预览及回链 |
| [08-location-only.png](08-location-only.png) | `location` 仅定位视图：只展示脱敏规则码与允许位置，无正文、预览、资产与文件名 |
| [09-denied.png](09-denied.png) | `denied` 无权限视图：不渲染结果区，不请求正文、预览、资产或定位 |
| [10-export-menu.png](10-export-menu.png) | 导出菜单：完整 ZIP、IR JSON、Markdown 正文、资产包、质量报告、运行步骤、Manifest |
| [11-preview-error.png](11-preview-error.png) | 预览失败：页面内错误提示与重试按钮，内容块列表保持可用 |
| [12-1280x800.png](12-1280x800.png) | 1280×800 视口布局 |
| [13-1920x1080.png](13-1920x1080.png) | 1920×1080 视口布局 |

`snapshots.json` 记录生成时间、视口、数据性质、正式入口尺寸核对与截图说明。

## 复现方式

```powershell
cd web
npm run dev
```

打开终端给出的地址下的 `/src/workbench/dev/index.html`，顶部“场景/版本”选择器可切换：正常、无资产与疑点、仅定位、无权限、网络异常、版本不存在、预览失败、导出失败、慢响应、文本片段。该入口只加载合成数据；`web/src/workbench/dev/` 禁止被正式入口引用。

自动化检查（2026-12-23，工作区当前代码）：

```powershell
cd web
npm test
npx tsc --noEmit
npm run build
```

| 检查 | 结果 |
|---|---|
| `npm test` | Vitest 3 个测试文件 35/35 通过；Node `node --test src/workbench/dev/access.test.mjs` 9/9 通过 |
| `npx tsc --noEmit` | 退出码 0 |
| `npm run build` | 退出码 0；Vite 主包约 680 kB 触发 >500 kB 提示（非阻塞） |
| 生产构建隔离 | `dist/` 未命中 `workbench/dev`、`SYN-101`、`星港植物园` 等合成标识 |
| 浏览器交互自查 | 使用合成数据与合成接口替身完成 37 项检查：双向定位、多片段跨页、已知锚点页翻页、缩放/滚动/Tab 保持、资产预览/取消/下载、导出/取消/失败、版本切换、深链接、仅定位与无权限请求边界、减少动态效果、1280×800/1360×850/1920×1080/1060×800 无整页溢出；未保存临时脚本，仅保留本目录快照与上述命令结果文件 |

## 明确的未验收项与阻塞

| 项目 | 状态 / 原因 |
|---|---|
| UI-V03 真实 PDF 定位对齐（100%/150%） | 未执行：D 侧解析 Skill 未合入，无真实发布结果与预览产物；当前只有合成 bbox 与画布文字对齐演示 |
| UI-V04 真实版本切换与并发迟到响应 | 未在真实服务执行；前端 AbortController、版本/请求校验与旧选区清理已有单测与合成交互检查 |
| UI-V07 真实上传→解析→发布→定位→导出 | 未执行：真实链路当前拿不到工作台结果 |
| UI-H2 / UI-H3 及 H2/H3 签收 | 未执行 |
| 总页数 | IR 与结果 DTO 无 `page_count`；只在 PAGE 锚点推导的已知页间翻页，界面标注“已知锚点页 i/k”，不推测总页数 |
| `access` 判定 | 结果接口未返回；宿主以仅所有者可见的 `getRun` 成功确认 `full`，管理员在 403/404 时降级 `location`，其余与无法确认权限时 `denied`；若后端权限语义调整需同步宿主 |
| 文件名 | 仅从所有者 `listFiles` 前 100 条（活跃/归档）补充，未命中时回退“任务 #N” |
| NODE/GRID 图片高亮 | 契约未提供坐标映射；当前以安全文本或资产展示并提供内容块回链，不伪造坐标 |
