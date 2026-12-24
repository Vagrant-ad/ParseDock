import type {
  Anchor,
  Asset,
  Block,
  ExportPart,
  IR,
  QualityIssue,
  Query,
  Selection,
  WorkbenchTab,
} from "./types";

export const BLOCK_TYPE_LABELS: Record<Block["type"], string> = {
  heading: "标题",
  paragraph: "正文",
  code: "代码",
  list: "列表",
  table: "表格",
  image: "图片",
  formula: "公式",
};

export const ASSET_TYPE_LABELS: Record<Asset["asset_type"], string> = {
  TABLE: "表格",
  IMAGE: "图片",
  FORMULA: "公式",
};

export interface ExportPartInfo {
  part: ExportPart;
  label: string;
  description: string;
  extension: string;
  group: "delivery" | "data";
}

export const EXPORT_GROUPS: { key: "delivery" | "data"; label: string; items: ExportPartInfo[] }[] = [
  {
    key: "delivery",
    label: "复核交付",
    items: [
      {
        part: "zip",
        label: "完整 ZIP",
        description: "IR、正文、资产、质量、步骤与 Manifest 打包",
        extension: ".zip",
        group: "delivery",
      },
      {
        part: "body",
        label: "Markdown 正文",
        description: "按版本渲染的正文与资产引用",
        extension: ".md",
        group: "delivery",
      },
      {
        part: "assets",
        label: "资产包",
        description: "当前版本的全部资产文件",
        extension: ".zip",
        group: "delivery",
      },
    ],
  },
  {
    key: "data",
    label: "结构化数据",
    items: [
      {
        part: "ir",
        label: "IR JSON",
        description: "IR 1.0 结构化结果",
        extension: ".json",
        group: "data",
      },
      {
        part: "quality",
        label: "质量报告",
        description: "自评、检查项与疑点明细",
        extension: ".json",
        group: "data",
      },
      {
        part: "steps",
        label: "运行步骤",
        description: "当前版本的加工记录",
        extension: ".json",
        group: "data",
      },
      {
        part: "manifest",
        label: "Manifest",
        description: "文件清单与摘要",
        extension: ".json",
        group: "data",
      },
    ],
  },
];

export const EXPORT_PARTS: ExportPartInfo[] = EXPORT_GROUPS.flatMap((group) => group.items);

const EXPORT_SUFFIX: Record<ExportPart, string> = {
  zip: "result.zip",
  ir: "ir.json",
  body: "body.md",
  assets: "assets.zip",
  quality: "quality.json",
  steps: "steps.json",
  manifest: "manifest.json",
};

const WORKBENCH_TABS: WorkbenchTab[] = ["blocks", "assets", "quality"];

export function sortedBlocks(result: IR): Block[] {
  return [...result.blocks].sort((a, b) => a.read_order - b.read_order || a.block_no - b.block_no);
}

export function sortedAnchors(block: Block): Anchor[] {
  return [...block.anchors].sort((a, b) => a.part_no - b.part_no);
}

export function defaultSelection(result: IR): Selection | undefined {
  for (const block of sortedBlocks(result)) {
    const anchor = sortedAnchors(block)[0];
    if (anchor) return { blockNo: block.block_no, partNo: anchor.part_no };
  }
  return undefined;
}

export function findSelection(
  result: IR,
  selection: Selection | undefined,
): { block: Block; anchor: Anchor } | undefined {
  if (!selection) return undefined;
  const block = result.blocks.find((item) => item.block_no === selection.blockNo);
  if (!block) return undefined;
  const anchor = block.anchors.find((item) => item.part_no === selection.partNo);
  return anchor ? { block, anchor } : undefined;
}

export function normalizeSelection(result: IR, selection: Selection | undefined): Selection | undefined {
  return findSelection(result, selection) ? selection : defaultSelection(result);
}

export function firstSelectionOfBlock(block: Block | undefined): Selection | undefined {
  if (!block) return undefined;
  const anchor = sortedAnchors(block)[0];
  return anchor ? { blockNo: block.block_no, partNo: anchor.part_no } : undefined;
}

export function queryForAnchor(anchor: Anchor): Query {
  if (anchor.kind === "PAGE") return { page_no: anchor.page_no };
  if (anchor.kind === "NODE") return { node_path: anchor.node_path };
  return { sheet_name: anchor.sheet_name, cell_range: anchor.cell_range };
}

/** 与后端 ResultPreviewService.target 的校验保持一致，提前给出可读原因 */
export function previewQueryProblem(anchor: Anchor): string | undefined {
  if (anchor.kind === "PAGE") {
    return Number.isInteger(anchor.page_no) && anchor.page_no >= 1 ? undefined : "页码无效，无法请求预览";
  }
  if (anchor.kind === "NODE") {
    return typeof anchor.node_path === "string" && anchor.node_path.trim() ? undefined : "节点路径为空，无法请求预览";
  }
  if (typeof anchor.sheet_name !== "string" || !anchor.sheet_name.trim()) {
    return "网格锚点缺少工作表名，无法请求预览";
  }
  if (typeof anchor.cell_range !== "string" || !anchor.cell_range.trim()) {
    return "单元格范围为空，无法请求预览";
  }
  return undefined;
}

export function previewKey(result: IR, anchor: Anchor): string {
  return previewQueryKey(result, queryForAnchor(anchor));
}

export function previewQueryKey(result: IR, query: Query): string {
  return `${result.request_no}#${result.rev_no}:${JSON.stringify(query)}`;
}

export function sourceLabel(anchor: Anchor): string {
  if (anchor.kind === "PAGE") return `第 ${anchor.page_no} 页`;
  if (anchor.kind === "NODE") return `节点 ${anchor.node_path}`;
  return [anchor.sheet_name, anchor.cell_range].filter(Boolean).join(" · ") || anchor.cell_range;
}

/** 脱敏定位视图中的位置描述，不包含正文 */
export function anchorDetailLabel(anchor: Anchor): string {
  if (anchor.kind === "PAGE") {
    const rect = bboxRect(anchor.bbox);
    if (!rect) return `第 ${anchor.page_no} 页 · 区域坐标无效`;
    return `第 ${anchor.page_no} 页 · 区域 (${rect.left.toFixed(1)}%, ${rect.top.toFixed(1)}%)–(${(rect.left + rect.width).toFixed(1)}%, ${(rect.top + rect.height).toFixed(1)}%)`;
  }
  if (anchor.kind === "NODE") return `原生节点 · ${anchor.node_path}`;
  return `${anchor.sheet_name ? `${anchor.sheet_name} · ` : ""}${anchor.cell_range}`;
}

export type RectPercent = { left: number; top: number; width: number; height: number };

/** PAGE 锚点 bbox 为 [x1, y1, x2, y2] 归一化坐标，换算为百分比定位框 */
export function bboxRect(bbox: unknown): RectPercent | undefined {
  if (!Array.isArray(bbox) || bbox.length !== 4) return undefined;
  const [x1, y1, x2, y2] = bbox;
  if (![x1, y1, x2, y2].every((value) => typeof value === "number" && Number.isFinite(value))) return undefined;
  if (x1 < 0 || y1 < 0 || x2 > 1 || y2 > 1 || x1 >= x2 || y1 >= y2) return undefined;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    left: round(x1 * 100),
    top: round(y1 * 100),
    width: round((x2 - x1) * 100),
    height: round((y2 - y1) * 100),
  };
}

/** 只从已有 PAGE 锚点推导页码，不推测文档总页数 */
export function knownPageNumbers(result: IR): number[] {
  const pages = new Set<number>();
  for (const block of result.blocks) {
    for (const anchor of block.anchors) {
      if (anchor.kind === "PAGE" && Number.isInteger(anchor.page_no) && anchor.page_no >= 1) pages.add(anchor.page_no);
    }
  }
  return [...pages].sort((a, b) => a - b);
}

export function pageNavigation(result: IR, currentPage: number) {
  const known = knownPageNumbers(result);
  const declared =
    typeof result.page_count === "number" && Number.isInteger(result.page_count) && result.page_count >= 1
      ? result.page_count
      : undefined;
  const maxKnown = known.length ? known[known.length - 1] : 0;
  const pages =
    declared !== undefined
      ? Array.from({ length: Math.max(declared, maxKnown) }, (_, i) => i + 1)
      : known;
  const prev = [...pages].reverse().find((page) => page < currentPage);
  const next = pages.find((page) => page > currentPage);
  const index = pages.indexOf(currentPage);
  return { pages, index, prev, next, hasTotalPages: declared !== undefined };
}

export interface AnchorEntry {
  block: Block;
  anchor: Anchor;
  selection: Selection;
}

function entriesOf(result: IR, predicate: (anchor: Anchor) => boolean): AnchorEntry[] {
  const entries: AnchorEntry[] = [];
  for (const block of sortedBlocks(result)) {
    for (const anchor of sortedAnchors(block)) {
      if (predicate(anchor)) entries.push({ block, anchor, selection: { blockNo: block.block_no, partNo: anchor.part_no } });
    }
  }
  return entries;
}

export function pageEntries(result: IR, pageNo: number): AnchorEntry[] {
  return entriesOf(result, (anchor) => anchor.kind === "PAGE" && anchor.page_no === pageNo);
}

export function selectionOnPage(result: IR, pageNo: number): Selection | undefined {
  return pageEntries(result, pageNo)[0]?.selection;
}

function queryMatchesAnchor(anchor: Anchor, query: Query): boolean {
  if ("page_no" in query) return anchor.kind === "PAGE" && anchor.page_no === query.page_no;
  if ("node_path" in query) return anchor.kind === "NODE" && anchor.node_path === query.node_path;
  return anchor.kind === "GRID" && anchor.sheet_name === query.sheet_name && anchor.cell_range === query.cell_range;
}

export function relatedEntries(result: IR, anchor: Anchor): AnchorEntry[] {
  return entriesForQuery(result, queryForAnchor(anchor));
}

export function entriesForQuery(result: IR, query: Query): AnchorEntry[] {
  return entriesOf(result, (candidate) => queryMatchesAnchor(candidate, query));
}

export function assetSelection(result: IR, asset: Asset): Selection | undefined {
  const block = result.blocks.find((item) => item.block_no === asset.block_no);
  return firstSelectionOfBlock(block);
}

export function assetDisplayName(asset: Pick<Asset, "caption" | "path" | "block_no">): string {
  const caption = asset.caption?.trim();
  if (caption) return caption;
  return assetDownloadName(asset, asset.block_no);
}

export function issueSelection(result: IR, issue: QualityIssue): Selection | undefined {
  if (issue.block_no === null) return undefined;
  const block = result.blocks.find((item) => item.block_no === issue.block_no);
  if (!block) return undefined;
  if (issue.part_no !== null) {
    const anchor = block.anchors.find((item) => item.part_no === issue.part_no);
    return anchor ? { blockNo: block.block_no, partNo: anchor.part_no } : undefined;
  }
  return firstSelectionOfBlock(block);
}

export function issueProblem(result: IR, issue: QualityIssue): string | undefined {
  if (issueSelection(result, issue)) return undefined;
  if (issue.block_no === null) return "疑点未关联内容块，无法定位";
  const block = result.blocks.find((item) => item.block_no === issue.block_no);
  if (!block) return `关联内容块 #${issue.block_no} 不存在，无法定位`;
  if (issue.part_no !== null && !block.anchors.some((item) => item.part_no === issue.part_no)) {
    return `关联片段 ${issue.part_no} 不存在，无法定位`;
  }
  return "关联内容块缺少来源片段，无法定位";
}

export type IssueFilter = "ALL" | "ANY" | "WARN" | "INFO";
export type SeverityFilter = "ALL" | "WARN" | "INFO";
export type BlockTypeFilter = "ALL" | Block["type"];

export const ISSUE_FILTER_OPTIONS: { value: IssueFilter; label: string }[] = [
  { value: "ALL", label: "全部疑点" },
  { value: "ANY", label: "含质量疑点" },
  { value: "WARN", label: "仅 WARN" },
  { value: "INFO", label: "仅 INFO" },
];

export const SEVERITY_FILTER_OPTIONS: { value: SeverityFilter; label: string }[] = [
  { value: "ALL", label: "全部" },
  { value: "WARN", label: "预警 WARN" },
  { value: "INFO", label: "提示 INFO" },
];

export const BLOCK_TYPE_OPTIONS: { value: BlockTypeFilter; label: string }[] = [
  { value: "ALL", label: "全部类型" },
  ...(Object.keys(BLOCK_TYPE_LABELS) as Block["type"][]).map((type) => ({ value: type, label: BLOCK_TYPE_LABELS[type] })),
];

export function issuesByBlock(result: IR): Map<number, QualityIssue[]> {
  const map = new Map<number, QualityIssue[]>();
  for (const issue of result.quality.issues) {
    if (issue.block_no === null) continue;
    const list = map.get(issue.block_no) ?? [];
    list.push(issue);
    map.set(issue.block_no, list);
  }
  return map;
}

export function blockIssueSeverity(issues: QualityIssue[]): "WARN" | "INFO" | undefined {
  if (issues.some((issue) => issue.severity === "WARN")) return "WARN";
  if (issues.some((issue) => issue.severity === "INFO")) return "INFO";
  return undefined;
}

export function filterBlocks(
  result: IR,
  blocks: Block[],
  options: { query: string; type: BlockTypeFilter; issue: IssueFilter },
): Block[] {
  const query = options.query.trim().toLowerCase();
  const issueMap = issuesByBlock(result);
  const assetMap = new Map(result.assets.map((asset) => [asset.block_no, asset]));
  return blocks.filter((block) => {
    if (options.type !== "ALL" && block.type !== options.type) return false;
    if (options.issue !== "ALL") {
      const blockIssues = issueMap.get(block.block_no) ?? [];
      if (options.issue === "ANY" && !blockIssues.length) return false;
      if (options.issue === "WARN" && !blockIssues.some((item) => item.severity === "WARN")) return false;
      if (options.issue === "INFO" && !blockIssues.some((item) => item.severity === "INFO")) return false;
    }
    if (!query) return true;
    const asset = assetMap.get(block.block_no);
    const text = [
      block.text,
      BLOCK_TYPE_LABELS[block.type],
      asset?.caption,
      asset?.path,
      ...block.anchors.map(sourceLabel),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return text.includes(query);
  });
}

export function filterIssues(
  issues: QualityIssue[],
  options: { query: string; severity: SeverityFilter },
): QualityIssue[] {
  const query = options.query.trim().toLowerCase();
  return issues.filter((issue) => {
    if (options.severity !== "ALL" && issue.severity !== options.severity) return false;
    if (!query) return true;
    const text = [issue.rule_code, issue.reason, issue.severity, issue.block_no === null ? "" : String(issue.block_no)]
      .join(" ")
      .toLowerCase();
    return text.includes(query);
  });
}

export interface OutlineInfo {
  headings: Block[];
  current?: Block;
  /** 当前章节在标题列表中的索引，作为缩进/滚动依据 */
  currentIndex: number;
}

/** 大纲展示全部标题，并按标题层级推导当前块所属章节 */
export function outlineInfo(result: IR, blockNo?: number): OutlineInfo {
  const blocks = sortedBlocks(result);
  const headings = blocks.filter((block) => block.type === "heading");
  if (blockNo === undefined) return { headings, current: undefined, currentIndex: -1 };
  const stack: Block[] = [];
  let current: Block | undefined;
  for (const block of blocks) {
    if (block.type === "heading") {
      const level = block.heading_level ?? 1;
      while (stack.length && (stack[stack.length - 1].heading_level ?? 1) >= level) stack.pop();
      stack.push(block);
    }
    if (block.block_no === blockNo) {
      current = block.type === "heading" ? block : stack[stack.length - 1];
      break;
    }
  }
  return { headings, current, currentIndex: current ? headings.findIndex((item) => item.block_no === current!.block_no) : -1 };
}

export interface WorkbenchLink {
  tab: WorkbenchTab;
  blockNo?: number;
  selection?: Selection;
}

export function parseWorkbenchSearch(search: string, result: IR): WorkbenchLink {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const rawTab = params.get("tab");
  const tab: WorkbenchTab = WORKBENCH_TABS.includes(rawTab as WorkbenchTab) ? (rawTab as WorkbenchTab) : "blocks";
  const blockNo = positiveInt(params.get("block"));
  const partNo = positiveInt(params.get("part"));
  const blocks = sortedBlocks(result);
  const requested = blockNo !== undefined ? blocks.find((item) => item.block_no === blockNo) : undefined;
  const target = requested ?? blocks.find((block) => block.anchors.length > 0) ?? blocks[0];
  if (!target) return { tab };
  const anchors = sortedAnchors(target);
  const requestedAnchor =
    requested && partNo !== undefined ? anchors.find((item) => item.part_no === partNo) : undefined;
  const chosen = requestedAnchor ?? anchors[0];
  return {
    tab,
    blockNo: target.block_no,
    selection: chosen ? { blockNo: target.block_no, partNo: chosen.part_no } : undefined,
  };
}

export function buildWorkbenchSearch(tab: WorkbenchTab, blockNo?: number, selection?: Selection): string {
  const params = new URLSearchParams();
  params.set("tab", tab);
  if (blockNo !== undefined) {
    params.set("block", String(blockNo));
    if (selection && selection.blockNo === blockNo) params.set("part", String(selection.partNo));
  }
  return `?${params.toString()}`;
}

function positiveInt(raw: string | null): number | undefined {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

export type PreviewDecode =
  | { kind: "empty" }
  | { kind: "png" }
  | { kind: "text"; text: string }
  | { kind: "unsupported" };

const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];

export function decodePreviewBlob(bytes: Uint8Array): PreviewDecode {
  if (!bytes.length) return { kind: "empty" };
  if (bytes.length >= PNG_MAGIC.length && PNG_MAGIC.every((byte, index) => bytes[index] === byte)) {
    return { kind: "png" };
  }
  try {
    return { kind: "text", text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { kind: "unsupported" };
  }
}

export function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export type AssetPreviewPlan =
  | { mode: "image"; mime: string }
  | { mode: "text" }
  | { mode: "unsupported" };

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const TEXT_MIMES = new Set([
  "text/csv",
  "text/tab-separated-values",
  "text/plain",
  "text/markdown",
  "text/latex",
  "application/json",
  "application/x-latex",
]);

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  tex: "application/x-latex",
  latex: "application/x-latex",
};

function normalizeMime(raw: string | undefined): string {
  return (raw ?? "").split(";")[0].trim().toLowerCase();
}

/** 仅允许在页面内预览位图与文本，HTML/SVG 等一律要求下载查看 */
export function assetPreviewPlan(asset: Pick<Asset, "mime_type" | "path">, responseType?: string): AssetPreviewPlan {
  const responseMime = normalizeMime(responseType);
  const metaMime = normalizeMime(asset.mime_type);
  const specific = [responseMime, metaMime].find(
    (mime) => mime && mime !== "application/octet-stream" && mime !== "binary/octet-stream",
  );
  if (specific) {
    if (IMAGE_MIMES.has(specific)) return { mode: "image", mime: specific };
    if (TEXT_MIMES.has(specific) || (specific.startsWith("text/") && specific !== "text/html")) return { mode: "text" };
    return { mode: "unsupported" };
  }
  const ext = (asset.path.split(".").pop() ?? "").toLowerCase();
  const byExtension = MIME_BY_EXT[ext];
  if (byExtension) {
    if (IMAGE_MIMES.has(byExtension)) return { mode: "image", mime: byExtension };
    return { mode: "text" };
  }
  return { mode: "unsupported" };
}

export type Delimiter = "," | "\t";

export function delimiterForAsset(asset: Pick<Asset, "mime_type" | "path">): Delimiter | undefined {
  const mime = normalizeMime(asset.mime_type);
  const ext = (asset.path.split(".").pop() ?? "").toLowerCase();
  if (mime === "text/tab-separated-values" || ext === "tsv") return "\t";
  if (mime === "text/csv" || ext === "csv") return ",";
  return undefined;
}

/** 支持引号包裹、转义双引号、CRLF 与字段内换行的分隔文本解析 */
/** 清理 Excel / OOXML 单元格中遗留的 _x000D_ 回车转义符，统一转为标准换行 */
export function cleanSpreadsheetCell(value: string): string {
  if (!value) return value;
  if (!value.includes("_x000D_") && !value.includes("\r")) return value;
  return value.replace(/_x000D_(?:\r?\n)?/g, "\n").replace(/\r\n?/g, "\n");
}

export function parseDelimitedText(text: string, delimiter: Delimiter): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(cleanSpreadsheetCell(field));
      field = "";
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cleanSpreadsheetCell(field));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(cleanSpreadsheetCell(field));
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1].every((cell) => cell === "")) rows.pop();
  return rows;
}

export function isDelimitedText(text: string, delimiter: Delimiter): boolean {
  return parseDelimitedText(text, delimiter).length > 1;
}

/** 识别后端以纯文本返回的 CSV/TSV 预览，用于保留行列结构而不是在数值中间换行 */
export function detectDelimitedText(text: string): Delimiter | undefined {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length < 2) return undefined;
  if (lines[0].includes("\t")) return "\t";
  if (lines[0].includes(",")) return ",";
  return undefined;
}

export const TEXT_BASE_WIDTH = 720;
export const TEXT_MAX_WIDTH = 760;
export const TEXT_MIN_ZOOM = 70;
export const TEXT_MAX_ZOOM = 200;
export const IMAGE_MIN_ZOOM = 15;
export const IMAGE_MAX_ZOOM = 400;
export const ZOOM_STEP = 10;
export type ZoomMode = "fit-width" | "fit-page" | "manual";

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function textBaseWidth(availableWidth: number): number {
  return Math.min(Math.max(availableWidth, 320), TEXT_MAX_WIDTH);
}

/** 图片缩放百分比相对原图像素尺寸；文本缩放百分比相对 100% 基准阅读布局 */
export function fitImageZoom(
  mode: "fit-width" | "fit-page",
  naturalWidth: number,
  naturalHeight: number,
  availableWidth: number,
  availableHeight: number,
): number {
  if (!(naturalWidth > 0) || !(naturalHeight > 0)) return 100;
  const width = Math.max(availableWidth, 120);
  const height = Math.max(availableHeight, 120);
  const fitWidth = (width / naturalWidth) * 100;
  if (mode === "fit-width") return clampNumber(fitWidth, IMAGE_MIN_ZOOM, IMAGE_MAX_ZOOM);
  const fitHeight = (height / naturalHeight) * 100;
  return clampNumber(Math.min(fitWidth, fitHeight), IMAGE_MIN_ZOOM, IMAGE_MAX_ZOOM);
}

export function safeFilePrefix(requestNo: string): string {
  const value = requestNo.replace(/[^A-Za-z0-9_-]/g, "_");
  return value.trim() ? value : "result";
}

/** 与后端 ResultExportService 的命名保持一致 */
export function exportFileName(requestNo: string, revNo: number, part: ExportPart): string {
  return `${safeFilePrefix(requestNo)}-rev${revNo}-${EXPORT_SUFFIX[part]}`;
}

export function assetDownloadName(asset: Pick<Asset, "path">, blockNo?: number): string {
  const raw = asset.path.split("/").pop() ?? "";
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");
  if (cleaned) return cleaned;
  return `asset-${blockNo ?? "file"}`;
}

interface ErrorLike {
  status?: number;
  message?: string;
}

export function requestErrorMessage(
  error: unknown,
  options: { notFound: string; fallback: string; forbidden?: string; network?: string },
): string {
  const value = (error ?? {}) as ErrorLike;
  switch (value.status) {
    case 0:
      return options.network ?? "网络异常，请检查连接后重试。";
    case 401:
      return "登录已失效，请重新登录。";
    case 403:
      return options.forbidden ?? "没有查看该内容的权限。";
    case 404:
      return options.notFound;
    case 409:
      return "数据状态已变化，请刷新后重新核对。";
    case 503:
      return "服务暂不可用，请稍后重试。";
    default: {
      const message = typeof value.message === "string" ? value.message.trim() : "";
      return message || options.fallback;
    }
  }
}

export function previewErrorMessage(error: unknown): string {
  return requestErrorMessage(error, {
    notFound: "该位置暂无安全预览片段。",
    forbidden: "没有查看该原文片段的权限。",
    fallback: "安全预览不可用。",
    network: "网络异常，原文预览加载失败。",
  });
}

export function assetErrorMessage(error: unknown): string {
  return requestErrorMessage(error, {
    notFound: "指定版本的资产不存在。",
    forbidden: "没有查看或下载该资产的权限。",
    fallback: "资产加载失败。",
    network: "网络异常，资产加载失败。",
  });
}

export function exportErrorMessage(error: unknown): string {
  return requestErrorMessage(error, {
    notFound: "指定版本或导出内容不存在。",
    forbidden: "没有导出该版本的权限。",
    fallback: "导出失败，请重试。",
    network: "网络异常，导出失败。",
  });
}

export function locationErrorMessage(error: unknown): string {
  return requestErrorMessage(error, {
    notFound: "请求或版本不存在。",
    forbidden: "没有查看脱敏定位的权限。",
    fallback: "脱敏定位加载失败。",
    network: "网络异常，无法加载脱敏定位。",
  });
}

export function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: string }).name === "AbortError";
}

/** 按阅读顺序获取相对当前块的上一块或下一块编号 */
export function adjacentBlockNo(blocks: Block[], currentBlockNo: number | undefined, delta: 1 | -1): number | undefined {
  if (!blocks.length) return undefined;
  if (currentBlockNo === undefined) return delta > 0 ? blocks[0].block_no : blocks[blocks.length - 1].block_no;
  const index = blocks.findIndex((item) => item.block_no === currentBlockNo);
  if (index < 0) return blocks[0].block_no;
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= blocks.length) return undefined;
  return blocks[nextIndex].block_no;
}

/** 获取所有可定位的 WARN 疑点并支持循环跳转到下一条 */
export function nextWarnSelection(
  result: IR,
  currentSelection: Selection | undefined,
): { issue: QualityIssue; selection: Selection } | undefined {
  const targets: { issue: QualityIssue; selection: Selection }[] = [];
  for (const issue of result.quality.issues) {
    if (issue.severity !== "WARN") continue;
    const selection = issueSelection(result, issue);
    if (selection) targets.push({ issue, selection });
  }
  if (!targets.length) return undefined;
  if (!currentSelection) return targets[0];
  const currentIndex = targets.findIndex(
    (item) =>
      item.selection.blockNo === currentSelection.blockNo && item.selection.partNo === currentSelection.partNo,
  );
  return targets[(currentIndex + 1) % targets.length];
}
