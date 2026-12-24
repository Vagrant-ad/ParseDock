import { describe, expect, it } from "vitest";
import {
  adjacentBlockNo,
  anchorDetailLabel,
  assetDisplayName,
  assetDownloadName,
  assetErrorMessage,
  assetPreviewPlan,
  assetSelection,
  bboxRect,
  blockIssueSeverity,
  buildWorkbenchSearch,
  clampNumber,
  decodePreviewBlob,
  defaultSelection,
  detectDelimitedText,
  delimiterForAsset,
  entriesForQuery,
  EXPORT_GROUPS,
  EXPORT_PARTS,
  exportErrorMessage,
  exportFileName,
  filterBlocks,
  filterIssues,
  findSelection,
  fitImageZoom,
  IMAGE_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  issueProblem,
  issueSelection,
  issuesByBlock,
  knownPageNumbers,
  locationErrorMessage,
  nextWarnSelection,
  normalizeSelection,
  outlineInfo,
  pageEntries,
  pageNavigation,
  parseDelimitedText,
  parseWorkbenchSearch,
  previewErrorMessage,
  previewKey,
  previewQueryKey,
  previewQueryProblem,
  queryForAnchor,
  relatedEntries,
  selectionOnPage,
  sortedBlocks,
  sourceLabel,
  TEXT_MAX_WIDTH,
  textBaseWidth,
  TEXT_MAX_ZOOM,
  TEXT_MIN_ZOOM,
} from "./model";
import type { IR } from "./types";
import {
  buildWideCsv,
  fixture,
  FORMULA_CAPTION,
  FORMULA_TEXT,
  formulaFileText,
  longDocumentFixture,
  missingAnchorFixture,
  paragraphs,
  sheetCsv,
  sheetFixture,
  tableCsv,
  tablePage1Lines,
  tablePage2Lines,
  WIDE_COLUMN_COUNT,
  WIDE_ROW_COUNT,
  wideSheetFixture,
} from "./dev/fixture";

const result: IR = {
  schema_ver: "1.0",
  request_no: "REQ-TEST",
  rev_no: 2,
  blocks: [
    {
      block_no: 1,
      read_order: 1,
      type: "heading",
      parent_no: null,
      heading_level: 1,
      text: "标题",
      confidence: 1,
      anchors: [
        { part_no: 1, kind: "PAGE", page_no: 1, bbox: [0.1, 0.05, 0.9, 0.12] },
        { part_no: 2, kind: "PAGE", page_no: 2, bbox: [0.1, 0.15, 0.9, 0.22] },
      ],
    },
    {
      block_no: 2,
      read_order: 2,
      type: "paragraph",
      parent_no: 1,
      heading_level: null,
      text: "正文",
      confidence: 0.8,
      anchors: [{ part_no: 1, kind: "PAGE", page_no: 1, bbox: [0.1, 0.25, 0.9, 0.32] }],
    },
    {
      block_no: 3,
      read_order: 3,
      type: "table",
      parent_no: 1,
      heading_level: null,
      text: "[[asset:3]]",
      confidence: 0.7,
      anchors: [{ part_no: 1, kind: "GRID", sheet_name: "Sheet1", cell_range: "A1:B2" }],
    },
    {
      block_no: 4,
      read_order: 4,
      type: "paragraph",
      parent_no: 1,
      heading_level: null,
      text: "节点",
      confidence: 1,
      anchors: [{ part_no: 1, kind: "NODE", node_path: "/doc/p[1]" }],
    },
    {
      block_no: 5,
      read_order: 5,
      type: "paragraph",
      parent_no: 1,
      heading_level: null,
      text: "无工作表名",
      confidence: 1,
      anchors: [{ part_no: 1, kind: "GRID", cell_range: "A1:B2" }],
    },
    {
      block_no: 6,
      read_order: 6,
      type: "paragraph",
      parent_no: 1,
      heading_level: null,
      text: "缺少来源锚点",
      confidence: 1,
      anchors: [],
    },
  ],
  assets: [
    {
      block_no: 3,
      asset_type: "TABLE",
      path: "assets/3.csv",
      mime_type: "text/csv",
      caption: "表",
      confidence: 0.7,
    },
  ],
  quality: {
    quality_score: 0.75,
    unit: "page",
    checked: 2,
    warned: 1,
    rule_ver: "1",
    checks: { schema: true, anchors: true, links: false },
    issues: [
      { issue_no: 1, block_no: 2, part_no: 1, rule_code: "LOW_OCR", severity: "WARN", reason: "原因" },
      { issue_no: 2, block_no: 2, part_no: null, rule_code: "INFO_RULE", severity: "INFO", reason: "原因" },
      { issue_no: 3, block_no: null, part_no: null, rule_code: "GLOBAL", severity: "INFO", reason: "全局" },
      { issue_no: 4, block_no: 99, part_no: 1, rule_code: "MISSING", severity: "WARN", reason: "缺失" },
      { issue_no: 5, block_no: 2, part_no: 9, rule_code: "NO_PART", severity: "WARN", reason: "片段缺失" },
    ],
  },
};

describe("选区与锚点模型", () => {
  it("按阅读顺序排序并默认选择第一个有锚点的块", () => {
    const reversed = { ...result, blocks: [...result.blocks].reverse() };
    expect(sortedBlocks(reversed).map((block) => block.block_no)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(defaultSelection(result)).toEqual({ blockNo: 1, partNo: 1 });
    expect(defaultSelection({ ...result, blocks: [] })).toBeUndefined();
  });

  it("无效选区不会静默指向错误片段", () => {
    expect(findSelection(result, { blockNo: 99, partNo: 1 })).toBeUndefined();
    expect(findSelection(result, { blockNo: 1, partNo: 9 })).toBeUndefined();
    expect(findSelection(result, { blockNo: 6, partNo: 1 })).toBeUndefined();
    expect(findSelection(result, { blockNo: 1, partNo: 2 })?.anchor.kind).toBe("PAGE");
    expect(normalizeSelection(result, { blockNo: 99, partNo: 1 })).toEqual({ blockNo: 1, partNo: 1 });
    expect(normalizeSelection(result, { blockNo: 1, partNo: 2 })).toEqual({ blockNo: 1, partNo: 2 });
  });

  it("三种锚点生成对应查询，预览键绑定请求、版本与查询", () => {
    const page = result.blocks[0].anchors[0];
    const grid = result.blocks[2].anchors[0];
    const node = result.blocks[3].anchors[0];
    expect(queryForAnchor(page)).toEqual({ page_no: 1 });
    expect(queryForAnchor(grid)).toEqual({ sheet_name: "Sheet1", cell_range: "A1:B2" });
    expect(queryForAnchor(node)).toEqual({ node_path: "/doc/p[1]" });
    expect(previewKey(result, page)).toContain("REQ-TEST#2");
    expect(previewKey(result, page)).not.toBe(previewKey({ ...result, rev_no: 3 }, page));
    expect(previewKey(result, page)).not.toBe(previewKey(result, result.blocks[0].anchors[1]));
    expect(previewQueryKey(result, { page_no: 1 })).toBe(previewKey(result, page));
    expect(sourceLabel(page)).toBe("第 1 页");
    expect(sourceLabel(grid)).toBe("Sheet1 · A1:B2");
    expect(sourceLabel(node)).toBe("节点 /doc/p[1]");
  });

  it("提前识别后端会拒绝的预览目标", () => {
    expect(previewQueryProblem(result.blocks[0].anchors[0])).toBeUndefined();
    expect(previewQueryProblem(result.blocks[2].anchors[0])).toBeUndefined();
    expect(previewQueryProblem(result.blocks[3].anchors[0])).toBeUndefined();
    expect(previewQueryProblem(result.blocks[4].anchors[0])).toContain("工作表名");
    expect(previewQueryProblem({ part_no: 1, kind: "PAGE", page_no: 0, bbox: [0, 0, 1, 1] })).toContain("页码无效");
    expect(previewQueryProblem({ part_no: 1, kind: "NODE", node_path: " " })).toContain("节点路径");
    expect(previewQueryProblem({ part_no: 1, kind: "GRID", sheet_name: "S", cell_range: "" })).toContain("单元格范围");
  });
});

describe("页码推导与双向定位", () => {
  it("只从 PAGE 锚点推导已知页，不制造总页数", () => {
    expect(knownPageNumbers(result)).toEqual([1, 2]);
    expect(pageNavigation(result, 1)).toMatchObject({ pages: [1, 2], index: 0, prev: undefined, next: 2 });
    expect(pageNavigation(result, 2)).toMatchObject({ pages: [1, 2], index: 1, prev: 1, next: undefined });
    expect(selectionOnPage(result, 2)).toEqual({ blockNo: 1, partNo: 2 });
    expect(selectionOnPage(result, 99)).toBeUndefined();
    expect(pageEntries(result, 1).map((entry) => entry.selection)).toEqual([
      { blockNo: 1, partNo: 1 },
      { blockNo: 2, partNo: 1 },
    ]);
  });

  it("同源内容块与资产可回链到真实选区", () => {
    expect(relatedEntries(result, result.blocks[0].anchors[0]).map((entry) => entry.block.block_no)).toEqual([1, 2]);
    expect(relatedEntries(result, result.blocks[3].anchors[0]).map((entry) => entry.block.block_no)).toEqual([4]);
    expect(relatedEntries(result, result.blocks[2].anchors[0]).map((entry) => entry.block.block_no)).toEqual([3]);
    expect(entriesForQuery(result, { page_no: 2 }).map((entry) => entry.block.block_no)).toEqual([1]);
    expect(assetSelection(result, result.assets[0])).toEqual({ blockNo: 3, partNo: 1 });
    expect(assetDisplayName(result.assets[0])).toBe("表");
    expect(assetDisplayName({ caption: " ", path: "assets/9.csv", block_no: 9 })).toBe("9.csv");
  });

  it("缺失锚点的资产/内容块不产生猜测性定位", () => {
    const missing = missingAnchorFixture();
    const tableAsset = missing.assets.find((asset) => asset.block_no === 3)!;
    expect(assetSelection(missing, tableAsset)).toBeUndefined();
    expect(missing.blocks.find((block) => block.block_no === 3)?.anchors).toEqual([]);
    expect(issueProblem(missing, missing.quality.issues[0])).toContain("片段 1 不存在");
  });

  it("质量疑点只在锚点存在时给出定位，否则说明原因", () => {
    const [warn, info, global, missing, noPart] = result.quality.issues;
    expect(issueSelection(result, warn)).toEqual({ blockNo: 2, partNo: 1 });
    expect(issueSelection(result, info)).toEqual({ blockNo: 2, partNo: 1 });
    expect(issueSelection(result, global)).toBeUndefined();
    expect(issueProblem(result, global)).toContain("未关联内容块");
    expect(issueSelection(result, missing)).toBeUndefined();
    expect(issueProblem(result, missing)).toContain("不存在");
    expect(issueSelection(result, noPart)).toBeUndefined();
    expect(issueProblem(result, noPart)).toContain("片段 9");
    expect(issueProblem(result, warn)).toBeUndefined();
  });

  it("bbox 按 [x1,y1,x2,y2] 归一化坐标换算百分比并拒绝无效框", () => {
    expect(bboxRect([0.1, 0.05, 0.9, 0.12])).toEqual({ left: 10, top: 5, width: 80, height: 7 });
    expect(bboxRect([0.9, 0.1, 0.1, 0.2])).toBeUndefined();
    expect(bboxRect([0, 0, 1.1, 1])).toBeUndefined();
    expect(bboxRect([0, Number.NaN, 1, 1])).toBeUndefined();
    expect(bboxRect([0, 0, 1])).toBeUndefined();
    expect(bboxRect("bad")).toBeUndefined();
  });
});

describe("深链接与 Tab", () => {
  it("解析 tab/block/part 并回退到合法选区", () => {
    expect(parseWorkbenchSearch("?tab=assets&block=3&part=1", result)).toEqual({
      tab: "assets",
      blockNo: 3,
      selection: { blockNo: 3, partNo: 1 },
    });
    expect(parseWorkbenchSearch("?tab=quality&block=1&part=2", result)).toEqual({
      tab: "quality",
      blockNo: 1,
      selection: { blockNo: 1, partNo: 2 },
    });
    expect(parseWorkbenchSearch("?tab=unknown&block=99&part=2", result)).toEqual({
      tab: "blocks",
      blockNo: 1,
      selection: { blockNo: 1, partNo: 1 },
    });
    expect(parseWorkbenchSearch("?tab=blocks&block=1&part=9", result)).toEqual({
      tab: "blocks",
      blockNo: 1,
      selection: { blockNo: 1, partNo: 1 },
    });
    expect(parseWorkbenchSearch("", result)).toEqual({
      tab: "blocks",
      blockNo: 1,
      selection: { blockNo: 1, partNo: 1 },
    });
  });

  it("缺少来源锚点的块保留块号且不伪造片段", () => {
    expect(parseWorkbenchSearch("?tab=blocks&block=6&part=2", result)).toEqual({
      tab: "blocks",
      blockNo: 6,
      selection: undefined,
    });
    expect(buildWorkbenchSearch("blocks", 6, undefined)).toBe("?tab=blocks&block=6");
  });

  it("生成规范查询串并可往返解析", () => {
    expect(buildWorkbenchSearch("blocks", 3, { blockNo: 3, partNo: 2 })).toBe("?tab=blocks&block=3&part=2");
    expect(parseWorkbenchSearch(buildWorkbenchSearch("quality", 3, { blockNo: 3, partNo: 1 }), result)).toEqual({
      tab: "quality",
      blockNo: 3,
      selection: { blockNo: 3, partNo: 1 },
    });
    expect(buildWorkbenchSearch("assets")).toBe("?tab=assets");
  });
});

describe("结果筛选与文档大纲", () => {
  it("按关键信息映射块疑点并区分 WARN/INFO", () => {
    const map = issuesByBlock(result);
    expect(map.get(2)?.length).toBe(3);
    expect(blockIssueSeverity(map.get(2) ?? [])).toBe("WARN");
    expect(blockIssueSeverity(map.get(1) ?? [])).toBeUndefined();
  });

  it("支持搜索、类型筛选与疑点状态筛选", () => {
    const blocks = sortedBlocks(result);
    expect(filterBlocks(result, blocks, { query: "标题", type: "ALL", issue: "ALL" }).map((b) => b.block_no)).toEqual([1]);
    expect(filterBlocks(result, blocks, { query: "assets/3.csv", type: "ALL", issue: "ALL" }).map((b) => b.block_no)).toEqual([3]);
    expect(filterBlocks(result, blocks, { query: "", type: "table", issue: "ALL" }).map((b) => b.block_no)).toEqual([3]);
    expect(filterBlocks(result, blocks, { query: "", type: "ALL", issue: "WARN" }).map((b) => b.block_no)).toEqual([2]);
    expect(filterBlocks(result, blocks, { query: "", type: "ALL", issue: "INFO" }).map((b) => b.block_no)).toEqual([2]);
    expect(filterBlocks(result, blocks, { query: "不存在", type: "ALL", issue: "ALL" })).toEqual([]);
    expect(filterIssues(result.quality.issues, { query: "LOW", severity: "ALL" })).toHaveLength(1);
    expect(filterIssues(result.quality.issues, { query: "", severity: "INFO" })).toHaveLength(2);
    expect(filterIssues(result.quality.issues, { query: "MISSING", severity: "ALL" })).toHaveLength(1);
    expect(filterIssues(result.quality.issues, { query: "全局", severity: "ALL" })).toHaveLength(1);
  });

  it("大纲按标题层级推导当前章节", () => {
    const outlineResult: IR = {
      ...result,
      blocks: [
        { ...result.blocks[0], block_no: 1, read_order: 1, text: "总标题", heading_level: 1 },
        { ...result.blocks[0], block_no: 2, read_order: 2, text: "第一节", heading_level: 2, parent_no: 1, anchors: [result.blocks[0].anchors[0]] },
        { ...result.blocks[1], block_no: 3, read_order: 3, text: "第一节正文", parent_no: 2, anchors: [result.blocks[1].anchors[0]] },
        { ...result.blocks[0], block_no: 4, read_order: 4, text: "第二节", heading_level: 2, parent_no: 1, anchors: [result.blocks[0].anchors[1]] },
        { ...result.blocks[1], block_no: 5, read_order: 5, text: "第二节正文", parent_no: 4, anchors: [result.blocks[1].anchors[0]] },
      ],
    };
    const outline = outlineInfo(outlineResult, 3);
    expect(outline.headings.map((heading) => heading.block_no)).toEqual([1, 2, 4]);
    expect(outline.current?.block_no).toBe(2);
    expect(outline.currentIndex).toBe(1);
    expect(outlineInfo(outlineResult, 4).current?.block_no).toBe(4);
    expect(outlineInfo(outlineResult, 99).current).toBeUndefined();
    expect(outlineInfo(outlineResult, 1).current?.block_no).toBe(1);
  });
});

describe("预览、资产与缩放字节处理", () => {
  it("识别 PNG、UTF-8 文本、空内容与非法编码", () => {
    expect(decodePreviewBlob(new Uint8Array())).toEqual({ kind: "empty" });
    expect(decodePreviewBlob(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]))).toEqual({ kind: "png" });
    const textBytes = new TextEncoder().encode("你好，原文");
    expect(decodePreviewBlob(textBytes)).toEqual({ kind: "text", text: "你好，原文" });
    expect(decodePreviewBlob(new Uint8Array([0xff, 0xfe, 0xfd]))).toEqual({ kind: "unsupported" });
  });

  it("资产仅放行位图与文本预览，其余要求下载", () => {
    expect(assetPreviewPlan({ mime_type: "image/png", path: "assets/1.png" })).toEqual({ mode: "image", mime: "image/png" });
    expect(assetPreviewPlan({ mime_type: "image/jpeg", path: "assets/1.jpg" })).toEqual({ mode: "image", mime: "image/jpeg" });
    expect(assetPreviewPlan({ mime_type: "text/csv", path: "assets/1.csv" })).toEqual({ mode: "text" });
    expect(assetPreviewPlan({ mime_type: "text/html", path: "assets/1.html" })).toEqual({ mode: "unsupported" });
    expect(assetPreviewPlan({ mime_type: "image/svg+xml", path: "assets/1.svg" })).toEqual({ mode: "unsupported" });
    expect(assetPreviewPlan({ mime_type: "application/octet-stream", path: "assets/1.png" }, "application/octet-stream")).toEqual({
      mode: "image",
      mime: "image/png",
    });
    expect(assetPreviewPlan({ mime_type: "", path: "assets/1.unknown" })).toEqual({ mode: "unsupported" });
    expect(assetPreviewPlan({ mime_type: "image/png", path: "assets/1.png" }, "text/csv")).toEqual({ mode: "text" });
  });

  it("CSV/TSV 解析支持引号、转义、换行、CRLF 与 BOM", () => {
    expect(parseDelimitedText("a,b\n1,2\n", ",")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseDelimitedText("\uFEFF名称,说明\r\n\"A,B\",\"含\"\"引号\"\"\"\r\n", ",")).toEqual([
      ["名称", "说明"],
      ["A,B", '含"引号"'],
    ]);
    expect(parseDelimitedText("a,b\n1,\"第一行\n第二行\"\n", ",")).toEqual([
      ["a", "b"],
      ["1", "第一行\n第二行"],
    ]);
    expect(parseDelimitedText("x\ty\n1\t2\n", "\t")).toEqual([
      ["x", "y"],
      ["1", "2"],
    ]);
    expect(parseDelimitedText("", ",")).toEqual([]);
    expect(delimiterForAsset({ mime_type: "text/csv", path: "assets/1.csv" })).toBe(",");
    expect(delimiterForAsset({ mime_type: "text/tab-separated-values", path: "assets/1.dat" })).toBe("\t");
    expect(delimiterForAsset({ mime_type: "text/plain", path: "assets/1.txt" })).toBeUndefined();
    expect(detectDelimitedText("a,b\n1,2\n")).toBe(",");
    expect(detectDelimitedText("a\tb\n1\t2\n")).toBe("\t");
    expect(detectDelimitedText("普通段落，没有 ASCII 分隔符。\n第二行。")).toBeUndefined();
    expect(detectDelimitedText("只有一行, a,b")).toBeUndefined();
  });

  it("导出分组覆盖全部类型且说明完整", () => {
    expect(EXPORT_GROUPS.map((group) => group.key)).toEqual(["delivery", "data"]);
    expect(EXPORT_PARTS).toHaveLength(7);
    expect(new Set(EXPORT_PARTS.map((item) => item.part)).size).toBe(7);
    expect(EXPORT_GROUPS[0].items.map((item) => item.part)).toEqual(["zip", "body", "assets"]);
    expect(EXPORT_GROUPS[1].items.map((item) => item.part)).toEqual(["ir", "quality", "steps", "manifest"]);
    for (const item of EXPORT_PARTS) {
      expect(item.description.length).toBeGreaterThan(4);
      expect(item.extension.startsWith(".")).toBe(true);
    }
  });

  it("导出与资产下载文件名与后端规则一致且安全", () => {
    expect(exportFileName("REQ-0246", 3, "zip")).toBe("REQ-0246-rev3-result.zip");
    expect(exportFileName("REQ-0246", 3, "ir")).toBe("REQ-0246-rev3-ir.json");
    expect(exportFileName("REQ-0246", 3, "body")).toBe("REQ-0246-rev3-body.md");
    expect(exportFileName("REQ-0246", 3, "assets")).toBe("REQ-0246-rev3-assets.zip");
    expect(exportFileName("REQ-0246", 3, "quality")).toBe("REQ-0246-rev3-quality.json");
    expect(exportFileName("REQ-0246", 3, "steps")).toBe("REQ-0246-rev3-steps.json");
    expect(exportFileName("REQ-0246", 3, "manifest")).toBe("REQ-0246-rev3-manifest.json");
    expect(exportFileName("REQ/1 x", 2, "zip")).toBe("REQ_1_x-rev2-result.zip");
    expect(assetDownloadName({ path: "assets/3.csv" }, 3)).toBe("3.csv");
    expect(assetDownloadName({ path: "assets/../x?.png" }, 3)).toBe("x_.png");
    expect(assetDownloadName({ path: "" }, 3)).toBe("asset-3");
  });

  it("图片缩放基于原图尺寸，文本基于可读行长上限", () => {
    expect(fitImageZoom("fit-width", 1200, 1700, 600, 500)).toBe(50);
    expect(fitImageZoom("fit-page", 1200, 1700, 600, 500)).toBeCloseTo((500 / 1700) * 100, 5);
    expect(fitImageZoom("fit-width", 100, 100, 1000, 1000)).toBe(IMAGE_MAX_ZOOM);
    expect(fitImageZoom("fit-page", 10000, 10000, 100, 100)).toBe(IMAGE_MIN_ZOOM);
    expect(fitImageZoom("fit-width", 0, 0, 600, 500)).toBe(100);
    expect(textBaseWidth(600)).toBe(600);
    expect(textBaseWidth(1200)).toBe(TEXT_MAX_WIDTH);
    expect(textBaseWidth(100)).toBe(320);
    expect(clampNumber(5, 10, 20)).toBe(10);
    expect(clampNumber(25, 10, 20)).toBe(20);
    expect(TEXT_MIN_ZOOM).toBeLessThan(TEXT_MAX_ZOOM);
  });

  it("错误信息区分未找到、权限、网络与服务不可用", () => {
    expect(previewErrorMessage({ status: 404 })).toBe("该位置暂无安全预览片段。");
    expect(previewErrorMessage({ status: 0 })).toContain("网络异常");
    expect(previewErrorMessage({ message: "自定义错误" })).toBe("自定义错误");
    expect(assetErrorMessage({ status: 404 })).toContain("资产不存在");
    expect(exportErrorMessage({ status: 409 })).toContain("核对");
    expect(locationErrorMessage({ status: 403 })).toContain("权限");
    expect(locationErrorMessage({ status: 503 })).toContain("暂不可用");
    expect(anchorDetailLabel({ part_no: 1, kind: "PAGE", page_no: 1, bbox: [0.08, 0.2, 0.92, 0.27] })).toContain("第 1 页");
    expect(anchorDetailLabel({ part_no: 1, kind: "PAGE", page_no: 1, bbox: [1, 1, 0, 0] })).toContain("坐标无效");
    expect(anchorDetailLabel({ part_no: 1, kind: "GRID", cell_range: "A1:B2" })).toBe("A1:B2");
  });
});

describe("合成样本来源对应关系", () => {
  it("基础样本的块、锚点、资产与疑点相互对应", () => {
    expect(fixture.schema_ver).toBe("1.0");
    expect(fixture.request_no).toBe("SYN-101");
    expect(fixture.blocks.map((block) => block.block_no)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(fixture.blocks.map((block) => block.read_order)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    for (const block of fixture.blocks) {
      expect(block.anchors.length).toBeGreaterThan(0);
      expect(block.anchors.map((anchor) => anchor.part_no)).toEqual(
        Array.from({ length: block.anchors.length }, (_, index) => index + 1),
      );
      for (const anchor of block.anchors) {
        if (anchor.kind === "PAGE") expect(bboxRect(anchor.bbox)).toBeDefined();
      }
    }
    expect(knownPageNumbers(fixture)).toEqual([1, 2]);
    const gridCount = fixture.blocks.flatMap((block) => block.anchors).filter((anchor) => anchor.kind === "GRID").length;
    expect(gridCount).toBe(0);

    for (const asset of fixture.assets) {
      const block = fixture.blocks.find((item) => item.block_no === asset.block_no);
      expect(block).toBeDefined();
      expect(block!.text).toBe(`[[asset:${asset.block_no}]]`);
      expect(block!.type).toBe(asset.asset_type.toLowerCase());
      expect(asset.path).toMatch(/^assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/);
    }

    const tableBlock = fixture.blocks.find((block) => block.block_no === 3)!;
    const tableAsset = fixture.assets.find((asset) => asset.block_no === 3)!;
    expect(tableBlock.anchors.map((anchor) => anchor.kind === "PAGE" && anchor.page_no)).toEqual([1, 2]);
    expect(tableAsset.caption).toBe(paragraphs[2]);

    const imageBlock = fixture.blocks.find((block) => block.block_no === 11)!;
    expect(imageBlock.type).toBe("image");
    expect(imageBlock.anchors[0]).toMatchObject({ kind: "PAGE", page_no: 2 });
    expect(fixture.assets.find((asset) => asset.block_no === 11)?.mime_type).toBe("image/png");

    const formulaBlock = fixture.blocks.find((block) => block.block_no === 12)!;
    expect(formulaBlock.type).toBe("formula");
    expect(formulaBlock.anchors[0]).toMatchObject({ kind: "PAGE", page_no: 2 });
    const formulaAsset = fixture.assets.find((asset) => asset.block_no === 12)!;
    expect(formulaAsset.caption).toBe(FORMULA_CAPTION);
    expect(formulaAsset.mime_type).toBe("text/plain");

    const nodeAnchor = fixture.blocks.find((block) => block.block_no === 7)!.anchors[1];
    expect(nodeAnchor).toEqual({ part_no: 2, kind: "NODE", node_path: "/document/section[2]/p[1]" });

    const lowOcr = fixture.quality.issues.find((issue) => issue.rule_code === "LOW_OCR")!;
    expect(lowOcr.reason).toContain("76%");
    expect(fixture.blocks.find((block) => block.block_no === lowOcr.block_no)?.confidence).toBe(0.76);
    expect(issueSelection(fixture, lowOcr)).toEqual({ blockNo: 3, partNo: 1 });
    const formulaIssue = fixture.quality.issues.find((issue) => issue.rule_code === "FORMULA_OCR")!;
    expect(formulaIssue.reason).toContain("69%");
    expect(fixture.blocks.find((block) => block.block_no === formulaIssue.block_no)?.confidence).toBe(0.69);
    expect(issueSelection(fixture, formulaIssue)).toEqual({ blockNo: 12, partNo: 1 });
    const globalIssue = fixture.quality.issues.find((issue) => issue.block_no === null)!;
    expect(issueProblem(fixture, globalIssue)).toContain("未关联内容块");
    for (const issue of fixture.quality.issues) {
      if (issue.block_no !== null) expect(issueSelection(fixture, issue)).toBeDefined();
    }
  });

  it("表格 CSV、页面表格文字与公式文本使用同一份合成内容", () => {
    const csvRows = parseDelimitedText(tableCsv, ",");
    expect(csvRows).toEqual([tablePage1Lines[0], ...tablePage1Lines.slice(1), ...tablePage2Lines.slice(1)]);
    expect(csvRows.flat()).toContain("SG-2A");
    expect(csvRows[0]).toEqual(["批次编号", "温度", "区域"]);
    expect(formulaFileText.trim()).toBe(FORMULA_TEXT);
    expect(FORMULA_CAPTION).toContain(FORMULA_TEXT);
  });

  it("工作表、宽表格、缺失锚点与长文档样本满足边界场景", () => {
    expect(sheetFixture.blocks[0].anchors[0]).toEqual({
      part_no: 1,
      kind: "GRID",
      sheet_name: "巡检数据",
      cell_range: "A1:C3",
    });
    expect(sheetFixture.assets[0].block_no).toBe(1);
    expect(parseDelimitedText(sheetCsv, ",")).toHaveLength(4);

    expect(wideSheetFixture.blocks[0].anchors[0]).toMatchObject({
      kind: "GRID",
      sheet_name: "宽表数据",
      cell_range: `A1:X${WIDE_ROW_COUNT}`,
    });
    const wideRows = parseDelimitedText(buildWideCsv(), ",");
    expect(wideRows).toHaveLength(WIDE_ROW_COUNT);
    expect(wideRows.every((row) => row.length === WIDE_COLUMN_COUNT)).toBe(true);

    const missing = missingAnchorFixture();
    expect(missing.blocks.find((block) => block.block_no === 3)?.anchors).toEqual([]);
    expect(missing.blocks.find((block) => block.block_no === 11)?.anchors).toEqual([]);
    expect(missing.assets).toHaveLength(3);

    const longDoc = longDocumentFixture();
    expect(longDoc.blocks).toHaveLength(60);
    expect(new Set(longDoc.blocks.map((block) => block.block_no)).size).toBe(60);
    expect(new Set(longDoc.blocks.map((block) => block.read_order)).size).toBe(60);
    const nodePaths = longDoc.blocks
      .flatMap((block) => block.anchors)
      .filter((anchor) => anchor.kind === "NODE")
      .map((anchor) => (anchor.kind === "NODE" ? anchor.node_path : ""));
    expect(new Set(nodePaths).size).toBe(nodePaths.length);
    expect(longDoc.blocks[59].anchors[0]).toMatchObject({ kind: "NODE" });
  });

  it("支持按阅读顺序步进块及循环跳转下一条 WARN 疑点", () => {
    const ordered = sortedBlocks(fixture);
    expect(adjacentBlockNo(ordered, undefined, 1)).toBe(ordered[0].block_no);
    expect(adjacentBlockNo(ordered, ordered[0].block_no, -1)).toBeUndefined();
    expect(adjacentBlockNo(ordered, ordered[0].block_no, 1)).toBe(ordered[1].block_no);
    expect(adjacentBlockNo(ordered, ordered[ordered.length - 1].block_no, 1)).toBeUndefined();

    const firstWarn = nextWarnSelection(fixture, undefined);
    expect(firstWarn?.issue.severity).toBe("WARN");
    const secondWarn = nextWarnSelection(fixture, firstWarn?.selection);
    expect(secondWarn?.issue.severity).toBe("WARN");
    expect(secondWarn?.selection).not.toEqual(firstWarn?.selection);
    const wrappedWarn = nextWarnSelection(fixture, secondWarn?.selection);
    expect(wrappedWarn?.selection).toEqual(firstWarn?.selection);
  });

  it("在提供 IR.page_count 时支持完整页码翻页，缺省时回退已知锚点页", () => {
    const withoutTotal = pageNavigation({ ...result, page_count: undefined }, 1);
    expect(withoutTotal.hasTotalPages).toBe(false);
    expect(withoutTotal.pages).toEqual([1, 2]);

    const withTotal = pageNavigation({ ...result, page_count: 5 }, 2);
    expect(withTotal.hasTotalPages).toBe(true);
    expect(withTotal.pages).toEqual([1, 2, 3, 4, 5]);
    expect(withTotal.prev).toBe(1);
    expect(withTotal.next).toBe(3);
  });
});
