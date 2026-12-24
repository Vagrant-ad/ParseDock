# 后端返工修复清单（工作台前置条件）

> 审查基线：`origin/main` @ `79e3012`（含 M4–M10）。  
> 范围：工作台前端依赖的结果、预览、资产、导出、定位与授权前置条件。  
> 说明：Java 后端 `mvnw.cmd -q -DskipTests compile` 通过；当前 `server/src/test` 仍只有 `.gitkeep`。

## P0 · 阻塞真实联调

- [ ] **P0-1 修复 GRID 预览与契约不一致**
  - 位置：`server/src/main/java/org/parsedock/result/service/ResultPreviewService.java`
  - 现象：IR 的 GRID 锚点和 OpenAPI 预览参数都不要求 `sheet_name`，但后端 `target()` 强制 `sheet_name` 非空，`gridPreview()` 直接 `sheetName.equals(...)`；合法但无工作表名的 GRID 锚点请求返回 `400 INVALID_PREVIEW_TARGET`。
  - 修复：按契约支持 `cell_range` 单独定位（无 `sheet_name` 时匹配无工作表名的 GRID 锚点；有 `sheet_name` 时精确匹配），或经 A 确认后同步修改 IR/OpenAPI 并给历史数据补字段；不能只改后端校验而不同步契约。
  - 验收：无 `sheet_name` 的 GRID 锚点请求返回 200；带 `sheet_name` 正常返回；缺失/冲突的目标返回 400；增加对应单测。

- [ ] **P0-2 接入真实 ParsingSkills 并产出真实候选包/预览**
  - 位置：`agent/skills/`、`agent/app/main.py`、候选包发布链路
  - 现象：`agent/skills/` 只有 `.gitkeep`；默认 `create_app()` 未注入 `skills`/`executor`，真实 `/internal/v1/probe`、`/internal/v1/runs` 会返回 503，仓库本身产不出真实候选包、`previews/*.png` 和已发布结果。现有预览测试使用 MockSkills 伪造 `previews/1.png`。
  - 修复：由 A/D 提供可部署的真实 `ParsingSkills` 实现并注入应用工厂或独立启动模块；确保候选包至少能产出安全的 PNG（或契约约定的 UTF-8 文本）预览及真实资产/IR。
  - 验收：真实 PDF 经上传→任务→发布达到 `DONE/WARNED`；`GET /v1/runs/{r}/revisions/{v}` 返回合法 IR；`GET /preview` 返回与预期锚点对应的 PNG/文本；工作台不再依赖 Mock 数据。

- [ ] **P0-3 补齐后端可执行自动化测试**
  - 位置：`server/src/test/`
  - 现象：目前只有 `.gitkeep`；M4–M10 的结果、预览、资产、导出、定位、权限、回放恢复、评测均无 JUnit 测试，无法用命令验证行为。
  - 修复：优先覆盖 M7 结果链路和权限：
    - 结果/版本/质量查询与 IR 字段契约校验；
    - owner 全量读取，非 owner USER 和 ADMIN 对正文/资产/导出返回 404/403 且不泄露字节；
    - `/location` owner/ADMIN 可读、普通他人不可读；
    - 预览 PAGE/NODE/GRID（含无 `sheet_name`）与损坏对象返回 503；
    - 导出 `zip/ir/body/assets/quality/steps/manifest` 的清单摘要与文件完整性；
    - 跨版本资产/质量隔离。
  - 验收：`.\server\mvnw.cmd -f server/pom.xml test` 可在隔离测试库运行并全部通过，测试结果进入 CI 或验收证据。

## P1 · 影响工作台完整功能与联调确定性

- [ ] **P1-1 统一预览文件格式约定**
  - 位置：`CandidateBundleReader.validatePreview`、`ResultPreviewService.previewMediaType`、工作台 `Preview`
  - 现象：候选包允许 `previews/*.png/jpg/jpeg/webp/txt`，后端预览服务只识别 `.png` 和 `.txt`，前端工作台也只解码 PNG/UTF-8 文本；JPEG/WebP 会被静默降级为文本，PNG 命名不匹配时也会降级为文本。
  - 修复：二选一并写入契约/发布校验：
    1. 简化约定：候选包只接受 `.png` 与 `.txt`，发布时拒绝其他图片格式；或
    2. 后端将 JPEG/WebP 安全转换为 PNG，并同步前端解码能力。
  - 同时固化预览文件命名（当前支持 `1`、`page-1`、`page_1`、`p1` 这些 stem），发布时拒绝无法映射的命名。
  - 验收：发布非法预览格式/命名被拒绝；合法 PNG 预览在 PAGE 请求返回 `image/png`，绝不静默返回错误内容。

- [ ] **P1-2 提供明确的访问权限上下文**
  - 位置：`ResultAccessService`、`RunResponse` 或新增工作台授权接口（需 A 审核契约）
  - 现象：工作台前端接收 `access: full | location | denied`；后端目前没有统一返回该语义。非 owner 的 ADMIN 请求正文得到 404，请求 `/location` 得到 200；宿主只能额外查询任务归属或试探接口，容易在仅定位权限下先发起受限请求。
  - 修复：在 Run/Revision 元数据中返回 `access`，或新增只读访问判定接口（如 `GET /v1/runs/{r}/access`），明确 owner、ADMIN、他人和未发布版本的语义；同时补权限测试。
  - 验收：工作台在发起正文/资产请求前即可拿到 `full/location/denied`；仅定位权限不会调用正文、资产或导出接口。

- [ ] **P1-3 补齐总页数来源**
  - 位置：IR/Revision 响应或预览接口元数据（需 A 审核契约）
  - 现象：契约和 IR 都没有总页数字段；工作台只能从已有锚点推断最大页号，空白页或未生成块会漏页，无法稳定实现上一页/下一页。
  - 修复：在 Revision/IR 增加 `page_count`（或预览元数据返回总页数）并在发布阶段校验；非分页文档明确为 `null`。
  - 验收：真实 4 页/100 页 PDF 返回值与实际页数一致；工作台上下页边界可验证。

## P2 · 确认项（非阻塞）

- [ ] **P2-1 资产预览方式确认**
  - `ResultAssetService` 当前 `ResultDownload.inline=false`，资产响应是 `Content-Disposition: attachment`。如果工作台通过 `fetch` 取 Blob 再预览可正常使用；若前端直接用 `<img src>` 加载，需要增加 inline 模式或明确统一走 Blob 下载。请与工作台实现确认后统一。

## 回归验收命令

```powershell
cd server
.\mvnw.cmd -q -DskipTests compile
.\mvnw.cmd test
```

完成 P0-1～P0-3 前，不建议把该后端链路标记为“工作台可真实联调”。完成全部 P0/P1 后，再用真实账号走：

`上传真实 PDF → 任务到达终态 → 打开固定版本的 IR → 预览 PAGE/NODE/GRID → 下载资产 → 导出 ZIP → 切换版本 → 权限受限访问`
