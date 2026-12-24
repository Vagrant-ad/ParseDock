# P6 原文对照工作台 · 整改验收证据

> 本目录记录 2026-12-23 工作台全面整改后的可观察快照、回归日志与残余阻塞。全部数据来自 `web/src/workbench/dev/` 合成 fixture、浏览器画布合成 PNG，或 CDP 拦截 `/v1/*` 返回的合成接口响应；**属于前端实现自查，不是真实后端/PDF/DOCX/XLSX 联调验收，不能作为 UI-V03、UI-V04、UI-V07、H2/H3 通过依据**。

## 1. 批次与范围

| 字段 | 内容 |
|---|---|
| 整改日期 | 2026-12-23 |
| 分支 / 基线 | `feat/core-workbench`，HEAD `origin/main@79e3012`；工作区未提交，未修改后端与 `contracts/` |
| 数据条件 | 合成 fixture（PDF 类样本 `SYN-101`、工作表样本 `SYN-201`、宽表格 `SYN-202`、缺失锚点/长文档变体）；正式入口截图使用 CDP Fetch 拦截返回的合成 API 响应 |
| 视口 | 1360×850（主要）；1280×800、1920×1080（含 AppShell 侧栏展开 218px / 折叠 74px）；1060×800（窄主区自查） |
| 整改前快照 | [../p6-workbench-synthetic/README.md](../p6-workbench-synthetic/README.md)（14 张，保留为 before 基线） |
| 整改后快照 | 本目录 `after-*.png`、`*-formal-*.png`（共 30+ 张） |
| 回归测试 | `web/src/workbench/model.test.ts`、`web/src/workbench/dev/access.test.mjs`、`web/src/router.test.ts`、`web/src/utils/format.test.ts` |
| 浏览器自查日志 | `logs/browser-{a,b,c,d,mount}.log` 与对应 `verify-*.json` |

## 2. 整改前后对照

| 主题 | 整改前（`p6-workbench-synthetic`） | 整改后（本目录） |
|---|---|---|
| 默认布局与标题栏 | `01-blocks-page1.png`：70px 标题栏，固定 53:47，不能拖动/最大化 | `after-01-blocks-page1.png`、`01-formal-full-1360-expanded.png`：60px 紧凑标题栏，可拖动 9px 分隔线、键盘调整、双击/按钮复位、单栏最大化、专注视图；默认仍为 53:47 |
| 主区空间与侧栏 | `00-formal-entry-synthetic-api.png`：仅展开侧栏 | `02-formal-1280-expanded.png`、`04-formal-1280-collapsed.png`、`03-formal-1920-expanded.png`、`05-formal-1920-collapsed.png`、`06-formal-focus-1360.png`：1280/1360/1920 展开/折叠与专注视图均无溢出 |
| 翻页与复核对象 | `02-multipart-page2.png`：翻页通过改选区实现 | `after-02-browse-page2-selection-kept.png`：翻到第 2 页时选中块与 URL 不变，无旧页残留高亮，可回到选中页；“已知锚点页 i/k”与文档总页数区分 |
| 片段与定位 | `02-multipart-page2.png`、`06-node-text.png`：片段控制只在选区底部 | `after-03-multipart-block3.png`、`after-04-fit-page.png`、`after-05-outline.png`、`after-12-missing-anchor.png`：内容块内直接切换片段、可折叠大纲突出当前章节、适应宽度/适应页面/缩放/复位与 100% 原图尺寸说明、定位框显示/隐藏 |
| 结果区 | `01-blocks-page1.png`：所有块统一粗体列表，无搜索/筛选，置信度<1 一律琥珀色 | `after-01-blocks-page1.png`：粘性搜索+类型+疑点状态筛选，标题/正文/表格/图片/公式分型展示，置信度中性、疑点徽标仅来自 quality 规则，复制与文本选择 |
| 质量页 | `03-quality-tab.png`：82% 与“预警 1 处”混排，全量彩色卡片 | `after-06-quality.png`：质量得分/检查范围/预警单元/疑点数量分栏，WARN 2 / INFO 3，严重程度与关键词筛选，中文层级卡片保留规则码与原因 |
| 资产 | `04-asset-csv.png`：纯文本 CSV，预览被资产列表推到底部；`05-asset-image.png`：图片资产显示整页截图，与来源不符 | `after-07-asset-csv-table.png`：左列表+右详情双栏，CSV 结构化表格/原始文本切换与下载；`after-08-asset-image.png`、`after-09-asset-image-dialog.png`：图片资产与页面图表同源，缩放、大图对话框；`after-10-asset-formula.png`：公式资产文本；`after-12-missing-anchor.png`：无锚点仍可预览/下载，仅禁用回链并说明 |
| 导出 | `10-export-menu.png`：7 项平铺，无范围/格式说明 | `after-11-export-menu.png`：按“复核交付/结构化数据”分组，标明格式、扩展名、范围、请求号与版本 |
| 版本与异常 | `11-preview-error.png`、`08-location-only.png`、`09-denied.png`：错误与权限页较简略 | `after-16-version-menu.png`、`after-17-version-list-error.png`、`after-18-preview-error.png`、`after-19-export-error.png`、`after-20-location-only.png`、`after-21-denied.png`：版本加载/失败重试/当前历史分组、具体对象与恢复操作、返回任务列表与重新检查权限 |
| 特殊样本 | 无独立样本，GRID 混在 PDF 块中 | `after-13-sheet-preview.png`（工作表 GRID 文本降级）、`after-14-wide-table.png`（24 列×80 行宽表）、`after-15-long-doc.png`（60 块长文档+长文件名） |

### 正式入口快照（AppShell + WorkbenchMount + 真实 `api`，接口为合成拦截响应）

| 文件 | 说明 |
|---|---|
| `01-formal-full-1360-expanded.png` | 1360×850，侧栏 218、顶栏 68、工作台 782、53:47、文件名来自所有者列表 |
| `02-formal-1280-expanded.png` / `04-formal-1280-collapsed.png` | 1280×800 侧栏展开/折叠，折叠后 74px，预览按新宽度重新适应 |
| `03-formal-1920-expanded.png` / `05-formal-1920-collapsed.png` | 1920×1080 侧栏展开/折叠 |
| `06-formal-focus-1360.png` | 专注视图覆盖侧栏，仍保留 68px AppShell 顶栏 |
| `07-formal-long-filename.png` | 长文件名截断且标题栏/页面无溢出 |
| `08-formal-admin-location.png` | 管理员非所有者降级 `location`，只请求 `getRun` 与 `location` |
| `09-formal-denied.png` | 普通用户非所有者 `denied`，只探测 `getRun` 并提供返回任务列表 |

## 3. 已完成整改项

1. **布局与效率**：60px 紧凑文件栏、53:47 可拖动分隔线（指针/键盘/双击复位）、单栏最大化、专注视图、AppShell 侧栏展开/折叠适配、左右独立滚动与固定工具栏/Tab、宽屏文本最大阅读行长 760px。
2. **预览状态分离**：浏览页 `currentPage` 与复核选区/片段分离；已知锚点页与真实总页数区分；翻页不改变选区、右侧不联动滚动、URL 不变；选中块/片段改变时预览跟随来源页，定位后自动滚动到高亮。
3. **缩放与坐标**：图片百分比相对原图原始像素尺寸，文本相对 100% 基准阅读布局；适应宽度/适应页面/加减/复位；ResizeObserver 在分隔线拖动、侧栏折叠、视口变化后重算；百分比热点在任意缩放/栏宽下与 bbox 对齐（误差 < 0.02px 级测试断言）。
4. **定位表现**：非选中 bbox 轻量轮廓、选中 bbox 主色高亮；全部定位框可显示/隐藏；缺失锚点/无坐标说明原因不猜测。
5. **结果与质量**：搜索、类型筛选、疑点状态筛选、严重程度/关键词筛选、复制、文本可选、复制态反馈；折叠大纲与当前章节；类型差异化展示；置信度中性显示，预警仅来自 quality 规则；得分/检查范围/预警单元/疑点数量分别说明；疑点逐条定位与查看资产；不可定位原因说明。
6. **资产与导出**：左资产列表/右详情预览；正文卡片“查看表格/图片/公式”直达；CSV/TSV 结构化表格与原始文本切换、粘性表头、宽表双向滚动、行数上限提示；图片缩放与大图对话框（Esc/焦点返回）；缺失锚点仍可预览/下载；导出分组、范围/格式/请求版本、取消/重试/失败/命名保持。
7. **版本与异常**：历史版本加载中/失败/重试、当前/历史分组与日期、切换后路由与 URL 清空旧选区并取消旧请求；加载骨架、空态、预览/资产/导出失败、网络异常、版本不存在、仅定位（百分比+归一化坐标+返回路径）、无权限（请求/版本/返回路径）、网络异常授权重试。
8. **合成样本整改**：页面绘制直接读取 fixture 的 PAGE bbox；表格 CSV、第 1 页表格、第 2 页续表一致（新增 SG-2A）；图片资产与页面区域共用同一校准曲线绘制函数（不再复用整页截图）；新增公式资产与页面公式一致；新增工作表、宽表格、缺失锚点、长文档场景；`model.test.ts` 校验这些对应关系。

## 4. 验证结果（2026-12-23 最终代码）

| 命令 / 检查 | 结果 |
|---|---|
| `npm test` | Vitest 3 个测试文件 **46/46** 通过（`model.test.ts` 25 项）；Node `access.test.mjs` **9/9** 通过 |
| `npx tsc --noEmit` | 退出码 0 |
| `npm run build` | 退出码 0；主 JS 727.92 kB / gzip 227.98 kB（Vite >500 kB 提示，非阻塞） |
| 构建隔离 | `dist/` 未命中 `星港植物园`、`SYN-101`、`samplePage`、`workbench/dev` 等合成标识 |
| 浏览器回归（临时 CDP 脚本，日志在 `logs/`） | **39 项通过**：a 组布局/翻页分离/缩放坐标/分隔线/专注 7 项；b 组大纲/搜索筛选复制/质量/资产/缺失锚点/工作表宽表/长文档/版本 8 项；c 组权限/错误/导出/文本降级/慢响应取消/深链接 9 项；d 组自动滚动/空态/资产失败/版本加载/宽表文本 5 项；mount 组正式入口/响应式/版本/权限/长文件名 10 项 |
| 截图视觉检查 | 30+ 张快照均已人工查看，修正了首次绘制区域为空、`PRE` 宽表换行、资产图片与来源不一致等问题 |

## 5. 未执行 / 被阻塞项（不得视为通过）

| 验收项 | 状态 | 原因 / 后续 |
|---|---|---|
| UI-V03 真实 PDF 定位对齐（100%/150%） | **NOT RUN** | D 侧解析 Skill 未合入，无真实发布 PDF 与预览产物；本轮仅用合成 bbox 与合成页面验证坐标换算与缩放 |
| UI-V04 真实版本并发/返回 | **NOT RUN（真实服务）** | 真实版本数据未打通；前端取消、错版拒绝与快速连续选择已由单测/合成交互覆盖 |
| UI-V07 真实上传→解析→发布→定位→导出 | **NOT RUN** | 真实链路当前拿不到工作台结果；截图与测试使用合成 fixture/接口替身 |
| UI-H2 / UI-H3 签收 | **NOT RUN** | 同上；本轮只提交前端整改自查证据 |
| 真实 PDF / DOCX / XLSX 专项验收 | **未执行** | 需后端条件具备后，用真实文件逐一核对预览、锚点、资产、质量与导出 |

## 6. 后端 / 契约依赖清单（需后端或契约负责人确认）

1. **真实预览与总页数**：IR 与结果 DTO 无 `page_count`。当前翻页仅限 PAGE 锚点推导的已知页并在 UI 明示；若需完整页码范围/“共 N 页”，需后端或契约补充文档总页数及预览页可用性信息。
2. **真实解析 Skill 与发布链路**：需 D 侧解析 Skill 合入并由 Java 校验发布真实候选包（PDF/DOCX/XLSX），提供真实 IR、安全预览 PNG/文本、资产文件与质量报告，才能执行 UI-V03/04/07 与 H2/H3。
3. **预览与资产格式**：`/preview` 返回 PNG 或 UTF-8 文本；NODE/GRID 若返回图片，契约未提供图像坐标/缩放对应关系，前端无法高亮，仅能回链内容块。若需图片级定位，需要后端明确像素与锚点映射。
4. **NODE/GRID 语义**：当前对文本降级保留行列并横向滚动；若后端可提供结构化 GRID 数据或 NODE 文本，由前端展示，需确认字段契约。
5. **权限上下文**：`access` 未由结果 API 返回，宿主按 `getRun` 所有者语义判定 `full`/管理员 403/404 降级 `location`/其余 `denied`。如需非所有者或管理员获得更多权限，需要服务端明确授权接口/字段，前端不自行放行。
6. **质量规则中文说明与口径**：当前保留原始 `rule_code`、`severity`、`reason`、`rule_ver` 与 `quality_score`、`checked`、`warned`、`unit` 字段并在 UI 区分含义；规则码中文名称/得分口径（如得分为何与 warned 不成简单反比）需后端或质量规则提供方可安全翻译。
7. **文件名与 MIME**：工作台文件名来自所有者 `listFiles` 前 100 条（活跃/归档）；资产下载名按 `asset.path` basename 生成，若后端 `Content-Disposition` 文件名与 path 不同需确认。真实文件 MIME 决定页面内预览/仅下载降级。
8. **真实接口错误码**：当前按 0/401/403/404/409/503 映射可读错误并保留重试；如后端新增错误码或局部降级语义，需要同步映射。

## 7. 复现方式

```powershell
cd web
npm run dev
```

打开终端地址下的 `/src/workbench/dev/index.html`，使用顶部场景/版本选择器切换 15 个合成场景；`web/src/workbench/dev/` 禁止被正式入口引用。

```powershell
cd web
npm test
npx tsc --noEmit
npm run build
```

自动化回归结果见 `verification.txt` 与 `logs/`；截图生成使用隔离无头 Chrome + 临时 Vite 端口，临时进程与脚本已清理。
