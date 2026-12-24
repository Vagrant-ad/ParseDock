import { cleanSpreadsheetCell, parseDelimitedText } from "./model";
import {
  attrByLocal,
  childByLocal,
  childrenByLocal,
  collectXmlText,
  decodeTextBytes,
  descendantsByLocal,
  parseXml,
  unzipEntries,
  type XmlNode,
} from "./ooxmlZip";

export type OriginalFormat = "docx" | "xlsx" | "pptx" | "txt" | "md" | "html" | "csv";

export interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  fontSizePt?: number;
}

export interface DocxImage {
  relId: string;
  bytes: Uint8Array;
  mime: string;
  alt?: string;
  widthPx?: number;
  heightPx?: number;
}

export interface DocxParagraph {
  kind: "paragraph";
  nodePath?: string;
  headingLevel?: number;
  align?: "left" | "center" | "right" | "justify";
  isList?: boolean;
  listLevel?: number;
  runs: DocxRun[];
  images: DocxImage[];
  formulas: string[];
}

export interface DocxTableCell {
  colSpan: number;
  rowSpan: number;
  paragraphs: DocxParagraph[];
}

export interface DocxTable {
  kind: "table";
  nodePath: string;
  rows: DocxTableCell[][];
}

export type DocxElement = DocxParagraph | DocxTable;

export interface OriginalDocx {
  kind: "docx";
  elements: DocxElement[];
}

export interface OriginalText {
  kind: "text";
  isMarkdown: boolean;
  lines: string[];
}

export interface MarkdownReference {
  url: string;
  title?: string;
}

export type MarkdownBlock =
  | { kind: "heading"; level: number; text: string; startLine: number; endLine: number }
  | { kind: "table"; headers: string[]; rows: string[][]; startLine: number; endLine: number }
  | { kind: "code"; lang?: string; code: string; startLine: number; endLine: number }
  | { kind: "formula"; expr: string; startLine: number; endLine: number }
  | { kind: "quote"; lines: string[]; startLine: number; endLine: number }
  | { kind: "list"; ordered: boolean; items: string[]; startLine: number; endLine: number }
  | { kind: "html"; html: string; startLine: number; endLine: number }
  | { kind: "hr"; startLine: number; endLine: number }
  | { kind: "paragraph"; lines: string[]; startLine: number; endLine: number };

const MD_TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const MD_SINGLE_COL_SEP = /^\s*\|\s*:?-{3,}:?\s*\|\s*$/;
const MD_HR = /^\s*(?:[-*_]\s*){3,}$/;
const MD_REF_DEF = /^\s*\[([^\]]+)\]:\s*<?([^>\s]+)>?(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\s*$/;
const MD_HTML_BLOCK_START =
  /^<(?:p|div|center|details|summary|table|figure|figcaption|blockquote|section|article|header|footer|h[1-6]|ul|ol|hr|img|a)\b[^>]*>/i;
const MD_HTML_COMMENT = /^<!--[\s\S]*?-->$/;

function isMdTableSep(line: string): boolean {
  return MD_TABLE_SEP.test(line) || MD_SINGLE_COL_SEP.test(line);
}

function splitMdTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let buf = "";
  let escaped = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (escaped) {
      buf += ch;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === "|") {
      cells.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (escaped) buf += "\\";
  cells.push(buf.trim());
  return cells;
}

/** 预扫描 Markdown 全文引用链接定义（忽略代码块内部） */
function collectMarkdownReferences(lines: string[]): {
  references: Map<string, MarkdownReference>;
  refLines: Set<number>;
} {
  const references = new Map<string, MarkdownReference>();
  const refLines = new Set<number>();
  let fence: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (fence !== null) {
      if (trimmed.startsWith(fence) && trimmed.replace(new RegExp(`\\${fence[0]}`, "g"), "").trim() === "") {
        fence = null;
      }
      continue;
    }
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const refMatch = MD_REF_DEF.exec(lines[i]);
    if (refMatch) {
      const key = refMatch[1].trim().replace(/\s+/g, " ").toLowerCase();
      const url = refMatch[2].trim();
      const title = refMatch[3] ?? refMatch[4] ?? refMatch[5] ?? undefined;
      if (key && url && !references.has(key)) {
        references.set(key, { url, title });
      }
      refLines.add(i);
    }
  }
  return { references, refLines };
}

/** 将 Markdown 原文解析为渲染块列表与引用链接定义表 */
export function parseMarkdownDocument(lines: string[]): {
  blocks: MarkdownBlock[];
  references: Map<string, MarkdownReference>;
} {
  const { references, refLines } = collectMarkdownReferences(lines);
  const blocks: MarkdownBlock[] = [];
  let idx = 0;
  const total = lines.length;

  while (idx < total) {
    const startLine = idx + 1;
    const line = lines[idx];
    const trimmed = line.trim();

    if (!trimmed || refLines.has(idx) || MD_HTML_COMMENT.test(trimmed)) {
      idx += 1;
      continue;
    }

    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const lang = fenceMatch[2].trim() || undefined;
      const codeLines: string[] = [];
      idx += 1;
      while (idx < total) {
        const cur = lines[idx].trim();
        if (cur.startsWith(fence) && cur.replace(new RegExp(`\\${fence[0]}`, "g"), "").trim() === "") {
          idx += 1;
          break;
        }
        codeLines.push(lines[idx]);
        idx += 1;
      }
      blocks.push({ kind: "code", lang, code: codeLines.join("\n"), startLine, endLine: idx });
      continue;
    }

    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({ kind: "formula", expr: trimmed.slice(2, -2).trim(), startLine, endLine: startLine });
        idx += 1;
        continue;
      }
      const exprLines: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) exprLines.push(firstRest);
      idx += 1;
      while (idx < total && lines[idx].trim() !== "$$") {
        exprLines.push(lines[idx]);
        idx += 1;
      }
      if (idx < total && lines[idx].trim() === "$$") idx += 1;
      blocks.push({ kind: "formula", expr: exprLines.join("\n").trim(), startLine, endLine: idx });
      continue;
    }

    // 块级内嵌 HTML（如 <p align="center"><a ...><img .../></a></p>）
    if (MD_HTML_BLOCK_START.test(trimmed)) {
      const htmlLines = [line];
      const tagMatch = /^<([a-zA-Z][a-zA-Z0-9]*)\b/.exec(trimmed);
      const rootTag = tagMatch ? tagMatch[1].toLowerCase() : "";
      const selfClosing =
        rootTag === "hr" ||
        rootTag === "img" ||
        /\/>\s*$/.test(trimmed) ||
        (rootTag !== "" && new RegExp(`</${rootTag}\\s*>\\s*$`, "i").test(trimmed));
      idx += 1;
      if (!selfClosing) {
        const closeRe = rootTag ? new RegExp(`</${rootTag}\\s*>`, "i") : null;
        while (idx < total) {
          const cur = lines[idx];
          if (!cur.trim()) break;
          htmlLines.push(cur);
          idx += 1;
          if (closeRe && closeRe.test(cur)) break;
        }
      }
      blocks.push({ kind: "html", html: htmlLines.join("\n"), startLine, endLine: idx });
      continue;
    }

    if (line.includes("|") && idx + 1 < total && isMdTableSep(lines[idx + 1])) {
      const headers = splitMdTableRow(line);
      const rows: string[][] = [];
      idx += 2;
      while (idx < total) {
        const candidate = lines[idx];
        const cTrim = candidate.trim();
        if (!cTrim || !candidate.includes("|") || /^(#{1,6}\s+|`{3,}|~{3,})/.test(cTrim)) break;
        rows.push(splitMdTableRow(candidate));
        idx += 1;
      }
      blocks.push({ kind: "table", headers, rows, startLine, endLine: idx });
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      blocks.push({
        kind: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
        startLine,
        endLine: startLine,
      });
      idx += 1;
      continue;
    }

    if (MD_HR.test(line)) {
      blocks.push({ kind: "hr", startLine, endLine: startLine });
      idx += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (idx < total && /^\s*>\s?/.test(lines[idx])) {
        qLines.push(lines[idx].replace(/^\s*>\s?/, "").trim());
        idx += 1;
      }
      blocks.push({ kind: "quote", lines: qLines, startLine, endLine: idx });
      continue;
    }

    const listMatch = /^\s*(?:([-*+])|(\d+\.))\s+(.*)$/.exec(line);
    if (listMatch) {
      const ordered = Boolean(listMatch[2]);
      const items: string[] = [];
      while (idx < total) {
        const m = /^\s*(?:([-*+])|(\d+\.))\s+(.*)$/.exec(lines[idx]);
        if (!m || Boolean(m[2]) !== ordered) break;
        items.push(m[3].trim());
        idx += 1;
      }
      blocks.push({ kind: "list", ordered, items, startLine, endLine: idx });
      continue;
    }

    const pLines: string[] = [];
    while (idx < total) {
      const cur = lines[idx];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        refLines.has(idx) ||
        MD_HTML_COMMENT.test(curTrim) ||
        MD_HTML_BLOCK_START.test(curTrim) ||
        /^(#{1,6}\s+|`{3,}|~{3,}|\$\$|\s*>\s?|\s*(?:[-*+]|\d+\.)\s+)/.test(cur) ||
        MD_HR.test(cur) ||
        (cur.includes("|") && idx + 1 < total && isMdTableSep(lines[idx + 1]))
      ) {
        break;
      }
      pLines.push(curTrim);
      idx += 1;
    }
    if (pLines.length) {
      blocks.push({ kind: "paragraph", lines: pLines, startLine, endLine: idx });
    } else {
      idx += 1;
    }
  }

  return { blocks, references };
}

/** 将 Markdown 原文解析为带精确行号区间 (startLine..endLine) 的安全渲染块列表 */
export function parseMarkdownBlocks(lines: string[]): MarkdownBlock[] {
  return parseMarkdownDocument(lines).blocks;
}

export interface OriginalHtml {
  kind: "html";
  rawHtml: string;
}

export interface CellBounds {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface GridBorderEdge {
  style: "thin" | "medium" | "thick" | "double" | "dashed" | "dotted";
  color?: string;
}

export interface GridCellStyle {
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  bgColor?: string;
  align?: "left" | "center" | "right" | "justify";
  valign?: "top" | "middle" | "bottom";
  wrap?: boolean;
  borderTop?: GridBorderEdge;
  borderRight?: GridBorderEdge;
  borderBottom?: GridBorderEdge;
  borderLeft?: GridBorderEdge;
  isNumeric?: boolean;
}

export interface GridSheet {
  name?: string;
  rows: string[][];
  merges: CellBounds[];
  styles?: Array<Array<GridCellStyle | undefined>>;
  colWidthsPx?: number[];
  rowHeightsPx?: number[];
  showGridLines?: boolean;
  hasNativeStyles?: boolean;
}

export interface OriginalGrid {
  kind: "grid";
  sheets: GridSheet[];
}

export interface PptxParagraph {
  align?: "left" | "center" | "right" | "justify";
  bullet?: boolean;
  level?: number;
  runs: DocxRun[];
}

export type PptxElement =
  | {
      kind: "text";
      left: number;
      top: number;
      width: number;
      height: number;
      fill?: string;
      stroke?: string;
      strokeWidthPx?: number;
      valign?: "top" | "middle" | "bottom";
      paragraphs: PptxParagraph[];
    }
  | {
      kind: "shape";
      left: number;
      top: number;
      width: number;
      height: number;
      fill?: string;
      stroke?: string;
      strokeWidthPx?: number;
    }
  | {
      kind: "image";
      left: number;
      top: number;
      width: number;
      height: number;
      bytes: Uint8Array;
      mime: string;
      alt?: string;
    }
  | {
      kind: "table";
      left: number;
      top: number;
      width: number;
      height: number;
      rows: string[][];
    };

export interface PptxBackground {
  color?: string;
  gradient?: string;
  image?: { bytes: Uint8Array; mime: string };
}

export interface PptxSlide {
  pageNo: number;
  background?: PptxBackground;
  elements: PptxElement[];
}

export interface OriginalPptx {
  kind: "pptx";
  widthPx: number;
  heightPx: number;
  slides: PptxSlide[];
}

export type ParsedOriginalDoc = OriginalDocx | OriginalText | OriginalHtml | OriginalGrid | OriginalPptx;

const SAFE_IMAGE_EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
};

const FORMAT_MAP: Record<string, OriginalFormat> = {
  docx: "docx",
  xlsx: "xlsx",
  pptx: "pptx",
  txt: "txt",
  md: "md",
  markdown: "md",
  html: "html",
  htm: "html",
  csv: "csv",
};

const LEGACY_FORMATS = new Set(["doc", "xls", "ppt"]);

function normalizeExt(filename?: string, formatCode?: string): string {
  const fromCode = (formatCode ?? "").trim().toLowerCase().replace(/^\./, "");
  if (fromCode) return fromCode;
  if (!filename) return "";
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx + 1).trim().toLowerCase() : "";
}

/** 识别可在前端直接渲染完整原件的格式；PDF 与图片继续走 /preview 页图渲染 */
export function detectOriginalFormat(filename?: string, formatCode?: string): OriginalFormat | null {
  const ext = normalizeExt(filename, formatCode);
  return FORMAT_MAP[ext] ?? null;
}

export function isLegacyBinaryFormat(filename?: string, formatCode?: string): boolean {
  return LEGACY_FORMATS.has(normalizeExt(filename, formatCode));
}

export function parseLineRange(nodePath: string): { start: number; end: number } | null {
  const match = /^line:(\d+)(?:-(\d+))?$/i.exec(nodePath.trim());
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  const end = match[2] ? Number.parseInt(match[2], 10) : start;
  if (!Number.isFinite(start) || start < 1 || !Number.isFinite(end) || end < start) return null;
  return { start, end };
}

export function columnLabel(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let label = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

function parseCellRef(ref: string): { row: number; col: number } | null {
  const match = /^\$?([A-Z]+)\$?([1-9]\d*)$/i.exec(ref.trim());
  if (!match) return null;
  const letters = match[1].toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  const row = Number.parseInt(match[2], 10);
  return { row: row - 1, col: col - 1 };
}

export function parseCellRange(range: string): CellBounds | null {
  const parts = range.trim().split(":");
  if (parts.length < 1 || parts.length > 2) return null;
  const start = parseCellRef(parts[0]);
  if (!start) return null;
  const end = parts[1] ? parseCellRef(parts[1]) : start;
  if (!end) return null;
  return {
    r1: Math.min(start.row, end.row),
    c1: Math.min(start.col, end.col),
    r2: Math.max(start.row, end.row),
    c2: Math.max(start.col, end.col),
  };
}

function relAttr(node: XmlNode | undefined, localName = "id"): string | undefined {
  if (!node) return undefined;
  const prefixed = `r:${localName}`;
  if (prefixed in node.attrs) return node.attrs[prefixed];
  for (const [key, value] of Object.entries(node.attrs)) {
    const colon = key.indexOf(":");
    if (colon >= 0 && key.slice(colon + 1) === localName) return value;
  }
  return attrByLocal(node, localName);
}
function resolveZipTarget(baseDir: string, target: string): string {
  const cleaned = target.replace(/\\/g, "/");
  if (cleaned.startsWith("/")) return cleaned.slice(1);
  const stack = baseDir ? baseDir.split("/").filter(Boolean) : [];
  for (const seg of cleaned.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") stack.pop();
    else stack.push(seg);
  }
  return stack.join("/");
}

function parseRelsMap(entries: Map<string, Uint8Array>, relsPath: string, baseDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const bytes = entries.get(relsPath);
  if (!bytes) return map;
  const xml = parseXml(decodeTextBytes(bytes));
  for (const rel of descendantsByLocal(xml, "Relationship")) {
    const id = attrByLocal(rel, "Id");
    const target = attrByLocal(rel, "Target");
    const mode = attrByLocal(rel, "TargetMode");
    if (!id || !target || mode === "External") continue;
    map.set(id, resolveZipTarget(baseDir, target));
  }
  return map;
}

function imageMimeFromPath(path: string): string | undefined {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return SAFE_IMAGE_EXT_TO_MIME[ext];
}

function normalizeHexColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/^#/, "").trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean) && clean.toLowerCase() !== "auto") {
    return `#${clean}`;
  }
  return undefined;
}

/** 将 Word OMML (m:oMath) 转为可读数学表达式文本 */
export function renderOmmlText(node: XmlNode): string {
  switch (node.localName) {
    case "t":
      return node.text;
    case "f": {
      const num = childByLocal(node, "num");
      const den = childByLocal(node, "den");
      const n = num ? renderOmmlChildren(num) : "";
      const d = den ? renderOmmlChildren(den) : "";
      return `(${n}) / (${d})`;
    }
    case "sSup": {
      const e = childByLocal(node, "e");
      const sup = childByLocal(node, "sup");
      return `${e ? renderOmmlChildren(e) : ""}^${wrapMathAtom(sup ? renderOmmlChildren(sup) : "")}`;
    }
    case "sSub": {
      const e = childByLocal(node, "e");
      const sub = childByLocal(node, "sub");
      return `${e ? renderOmmlChildren(e) : ""}_${wrapMathAtom(sub ? renderOmmlChildren(sub) : "")}`;
    }
    case "sSubSup": {
      const e = childByLocal(node, "e");
      const sub = childByLocal(node, "sub");
      const sup = childByLocal(node, "sup");
      return `${e ? renderOmmlChildren(e) : ""}_${wrapMathAtom(sub ? renderOmmlChildren(sub) : "")}^${wrapMathAtom(sup ? renderOmmlChildren(sup) : "")}`;
    }
    case "rad": {
      const deg = childByLocal(node, "deg");
      const e = childByLocal(node, "e");
      const degText = deg ? renderOmmlChildren(deg).trim() : "";
      const inner = e ? renderOmmlChildren(e) : "";
      return degText ? `${degText}√(${inner})` : `√(${inner})`;
    }
    case "nary": {
      const naryPr = childByLocal(node, "naryPr");
      const chr = naryPr ? attrByLocal(childByLocal(naryPr, "chr"), "val") : undefined;
      const sub = childByLocal(node, "sub");
      const sup = childByLocal(node, "sup");
      const e = childByLocal(node, "e");
      const op = chr || "∑";
      const subText = sub ? renderOmmlChildren(sub).trim() : "";
      const supText = sup ? renderOmmlChildren(sup).trim() : "";
      const bounds = `${subText ? `_${wrapMathAtom(subText)}` : ""}${supText ? `^${wrapMathAtom(supText)}` : ""}`;
      return `${op}${bounds} ${e ? renderOmmlChildren(e) : ""}`.trim();
    }
    case "d": {
      const dPr = childByLocal(node, "dPr");
      const beg = (dPr ? attrByLocal(childByLocal(dPr, "begChr"), "val") : undefined) ?? "(";
      const end = (dPr ? attrByLocal(childByLocal(dPr, "endChr"), "val") : undefined) ?? ")";
      const parts = childrenByLocal(node, "e").map((part) => renderOmmlChildren(part));
      return `${beg}${parts.join(", ")}${end}`;
    }
    case "rPr":
    case "ctrlPr":
    case "fPr":
    case "dPr":
    case "naryPr":
    case "radPr":
      return "";
    default:
      return renderOmmlChildren(node);
  }
}

function renderOmmlChildren(node: XmlNode): string {
  return node.children.map((child) => renderOmmlText(child)).join("");
}

function wrapMathAtom(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 1) return trimmed;
  return `(${trimmed})`;
}

interface DocxStyleInfo {
  name: string;
  outlineLevel?: number;
}

function parseDocxStyles(entries: Map<string, Uint8Array>): Map<string, DocxStyleInfo> {
  const map = new Map<string, DocxStyleInfo>();
  const bytes = entries.get("word/styles.xml");
  if (!bytes) return map;
  const xml = parseXml(decodeTextBytes(bytes));
  for (const style of childrenByLocal(xml, "style")) {
    const id = attrByLocal(style, "styleId");
    if (!id) continue;
    const name = attrByLocal(childByLocal(style, "name"), "val") ?? id;
    const pPr = childByLocal(style, "pPr");
    const outlineRaw = attrByLocal(childByLocal(pPr, "outlineLvl"), "val");
    const outline = outlineRaw !== undefined ? Number.parseInt(outlineRaw, 10) : undefined;
    map.set(id, {
      name,
      outlineLevel: outline !== undefined && Number.isFinite(outline) ? outline + 1 : undefined,
    });
  }
  return map;
}

function detectDocxHeadingLevel(pPr: XmlNode | undefined, styles: Map<string, DocxStyleInfo>): number | undefined {
  if (!pPr) return undefined;
  const directOutline = attrByLocal(childByLocal(pPr, "outlineLvl"), "val");
  if (directOutline !== undefined) {
    const level = Number.parseInt(directOutline, 10) + 1;
    if (level >= 1 && level <= 6) return level;
  }
  const styleId = attrByLocal(childByLocal(pPr, "pStyle"), "val");
  if (!styleId) return undefined;
  const info = styles.get(styleId);
  const name = info?.name ?? styleId;
  const heading = /^heading\s*(\d+)/i.exec(name) ?? /^标题\s*(\d+)/.exec(name);
  if (heading) return Math.max(1, Math.min(6, Number.parseInt(heading[1], 10)));
  const lower = name.toLowerCase();
  if (lower === "title") return 1;
  if (lower === "subtitle") return 2;
  if (info?.outlineLevel && info.outlineLevel >= 1 && info.outlineLevel <= 6) {
    return info.outlineLevel;
  }
  return undefined;
}

function parseDocxRunText(runNode: XmlNode): string {
  let out = "";
  for (const child of runNode.children) {
    if (child.localName === "t" || child.localName === "delText") {
      out += child.text;
    } else if (child.localName === "tab") {
      out += "\t";
    } else if (child.localName === "br" || child.localName === "cr") {
      out += "\n";
    }
  }
  return out;
}

function parseDocxParagraph(
  pNode: XmlNode,
  nodePath: string | undefined,
  entries: Map<string, Uint8Array>,
  rels: Map<string, string>,
  styles: Map<string, DocxStyleInfo>,
): DocxParagraph {
  const pPr = childByLocal(pNode, "pPr");
  const headingLevel = detectDocxHeadingLevel(pPr, styles);
  const jc = attrByLocal(childByLocal(pPr, "jc"), "val")?.toLowerCase();
  const align: DocxParagraph["align"] =
    jc === "center" ? "center" : jc === "right" || jc === "end" ? "right" : jc === "both" || jc === "distribute" ? "justify" : undefined;

  const styleId = attrByLocal(childByLocal(pPr, "pStyle"), "val");
  const styleName = (styleId ? styles.get(styleId)?.name ?? styleId : "").toLowerCase();
  const numPr = childByLocal(pPr, "numPr");
  const isList = Boolean(numPr) || styleName.includes("list");
  const ilvlRaw = attrByLocal(childByLocal(numPr, "ilvl"), "val");
  const listLevel = ilvlRaw !== undefined ? Math.max(0, Math.min(4, Number.parseInt(ilvlRaw, 10) || 0)) : 0;

  const runs: DocxRun[] = [];
  const images: DocxImage[] = [];
  const formulas: string[] = [];
  const seenImageRelIds = new Set<string>();

  const extractRun = (runNode: XmlNode) => {
    const rPr = childByLocal(runNode, "rPr");
    const boldNode = childByLocal(rPr, "b");
    const italicNode = childByLocal(rPr, "i");
    const underlineNode = childByLocal(rPr, "u");
    const strikeNode = childByLocal(rPr, "strike");
    const color = normalizeHexColor(attrByLocal(childByLocal(rPr, "color"), "val"));
    const szRaw = attrByLocal(childByLocal(rPr, "sz"), "val");
    const fontSizePt = szRaw ? Number.parseInt(szRaw, 10) / 2 : undefined;

    const bold = boldNode ? attrByLocal(boldNode, "val") !== "0" && attrByLocal(boldNode, "val") !== "false" : false;
    const italic = italicNode ? attrByLocal(italicNode, "val") !== "0" && attrByLocal(italicNode, "val") !== "false" : false;
    const underline = underlineNode ? attrByLocal(underlineNode, "val") !== "none" : false;
    const strike = strikeNode ? attrByLocal(strikeNode, "val") !== "0" && attrByLocal(strikeNode, "val") !== "false" : false;

    const text = parseDocxRunText(runNode);
    if (text) {
      runs.push({
        text,
        bold: bold || undefined,
        italic: italic || undefined,
        underline: underline || undefined,
        strike: strike || undefined,
        code: styleName.includes("code") || undefined,
        color,
        fontSizePt: fontSizePt && Number.isFinite(fontSizePt) ? fontSizePt : undefined,
      });
    }

    for (const drawing of descendantsByLocal(runNode, "drawing")) {
      const extent = descendantsByLocal(drawing, "extent")[0];
      const cx = Number.parseInt(attrByLocal(extent, "cx") ?? "", 10);
      const cy = Number.parseInt(attrByLocal(extent, "cy") ?? "", 10);
      const docPr = descendantsByLocal(drawing, "docPr")[0];
      const alt = attrByLocal(docPr, "descr") || attrByLocal(docPr, "name") || undefined;
      for (const blip of descendantsByLocal(drawing, "blip")) {
        const relId = relAttr(blip, "embed");
        if (!relId || seenImageRelIds.has(relId)) continue;
        const target = rels.get(relId);
        if (!target) continue;
        const bytes = entries.get(target);
        const mime = imageMimeFromPath(target);
        if (!bytes || !mime) continue;
        seenImageRelIds.add(relId);
        images.push({
          relId,
          bytes,
          mime,
          alt,
          widthPx: Number.isFinite(cx) && cx > 0 ? Math.round(cx / 9525) : undefined,
          heightPx: Number.isFinite(cy) && cy > 0 ? Math.round(cy / 9525) : undefined,
        });
      }
    }

    for (const imgData of descendantsByLocal(runNode, "imagedata")) {
      const relId = relAttr(imgData, "id");
      if (!relId || seenImageRelIds.has(relId)) continue;
      const target = rels.get(relId);
      if (!target) continue;
      const bytes = entries.get(target);
      const mime = imageMimeFromPath(target);
      if (!bytes || !mime) continue;
      seenImageRelIds.add(relId);
      images.push({ relId, bytes, mime, alt: attrByLocal(imgData, "title") || undefined });
    }
  };

  for (const child of pNode.children) {
    if (child.localName === "r") {
      extractRun(child);
    } else if (child.localName === "hyperlink" || child.localName === "smartTag" || child.localName === "ins") {
      for (const nested of descendantsByLocal(child, "r")) {
        extractRun(nested);
      }
    } else if (child.localName === "oMath" || child.localName === "oMathPara") {
      const mathNodes = child.localName === "oMathPara" ? descendantsByLocal(child, "oMath") : [child];
      for (const mathNode of mathNodes) {
        const expr = renderOmmlText(mathNode).trim();
        if (expr) formulas.push(expr);
      }
    }
  }

  return {
    kind: "paragraph",
    nodePath,
    headingLevel,
    align,
    isList: isList || undefined,
    listLevel: isList ? listLevel : undefined,
    runs,
    images,
    formulas,
  };
}

function parseDocxTable(
  tblNode: XmlNode,
  nodePath: string,
  entries: Map<string, Uint8Array>,
  rels: Map<string, string>,
  styles: Map<string, DocxStyleInfo>,
): DocxTable {
  const rows: DocxTableCell[][] = [];
  const activeVertical: (DocxTableCell | undefined)[] = [];

  for (const tr of childrenByLocal(tblNode, "tr")) {
    const rowCells: DocxTableCell[] = [];
    let colCursor = 0;

    for (const tc of childrenByLocal(tr, "tc")) {
      const tcPr = childByLocal(tc, "tcPr");
      const spanRaw = attrByLocal(childByLocal(tcPr, "gridSpan"), "val");
      const colSpan = Math.max(1, Number.parseInt(spanRaw ?? "1", 10) || 1);
      const vMergeNode = childByLocal(tcPr, "vMerge");
      const vMergeVal = vMergeNode ? attrByLocal(vMergeNode, "val") ?? "continue" : undefined;

      if (vMergeVal === "continue") {
        const host = activeVertical[colCursor];
        if (host) {
          host.rowSpan += 1;
        }
        colCursor += colSpan;
        continue;
      }

      const paragraphs = childrenByLocal(tc, "p").map((p) =>
        parseDocxParagraph(p, undefined, entries, rels, styles),
      );
      const cell: DocxTableCell = {
        colSpan,
        rowSpan: 1,
        paragraphs,
      };
      rowCells.push(cell);

      for (let c = 0; c < colSpan; c += 1) {
        activeVertical[colCursor + c] = vMergeVal === "restart" ? cell : undefined;
      }
      colCursor += colSpan;
    }

    if (rowCells.length > 0) {
      rows.push(rowCells);
    }
  }

  return { kind: "table", nodePath, rows };
}

export async function parseOriginalDocx(bytes: Uint8Array): Promise<OriginalDocx> {
  const entries = await unzipEntries(bytes);
  const docBytes = entries.get("word/document.xml");
  if (!docBytes) {
    throw new Error("DOCX 缺少 word/document.xml");
  }
  const docXml = parseXml(decodeTextBytes(docBytes));
  const body = childByLocal(docXml, "body");
  if (!body) {
    throw new Error("DOCX 缺少正文节点");
  }
  const rels = parseRelsMap(entries, "word/_rels/document.xml.rels", "word");
  const styles = parseDocxStyles(entries);

  const elements: DocxElement[] = [];
  let paragraphNo = 0;
  let tableNo = 0;

  // 与后端 python-docx iter_inner_content() 保持完全一致的编号规则
  for (const child of body.children) {
    if (child.localName === "p") {
      paragraphNo += 1;
      elements.push(parseDocxParagraph(child, `paragraph:${paragraphNo}`, entries, rels, styles));
    } else if (child.localName === "tbl") {
      tableNo += 1;
      elements.push(parseDocxTable(child, `table:${tableNo}`, entries, rels, styles));
    }
  }

  return { kind: "docx", elements };
}

const EXCEL_INDEXED_COLORS: Record<number, string> = {
  0: "#000000",
  1: "#ffffff",
  2: "#ff0000",
  3: "#00ff00",
  4: "#0000ff",
  5: "#ffff00",
  6: "#ff00ff",
  7: "#00ffff",
  8: "#000000",
  9: "#ffffff",
  10: "#ff0000",
  11: "#00ff00",
  12: "#0000ff",
  13: "#ffff00",
  14: "#ff00ff",
  15: "#00ffff",
  16: "#800000",
  17: "#008000",
  18: "#000080",
  19: "#808000",
  20: "#800080",
  21: "#008080",
  22: "#c0c0c0",
  23: "#808080",
  24: "#9999ff",
  25: "#993366",
  26: "#ffffcc",
  27: "#ccffff",
  28: "#660066",
  29: "#ff8080",
  30: "#0066cc",
  31: "#ccccff",
  40: "#00ccff",
  41: "#ccffff",
  42: "#ccffcc",
  43: "#ffff99",
  44: "#99ccff",
  45: "#ff99cc",
  46: "#cc99ff",
  47: "#ffcc99",
  48: "#3366ff",
  49: "#33cccc",
  50: "#99cc00",
  51: "#ffcc00",
  52: "#ff9900",
  53: "#ff6600",
  54: "#666699",
  55: "#969696",
  56: "#003366",
  57: "#339966",
  58: "#003300",
  59: "#333300",
  60: "#993300",
  61: "#993366",
  62: "#333399",
  63: "#333333",
};

const EXCEL_BUILTIN_NUMFMTS: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  14: "yyyy-mm-dd",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "yyyy-mm-dd h:mm",
  37: "#,##0;(#,##0)",
  38: "#,##0;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  41: "#,##0",
  42: "#,##0",
  43: "#,##0.00",
  44: "#,##0.00",
};

function applyExcelTint(hex: string, tint: number): string {
  if (!Number.isFinite(tint) || Math.abs(tint) < 0.001) return hex;
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  const adjust = (ch: number) =>
    tint > 0 ? Math.round(ch + (255 - ch) * tint) : Math.round(ch * (1 + tint));
  return `#${[adjust(r), adjust(g), adjust(b)]
    .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
    .join("")}`;
}

function parseExcelThemePalette(entries: Map<string, Uint8Array>): string[] {
  // Excel theme 索引固定顺序：0=lt1, 1=dk1, 2=lt2, 3=dk2, 4..9=accent1..6, 10=hlink, 11=folHlink
  const defaults = [
    "#ffffff",
    "#000000",
    "#e7e6e6",
    "#44546a",
    "#4472c4",
    "#ed7d31",
    "#a5a5a5",
    "#ffc000",
    "#5b9bd5",
    "#70ad47",
    "#0563c1",
    "#954f72",
  ];
  const bytes = entries.get("xl/theme/theme1.xml");
  if (!bytes) return defaults;
  const xml = parseXml(decodeTextBytes(bytes));
  const clrScheme = descendantsByLocal(xml, "clrScheme")[0];
  if (!clrScheme) return defaults;
  const bySlot = new Map<string, string>();
  for (const slot of clrScheme.children) {
    const srgb = childByLocal(slot, "srgbClr");
    const sys = childByLocal(slot, "sysClr");
    const hex = normalizeHexColor(attrByLocal(srgb, "val") ?? attrByLocal(sys, "lastClr"));
    if (hex) bySlot.set(slot.localName, hex);
  }
  const order = [
    "lt1",
    "dk1",
    "lt2",
    "dk2",
    "accent1",
    "accent2",
    "accent3",
    "accent4",
    "accent5",
    "accent6",
    "hlink",
    "folHlink",
  ];
  return order.map((slot, idx) => bySlot.get(slot) ?? defaults[idx]);
}

function resolveExcelColor(colorNode: XmlNode | undefined, themePalette: string[]): string | undefined {
  if (!colorNode) return undefined;
  const auto = attrByLocal(colorNode, "auto");
  if (auto === "1" || auto === "true") return undefined;

  let base: string | undefined;
  const rgb = attrByLocal(colorNode, "rgb");
  if (rgb) {
    const cleaned = rgb.replace(/^#/, "");
    if (cleaned.length === 8 && cleaned.startsWith("00")) return undefined;
    const hex6 = cleaned.length === 8 ? cleaned.slice(2) : cleaned;
    base = normalizeHexColor(hex6);
  } else {
    const themeRaw = attrByLocal(colorNode, "theme");
    if (themeRaw !== undefined) {
      const idx = Number.parseInt(themeRaw, 10);
      if (Number.isFinite(idx) && idx >= 0 && idx < themePalette.length) {
        base = themePalette[idx];
      }
    } else {
      const indexedRaw = attrByLocal(colorNode, "indexed");
      if (indexedRaw !== undefined) {
        const idx = Number.parseInt(indexedRaw, 10);
        if (idx >= 0 && idx <= 63) {
          base = EXCEL_INDEXED_COLORS[idx];
        }
      }
    }
  }
  if (!base) return undefined;
  const tintRaw = attrByLocal(colorNode, "tint");
  if (tintRaw !== undefined) {
    const tint = Number.parseFloat(tintRaw);
    if (Number.isFinite(tint)) {
      return applyExcelTint(base, tint);
    }
  }
  return base;
}

function mapExcelBorderEdge(edgeNode: XmlNode | undefined, themePalette: string[]): GridBorderEdge | undefined {
  if (!edgeNode) return undefined;
  const raw = (attrByLocal(edgeNode, "style") ?? "").toLowerCase();
  if (!raw || raw === "none") return undefined;
  let style: GridBorderEdge["style"] = "thin";
  if (raw === "double") style = "double";
  else if (raw === "thick") style = "thick";
  else if (raw.startsWith("medium")) style = "medium";
  else if (raw.includes("dash")) style = "dashed";
  else if (raw === "dotted" || raw === "hair") style = "dotted";
  const color = resolveExcelColor(childByLocal(edgeNode, "color"), themePalette);
  return { style, color };
}

function formatExcelDateSerial(serial: number, includeTime: boolean): string {
  // Excel 1900 日期系统（兼容 1900 闰年偏移）
  const adjusted = serial >= 60 ? serial - 1 : serial;
  const utcMs = Date.UTC(1899, 11, 31) + Math.round(adjusted * 86400 * 1000);
  const dt = new Date(utcMs);
  if (Number.isNaN(dt.getTime())) return String(serial);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  if (!includeTime) return `${y}-${m}-${d}`;
  const hh = String(dt.getUTCHours()).padStart(2, "0");
  const mm = String(dt.getUTCMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function formatExcelNumericValue(raw: string, numFmtCode: string | undefined): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || !numFmtCode) return raw;
  const primary = numFmtCode.split(";")[0].replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").trim();
  if (!primary || primary.toLowerCase() === "general" || primary === "@") return raw;

  if (/[ymdhs]/i.test(primary) && !/[#0]/.test(primary)) {
    return formatExcelDateSerial(num, /[hs]/i.test(primary));
  }
  if (primary.includes("%")) {
    const decMatch = /\.([0#]+)/.exec(primary);
    const decimals = decMatch ? decMatch[1].length : 0;
    return `${(num * 100).toFixed(decimals)}%`;
  }
  if (/[0#]/.test(primary)) {
    const useGrouping = primary.includes(",");
    const decMatch = /\.([0#]+)/.exec(primary);
    const decimals = decMatch ? decMatch[1].length : 0;
    const minFraction = decMatch ? (decMatch[1].match(/0/g)?.length ?? 0) : 0;
    return new Intl.NumberFormat("zh-CN", {
      useGrouping,
      minimumFractionDigits: minFraction,
      maximumFractionDigits: decimals,
    }).format(num);
  }
  return raw;
}

interface ParsedXlsxStyles {
  cellXfs: Array<{ style: GridCellStyle; numFmt?: string }>;
}

function parseXlsxStyles(entries: Map<string, Uint8Array>): ParsedXlsxStyles {
  const stylesBytes = entries.get("xl/styles.xml");
  if (!stylesBytes) return { cellXfs: [] };
  const themePalette = parseExcelThemePalette(entries);
  const xml = parseXml(decodeTextBytes(stylesBytes));

  const customFmts = new Map<number, string>();
  const numFmtsNode = childByLocal(xml, "numFmts");
  for (const nf of childrenByLocal(numFmtsNode, "numFmt")) {
    const id = Number.parseInt(attrByLocal(nf, "numFmtId") ?? "", 10);
    const code = attrByLocal(nf, "formatCode");
    if (Number.isFinite(id) && code) customFmts.set(id, code);
  }

  const fonts: Partial<GridCellStyle>[] = [];
  for (const fontNode of childrenByLocal(childByLocal(xml, "fonts"), "font")) {
    const szRaw = attrByLocal(childByLocal(fontNode, "sz"), "val");
    const fontSizePt = szRaw ? Number.parseFloat(szRaw) : undefined;
    const bNode = childByLocal(fontNode, "b");
    const iNode = childByLocal(fontNode, "i");
    const uNode = childByLocal(fontNode, "u");
    const strikeNode = childByLocal(fontNode, "strike");
    const bold = Boolean(bNode && attrByLocal(bNode, "val") !== "0" && attrByLocal(bNode, "val") !== "false");
    const italic = Boolean(iNode && attrByLocal(iNode, "val") !== "0" && attrByLocal(iNode, "val") !== "false");
    const underline = Boolean(uNode && attrByLocal(uNode, "val") !== "none");
    const strike = Boolean(strikeNode && attrByLocal(strikeNode, "val") !== "0");
    const color = resolveExcelColor(childByLocal(fontNode, "color"), themePalette);
    fonts.push({
      fontSizePt: fontSizePt && Number.isFinite(fontSizePt) ? fontSizePt : undefined,
      bold: bold || undefined,
      italic: italic || undefined,
      underline: underline || undefined,
      strike: strike || undefined,
      color,
    });
  }

  const fills: Array<string | undefined> = [];
  for (const fillNode of childrenByLocal(childByLocal(xml, "fills"), "fill")) {
    const patternFill = childByLocal(fillNode, "patternFill");
    const patternType = (attrByLocal(patternFill, "patternType") ?? "").toLowerCase();
    if (patternType === "solid") {
      const bg = resolveExcelColor(childByLocal(patternFill, "fgColor"), themePalette);
      fills.push(bg && bg.toLowerCase() !== "#ffffff" ? bg : undefined);
    } else {
      fills.push(undefined);
    }
  }

  const borders: Partial<GridCellStyle>[] = [];
  for (const borderNode of childrenByLocal(childByLocal(xml, "borders"), "border")) {
    borders.push({
      borderTop: mapExcelBorderEdge(childByLocal(borderNode, "top"), themePalette),
      borderRight: mapExcelBorderEdge(childByLocal(borderNode, "right"), themePalette),
      borderBottom: mapExcelBorderEdge(childByLocal(borderNode, "bottom"), themePalette),
      borderLeft: mapExcelBorderEdge(childByLocal(borderNode, "left"), themePalette),
    });
  }

  const cellXfs: Array<{ style: GridCellStyle; numFmt?: string }> = [];
  for (const xf of childrenByLocal(childByLocal(xml, "cellXfs"), "xf")) {
    const fontId = Number.parseInt(attrByLocal(xf, "fontId") ?? "-1", 10);
    const fillId = Number.parseInt(attrByLocal(xf, "fillId") ?? "-1", 10);
    const borderId = Number.parseInt(attrByLocal(xf, "borderId") ?? "-1", 10);
    const numFmtId = Number.parseInt(attrByLocal(xf, "numFmtId") ?? "0", 10);
    const applyBorder = attrByLocal(xf, "applyBorder");
    const applyFill = attrByLocal(xf, "applyFill");
    const alignment = childByLocal(xf, "alignment");

    const hRaw = (attrByLocal(alignment, "horizontal") ?? "").toLowerCase();
    const vRaw = (attrByLocal(alignment, "vertical") ?? "").toLowerCase();
    const align: GridCellStyle["align"] =
      hRaw === "center" || hRaw === "centercontinuous"
        ? "center"
        : hRaw === "right"
          ? "right"
          : hRaw === "justify" || hRaw === "distributed"
            ? "justify"
            : hRaw === "left"
              ? "left"
              : undefined;
    const valign: GridCellStyle["valign"] =
      vRaw === "top" ? "top" : vRaw === "bottom" ? "bottom" : vRaw === "center" ? "middle" : undefined;
    const wrapRaw = attrByLocal(alignment, "wrapText");
    const wrap = wrapRaw === "1" || wrapRaw === "true" ? true : undefined;

    const merged: GridCellStyle = {
      ...(fontId >= 0 && fontId < fonts.length ? fonts[fontId] : {}),
      ...(applyFill !== "0" && fillId >= 0 && fillId < fills.length && fills[fillId]
        ? { bgColor: fills[fillId] }
        : {}),
      ...(applyBorder !== "0" && borderId >= 0 && borderId < borders.length ? borders[borderId] : {}),
      align,
      valign,
      wrap,
    };
    const numFmt = customFmts.get(numFmtId) ?? EXCEL_BUILTIN_NUMFMTS[numFmtId];
    cellXfs.push({ style: merged, numFmt });
  }

  return { cellXfs };
}

export async function parseOriginalXlsx(bytes: Uint8Array): Promise<OriginalGrid> {
  const entries = await unzipEntries(bytes);
  const workbookBytes = entries.get("xl/workbook.xml");
  if (!workbookBytes) {
    throw new Error("XLSX 缺少 xl/workbook.xml");
  }
  const workbookXml = parseXml(decodeTextBytes(workbookBytes));
  const rels = parseRelsMap(entries, "xl/_rels/workbook.xml.rels", "xl");
  const parsedStyles = parseXlsxStyles(entries);

  const sharedStrings: string[] = [];
  const ssBytes = entries.get("xl/sharedStrings.xml");
  if (ssBytes) {
    const ssXml = parseXml(decodeTextBytes(ssBytes));
    for (const si of childrenByLocal(ssXml, "si")) {
      sharedStrings.push(collectXmlText(si));
    }
  }

  const sheetsNode = childByLocal(workbookXml, "sheets");
  const sheetNodes = childrenByLocal(sheetsNode, "sheet");
  const sheets: GridSheet[] = [];

  for (const sheetNode of sheetNodes) {
    const name = attrByLocal(sheetNode, "name") ?? `Sheet${sheets.length + 1}`;
    const relId = relAttr(sheetNode, "id");
    const target = relId ? rels.get(relId) : undefined;
    const sheetBytes = target ? entries.get(target) : undefined;
    if (!sheetBytes) continue;

    const sheetXml = parseXml(decodeTextBytes(sheetBytes));
    const sheetView = childByLocal(childByLocal(sheetXml, "sheetViews"), "sheetView");
    const showGridAttr = attrByLocal(sheetView, "showGridLines");
    const showGridLines = showGridAttr !== "0" && showGridAttr !== "false";

    const colWidthMap = new Map<number, number>();
    for (const colNode of childrenByLocal(childByLocal(sheetXml, "cols"), "col")) {
      const minC = Number.parseInt(attrByLocal(colNode, "min") ?? "", 10);
      const maxC = Number.parseInt(attrByLocal(colNode, "max") ?? "", 10);
      const wRaw = Number.parseFloat(attrByLocal(colNode, "width") ?? "");
      if (Number.isFinite(minC) && Number.isFinite(maxC) && Number.isFinite(wRaw) && wRaw > 0) {
        const px = Math.round(Math.max(46, Math.min(420, wRaw * 7.8 + 14)));
        for (let c = minC - 1; c <= Math.min(maxC - 1, 199); c += 1) {
          colWidthMap.set(c, px);
        }
      }
    }

    const sheetData = childByLocal(sheetXml, "sheetData");
    const sparseRows = new Map<number, Map<number, string>>();
    const sparseStyles = new Map<number, Map<number, GridCellStyle>>();
    const rowHeightMap = new Map<number, number>();
    let maxRow = -1;
    let maxCol = -1;

    for (const rowNode of childrenByLocal(sheetData, "row")) {
      const explicitRow = Number.parseInt(attrByLocal(rowNode, "r") ?? "", 10);
      const rowIndex = Number.isFinite(explicitRow) && explicitRow >= 1 ? explicitRow - 1 : maxRow + 1;
      const htRaw = Number.parseFloat(attrByLocal(rowNode, "ht") ?? "");
      if (Number.isFinite(htRaw) && htRaw > 0) {
        rowHeightMap.set(rowIndex, Math.round(Math.max(22, Math.min(260, htRaw * 1.333))));
      }
      let autoCol = 0;

      for (const cellNode of childrenByLocal(rowNode, "c")) {
        const ref = attrByLocal(cellNode, "r");
        const parsedRef = ref ? parseCellRef(ref) : null;
        const r = parsedRef ? parsedRef.row : rowIndex;
        const c = parsedRef ? parsedRef.col : autoCol;
        autoCol = c + 1;

        const styleIdx = Number.parseInt(attrByLocal(cellNode, "s") ?? "-1", 10);
        const xfEntry =
          styleIdx >= 0 && styleIdx < parsedStyles.cellXfs.length
            ? parsedStyles.cellXfs[styleIdx]
            : undefined;

        const cellType = attrByLocal(cellNode, "t");
        let value = "";
        let isNumeric = false;
        if (cellType === "s") {
          const idx = Number.parseInt(collectXmlText(childByLocal(cellNode, "v")).trim(), 10);
          value = Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
        } else if (cellType === "inlineStr") {
          value = collectXmlText(childByLocal(cellNode, "is"));
        } else if (cellType === "b") {
          value = collectXmlText(childByLocal(cellNode, "v")).trim() === "1" ? "TRUE" : "FALSE";
        } else if (cellType === "str" || cellType === "e") {
          value = collectXmlText(childByLocal(cellNode, "v"));
        } else {
          const vText = collectXmlText(childByLocal(cellNode, "v")).trim();
          const fText = collectXmlText(childByLocal(cellNode, "f"));
          if (vText !== "") {
            isNumeric = !Number.isNaN(Number(vText));
            value = isNumeric ? formatExcelNumericValue(vText, xfEntry?.numFmt) : vText;
          } else {
            value = fText ? `=${fText}` : "";
          }
        }

        value = cleanSpreadsheetCell(value);
        if (value !== "" || ref) {
          let rowMap = sparseRows.get(r);
          if (!rowMap) {
            rowMap = new Map<number, string>();
            sparseRows.set(r, rowMap);
          }
          rowMap.set(c, value);
          if (xfEntry || isNumeric) {
            let styleRow = sparseStyles.get(r);
            if (!styleRow) {
              styleRow = new Map<number, GridCellStyle>();
              sparseStyles.set(r, styleRow);
            }
            styleRow.set(c, {
              ...(xfEntry?.style ?? {}),
              ...(isNumeric ? { isNumeric: true } : {}),
            });
          }
          if (r > maxRow) maxRow = r;
          if (c > maxCol) maxCol = c;
        }
      }
    }

    const merges: CellBounds[] = [];
    const mergeCellsNode = childByLocal(sheetXml, "mergeCells");
    for (const mergeNode of childrenByLocal(mergeCellsNode, "mergeCell")) {
      const ref = attrByLocal(mergeNode, "ref");
      const bounds = ref ? parseCellRange(ref) : null;
      if (bounds) {
        merges.push(bounds);
        if (bounds.r2 > maxRow) maxRow = bounds.r2;
        if (bounds.c2 > maxCol) maxCol = bounds.c2;
      }
    }

    const rowCount = Math.min(maxRow + 1, 5000);
    const colCount = Math.min(maxCol + 1, 200);
    const rows: string[][] = [];
    const styles: Array<Array<GridCellStyle | undefined>> = [];
    for (let r = 0; r < rowCount; r += 1) {
      const rowMap = sparseRows.get(r);
      const styleRow = sparseStyles.get(r);
      const line: string[] = [];
      const styleLine: Array<GridCellStyle | undefined> = [];
      for (let c = 0; c < colCount; c += 1) {
        line.push(rowMap?.get(c) ?? "");
        styleLine.push(styleRow?.get(c));
      }
      rows.push(line);
      styles.push(styleLine);
    }

    const colWidthsPx = Array.from({ length: colCount }, (_, c) => colWidthMap.get(c) ?? 0);
    const rowHeightsPx = Array.from({ length: rowCount }, (_, r) => rowHeightMap.get(r) ?? 0);

    sheets.push({
      name,
      rows,
      merges,
      styles,
      colWidthsPx: colWidthsPx.some((w) => w > 0) ? colWidthsPx : undefined,
      rowHeightsPx: rowHeightsPx.some((h) => h > 0) ? rowHeightsPx : undefined,
      showGridLines,
      hasNativeStyles: parsedStyles.cellXfs.length > 0,
    });
  }

  return { kind: "grid", sheets };
}

interface PptxXfrm {
  x: number;
  y: number;
  cx: number;
  cy: number;
  chX?: number;
  chY?: number;
  chCx?: number;
  chCy?: number;
}

interface PptxTextDefaults {
  align?: "left" | "center" | "right" | "justify";
  fontSizePt?: number;
  bold?: boolean;
  color?: string;
}

interface PptxPlaceholderStyle {
  xfrm?: PptxXfrm;
  defaults: PptxTextDefaults;
}

function getZipEntry(entries: Map<string, Uint8Array>, lowerIndex: Map<string, string>, path: string): Uint8Array | undefined {
  const direct = entries.get(path);
  if (direct) return direct;
  const key = lowerIndex.get(path.toLowerCase());
  return key ? entries.get(key) : undefined;
}

function parseRelsDetailed(
  entries: Map<string, Uint8Array>,
  lowerIndex: Map<string, string>,
  relsPath: string,
  baseDir: string,
): { byId: Map<string, { target: string; type: string }>; byTypeSuffix: (suffix: string) => string | undefined } {
  const byId = new Map<string, { target: string; type: string }>();
  const bytes = getZipEntry(entries, lowerIndex, relsPath);
  if (bytes) {
    const xml = parseXml(decodeTextBytes(bytes));
    for (const rel of descendantsByLocal(xml, "Relationship")) {
      const id = attrByLocal(rel, "Id");
      const target = attrByLocal(rel, "Target");
      const type = attrByLocal(rel, "Type") ?? "";
      const mode = attrByLocal(rel, "TargetMode");
      if (!id || !target || mode === "External") continue;
      byId.set(id, { target: resolveZipTarget(baseDir, target), type });
    }
  }
  return {
    byId,
    byTypeSuffix: (suffix: string) => {
      for (const entry of byId.values()) {
        if (entry.type.toLowerCase().endsWith(suffix.toLowerCase())) return entry.target;
      }
      return undefined;
    },
  };
}

function applyLumMods(hex: string, colorNode: XmlNode): string {
  const lumModRaw = attrByLocal(childByLocal(colorNode, "lumMod"), "val");
  const lumOffRaw = attrByLocal(childByLocal(colorNode, "lumOff"), "val");
  if (!lumModRaw && !lumOffRaw) return hex;
  const mod = lumModRaw ? Number.parseInt(lumModRaw, 10) / 100000 : 1;
  const off = lumOffRaw ? Number.parseInt(lumOffRaw, 10) / 100000 : 0;
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * mod + off * 255)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function parseThemeColors(entries: Map<string, Uint8Array>, lowerIndex: Map<string, string>, themePath?: string): Map<string, string> {
  const map = new Map<string, string>([
    ["dk1", "#1e293b"],
    ["lt1", "#ffffff"],
    ["dk2", "#1e3a8a"],
    ["lt2", "#f1f5f9"],
    ["accent1", "#2563eb"],
    ["accent2", "#dc2626"],
    ["accent3", "#16a34a"],
    ["accent4", "#7c3aed"],
    ["accent5", "#0891b2"],
    ["accent6", "#ea580c"],
  ]);
  const bytes = themePath
    ? getZipEntry(entries, lowerIndex, themePath)
    : getZipEntry(entries, lowerIndex, "ppt/theme/theme1.xml");
  if (bytes) {
    const xml = parseXml(decodeTextBytes(bytes));
    const clrScheme = descendantsByLocal(xml, "clrScheme")[0];
    if (clrScheme) {
      for (const slot of clrScheme.children) {
        const srgb = childByLocal(slot, "srgbClr");
        const sys = childByLocal(slot, "sysClr");
        const hex = normalizeHexColor(attrByLocal(srgb, "val") ?? attrByLocal(sys, "lastClr"));
        if (hex) map.set(slot.localName, hex);
      }
    }
  }
  map.set("tx1", map.get("dk1") ?? "#1e293b");
  map.set("tx2", map.get("dk2") ?? "#1e3a8a");
  map.set("bg1", map.get("lt1") ?? "#ffffff");
  map.set("bg2", map.get("lt2") ?? "#f1f5f9");
  return map;
}

function resolveColorNode(container: XmlNode | undefined, themeColors: Map<string, string>): string | undefined {
  if (!container) return undefined;
  const srgb = childByLocal(container, "srgbClr");
  if (srgb) {
    const hex = normalizeHexColor(attrByLocal(srgb, "val"));
    return hex ? applyLumMods(hex, srgb) : undefined;
  }
  const scheme = childByLocal(container, "schemeClr");
  if (scheme) {
    const val = attrByLocal(scheme, "val");
    const hex = val ? themeColors.get(val) : undefined;
    return hex ? applyLumMods(hex, scheme) : undefined;
  }
  const sys = childByLocal(container, "sysClr");
  if (sys) {
    const hex = normalizeHexColor(attrByLocal(sys, "lastClr"));
    return hex ? applyLumMods(hex, sys) : undefined;
  }
  return undefined;
}

function resolveFillCss(container: XmlNode | undefined, themeColors: Map<string, string>): string | undefined {
  if (!container) return undefined;
  if (childByLocal(container, "noFill")) return undefined;
  const solid = childByLocal(container, "solidFill");
  if (solid) return resolveColorNode(solid, themeColors);
  const grad = childByLocal(container, "gradFill");
  if (grad) {
    const gsLst = childByLocal(grad, "gsLst");
    const stops = childrenByLocal(gsLst, "gs")
      .map((gs) => {
        const pos = Number.parseInt(attrByLocal(gs, "pos") ?? "0", 10) / 1000;
        const color = resolveColorNode(gs, themeColors);
        return color ? `${color} ${Math.max(0, Math.min(100, pos))}%` : null;
      })
      .filter((s): s is string => Boolean(s));
    if (stops.length >= 2) {
      const lin = childByLocal(grad, "lin");
      const ang = Number.parseInt(attrByLocal(lin, "ang") ?? "5400000", 10) / 60000;
      const cssDeg = Number.isFinite(ang) ? Math.round((ang + 90) % 360) : 180;
      return `linear-gradient(${cssDeg}deg, ${stops.join(", ")})`;
    }
    if (stops.length === 1) return stops[0].split(" ")[0];
  }
  return undefined;
}

function parsePptxBackground(
  xml: XmlNode | undefined,
  entries: Map<string, Uint8Array>,
  lowerIndex: Map<string, string>,
  rels: Map<string, { target: string; type: string }>,
  themeColors: Map<string, string>,
): PptxBackground | undefined {
  const cSld = childByLocal(xml, "cSld");
  const bg = childByLocal(cSld, "bg");
  if (!bg) return undefined;
  const bgPr = childByLocal(bg, "bgPr");
  if (bgPr) {
    const blipFill = childByLocal(bgPr, "blipFill");
    if (blipFill) {
      const blip = descendantsByLocal(blipFill, "blip")[0];
      const rId = relAttr(blip, "embed");
      const target = rId ? rels.get(rId)?.target : undefined;
      const bytes = target ? getZipEntry(entries, lowerIndex, target) : undefined;
      const mime = target ? imageMimeFromPath(target) : undefined;
      if (bytes && mime) return { image: { bytes, mime } };
    }
    const fill = resolveFillCss(bgPr, themeColors);
    if (fill) {
      return fill.startsWith("linear-gradient") ? { gradient: fill } : { color: fill };
    }
  }
  const bgRef = childByLocal(bg, "bgRef");
  if (bgRef) {
    const color = resolveColorNode(bgRef, themeColors);
    if (color) return { color };
  }
  return undefined;
}

function extractPptxXfrm(node: XmlNode): PptxXfrm | null {
  const xfrm =
    childByLocal(childByLocal(node, "spPr"), "xfrm") ??
    childByLocal(childByLocal(node, "grpSpPr"), "xfrm") ??
    childByLocal(node, "xfrm");
  if (!xfrm) return null;
  const off = childByLocal(xfrm, "off");
  const ext = childByLocal(xfrm, "ext");
  const x = Number.parseFloat(attrByLocal(off, "x") ?? "");
  const y = Number.parseFloat(attrByLocal(off, "y") ?? "");
  const cx = Number.parseFloat(attrByLocal(ext, "cx") ?? "");
  const cy = Number.parseFloat(attrByLocal(ext, "cy") ?? "");
  if (![x, y, cx, cy].every(Number.isFinite) || cx <= 0 || cy <= 0) return null;

  const chOff = childByLocal(xfrm, "chOff");
  const chExt = childByLocal(xfrm, "chExt");
  if (chOff && chExt) {
    const chX = Number.parseFloat(attrByLocal(chOff, "x") ?? "");
    const chY = Number.parseFloat(attrByLocal(chOff, "y") ?? "");
    const chCx = Number.parseFloat(attrByLocal(chExt, "cx") ?? "");
    const chCy = Number.parseFloat(attrByLocal(chExt, "cy") ?? "");
    if ([chX, chY, chCx, chCy].every(Number.isFinite) && chCx > 0 && chCy > 0) {
      return { x, y, cx, cy, chX, chY, chCx, chCy };
    }
  }
  return { x, y, cx, cy };
}

function parseAlignAttr(algn?: string): PptxParagraph["align"] {
  if (algn === "ctr") return "center";
  if (algn === "r") return "right";
  if (algn === "just") return "justify";
  if (algn === "l") return "left";
  return undefined;
}

function extractLevelDefaults(
  styleContainer: XmlNode | undefined,
  themeColors: Map<string, string>,
): PptxTextDefaults {
  if (!styleContainer) return {};
  const lvl1 = childByLocal(styleContainer, "lvl1pPr") ?? childByLocal(styleContainer, "defPPr");
  if (!lvl1) return {};
  const defRPr = childByLocal(lvl1, "defRPr");
  const szRaw = attrByLocal(defRPr, "sz");
  const fontSizePt = szRaw ? Number.parseInt(szRaw, 10) / 100 : undefined;
  const bAttr = attrByLocal(defRPr, "b");
  const bold = bAttr === "1" ? true : bAttr === "0" ? false : undefined;
  const color = resolveColorNode(childByLocal(defRPr, "solidFill"), themeColors);
  return {
    align: parseAlignAttr(attrByLocal(lvl1, "algn")),
    fontSizePt: fontSizePt && Number.isFinite(fontSizePt) ? fontSizePt : undefined,
    bold,
    color,
  };
}

function placeholderKey(phNode: XmlNode | undefined): { type: string; idx: string } | null {
  if (!phNode) return null;
  const type = attrByLocal(phNode, "type") ?? "";
  const idx = attrByLocal(phNode, "idx") ?? "";
  return { type, idx };
}

function collectPlaceholderStyles(
  xml: XmlNode | undefined,
  themeColors: Map<string, string>,
): Map<string, PptxPlaceholderStyle> {
  const map = new Map<string, PptxPlaceholderStyle>();
  if (!xml) return map;
  const spTree = childByLocal(childByLocal(xml, "cSld"), "spTree");
  if (!spTree) return map;
  for (const sp of childrenByLocal(spTree, "sp")) {
    const ph = descendantsByLocal(childByLocal(sp, "nvSpPr"), "ph")[0];
    const key = placeholderKey(ph);
    if (!key) continue;
    const xfrm = extractPptxXfrm(sp) ?? undefined;
    const lstStyle = childByLocal(childByLocal(sp, "txBody"), "lstStyle");
    const defaults = extractLevelDefaults(lstStyle, themeColors);
    const entry: PptxPlaceholderStyle = { xfrm, defaults };
    if (key.type && key.idx) map.set(`${key.type}#${key.idx}`, entry);
    if (key.idx) map.set(`idx:${key.idx}`, entry);
    if (key.type) map.set(`type:${key.type}`, entry);
  }
  return map;
}

function parsePptxParagraphs(
  txBody: XmlNode,
  themeColors: Map<string, string>,
  inherited: PptxTextDefaults,
): PptxParagraph[] {
  const lstDefaults = extractLevelDefaults(childByLocal(txBody, "lstStyle"), themeColors);
  const baseDefaults: PptxTextDefaults = {
    align: lstDefaults.align ?? inherited.align,
    fontSizePt: lstDefaults.fontSizePt ?? inherited.fontSizePt,
    bold: lstDefaults.bold ?? inherited.bold,
    color: lstDefaults.color ?? inherited.color,
  };

  const paragraphs: PptxParagraph[] = [];
  for (const pNode of childrenByLocal(txBody, "p")) {
    const pPr = childByLocal(pNode, "pPr");
    const align = parseAlignAttr(attrByLocal(pPr, "algn")) ?? baseDefaults.align;
    const lvlRaw = attrByLocal(pPr, "lvl");
    const level = lvlRaw ? Math.max(0, Math.min(4, Number.parseInt(lvlRaw, 10) || 0)) : 0;
    const hasBullet =
      !childByLocal(pPr, "buNone") &&
      Boolean(childByLocal(pPr, "buChar") || childByLocal(pPr, "buAutoNum") || level > 0);
    const pDefRPr = childByLocal(pPr, "defRPr");
    const pDefColor = resolveColorNode(childByLocal(pDefRPr, "solidFill"), themeColors);
    const pDefSz = attrByLocal(pDefRPr, "sz");
    const pDefFont = pDefSz ? Number.parseInt(pDefSz, 10) / 100 : undefined;

    const runs: DocxRun[] = [];
    for (const child of pNode.children) {
      if (child.localName === "r" || child.localName === "fld") {
        const text = collectXmlText(childByLocal(child, "t"));
        if (!text) continue;
        const rPr = childByLocal(child, "rPr");
        const szRaw = attrByLocal(rPr, "sz");
        const parsedFont = szRaw ? Number.parseInt(szRaw, 10) / 100 : undefined;
        const fontSizePt = parsedFont ?? pDefFont ?? baseDefaults.fontSizePt;
        const bAttr = attrByLocal(rPr, "b");
        const bold = bAttr === "1" ? true : bAttr === "0" ? false : baseDefaults.bold;
        const italic = attrByLocal(rPr, "i") === "1";
        const color =
          resolveColorNode(childByLocal(rPr, "solidFill"), themeColors) ?? pDefColor ?? baseDefaults.color;
        runs.push({
          text,
          bold: bold || undefined,
          italic: italic || undefined,
          color,
          fontSizePt: fontSizePt && Number.isFinite(fontSizePt) ? fontSizePt : undefined,
        });
      } else if (child.localName === "br") {
        runs.push({ text: "\n" });
      }
    }
    if (runs.length > 0) {
      paragraphs.push({ align, bullet: hasBullet || undefined, level: level || undefined, runs });
    }
  }
  return paragraphs;
}

export async function parseOriginalPptx(bytes: Uint8Array): Promise<OriginalPptx> {
  const entries = await unzipEntries(bytes);
  const lowerIndex = new Map<string, string>();
  for (const key of entries.keys()) lowerIndex.set(key.toLowerCase(), key);

  const presBytes = getZipEntry(entries, lowerIndex, "ppt/presentation.xml");
  if (!presBytes) {
    throw new Error("PPTX 缺少 ppt/presentation.xml");
  }
  const presXml = parseXml(decodeTextBytes(presBytes));
  const presRels = parseRelsDetailed(entries, lowerIndex, "ppt/_rels/presentation.xml.rels", "ppt");

  const sldSz = childByLocal(presXml, "sldSz");
  const slideW = Number.parseFloat(attrByLocal(sldSz, "cx") ?? "") || 9144000;
  const slideH = Number.parseFloat(attrByLocal(sldSz, "cy") ?? "") || 6858000;
  const widthPx = 960;
  const heightPx = Math.max(240, Math.round((widthPx * slideH) / slideW));

  const sldIdLst = childByLocal(presXml, "sldIdLst");
  const slides: PptxSlide[] = [];

  const partXmlCache = new Map<string, XmlNode>();
  const partRelsCache = new Map<string, ReturnType<typeof parseRelsDetailed>>();
  const loadPartXml = (path: string): XmlNode | undefined => {
    const cached = partXmlCache.get(path);
    if (cached) return cached;
    const raw = getZipEntry(entries, lowerIndex, path);
    if (!raw) return undefined;
    const xml = parseXml(decodeTextBytes(raw));
    partXmlCache.set(path, xml);
    return xml;
  };
  const loadPartRels = (path: string) => {
    const cached = partRelsCache.get(path);
    if (cached) return cached;
    const dir = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const name = path.slice(path.lastIndexOf("/") + 1);
    const parsed = parseRelsDetailed(entries, lowerIndex, `${dir}/_rels/${name}.rels`, dir);
    partRelsCache.set(path, parsed);
    return parsed;
  };

  const defaultThemeColors = parseThemeColors(entries, lowerIndex, presRels.byTypeSuffix("/theme"));

  const appendShapes = (
    container: XmlNode | undefined,
    partRels: Map<string, { target: string; type: string }>,
    themeColors: Map<string, string>,
    skipPlaceholders: boolean,
    layoutPh: Map<string, PptxPlaceholderStyle>,
    masterPh: Map<string, PptxPlaceholderStyle>,
    masterTxStyles: { title: PptxTextDefaults; body: PptxTextDefaults; other: PptxTextDefaults },
    elements: PptxElement[],
    sx = 1,
    sy = 1,
    ox = 0,
    oy = 0,
  ) => {
    if (!container) return;
    for (const child of container.children) {
      if (child.localName === "grpSp") {
        const xfrm = extractPptxXfrm(child);
        if (xfrm && xfrm.chCx && xfrm.chCy) {
          const gsx = xfrm.cx / xfrm.chCx;
          const gsy = xfrm.cy / xfrm.chCy;
          const gox = xfrm.x - (xfrm.chX ?? 0) * gsx;
          const goy = xfrm.y - (xfrm.chY ?? 0) * gsy;
          appendShapes(
            child,
            partRels,
            themeColors,
            skipPlaceholders,
            layoutPh,
            masterPh,
            masterTxStyles,
            elements,
            sx * gsx,
            sy * gsy,
            sx * gox + ox,
            sy * goy + oy,
          );
        }
        continue;
      }

      const phNode =
        child.localName === "sp" ? descendantsByLocal(childByLocal(child, "nvSpPr"), "ph")[0] : undefined;
      if (skipPlaceholders && phNode) continue;

      const phKey = placeholderKey(phNode);
      const lookupPh = (map: Map<string, PptxPlaceholderStyle>) => {
        if (!phKey) return undefined;
        return (
          (phKey.type && phKey.idx ? map.get(`${phKey.type}#${phKey.idx}`) : undefined) ??
          (phKey.idx ? map.get(`idx:${phKey.idx}`) : undefined) ??
          (phKey.type ? map.get(`type:${phKey.type}`) : undefined)
        );
      };
      const lPh = lookupPh(layoutPh);
      const mPh = lookupPh(masterPh);

      const xfrm = extractPptxXfrm(child) ?? lPh?.xfrm ?? mPh?.xfrm;
      if (!xfrm) continue;
      const left = ((xfrm.x * sx + ox) / slideW) * 100;
      const top = ((xfrm.y * sy + oy) / slideH) * 100;
      const width = ((xfrm.cx * sx) / slideW) * 100;
      const height = ((xfrm.cy * sy) / slideH) * 100;

      if (child.localName === "pic") {
        const blip = descendantsByLocal(child, "blip")[0];
        const rId = relAttr(blip, "embed");
        const target = rId ? partRels.get(rId)?.target : undefined;
        const imgBytes = target ? getZipEntry(entries, lowerIndex, target) : undefined;
        const mime = target ? imageMimeFromPath(target) : undefined;
        if (imgBytes && mime) {
          const cNvPr = descendantsByLocal(child, "cNvPr")[0];
          elements.push({
            kind: "image",
            left,
            top,
            width,
            height,
            bytes: imgBytes,
            mime,
            alt: attrByLocal(cNvPr, "descr") || attrByLocal(cNvPr, "name") || undefined,
          });
        }
      } else if (child.localName === "graphicFrame") {
        const tbl = descendantsByLocal(child, "tbl")[0];
        if (tbl) {
          const rows: string[][] = [];
          for (const tr of childrenByLocal(tbl, "tr")) {
            const row: string[] = [];
            for (const tc of childrenByLocal(tr, "tc")) {
              row.push(collectXmlText(tc).replace(/\s+/g, " ").trim());
            }
            rows.push(row);
          }
          if (rows.length > 0) {
            elements.push({ kind: "table", left, top, width, height, rows });
          }
        }
      } else if (child.localName === "sp" || child.localName === "cxnSp") {
        const spPr = childByLocal(child, "spPr");
        const fill = resolveFillCss(spPr, themeColors);
        const ln = childByLocal(spPr, "ln");
        const stroke = ln && !childByLocal(ln, "noFill") ? resolveColorNode(childByLocal(ln, "solidFill"), themeColors) : undefined;
        const lnW = Number.parseInt(attrByLocal(ln, "w") ?? "", 10);
        const strokeWidthPx = Number.isFinite(lnW) && lnW > 0 ? Math.max(1, Math.round(lnW / 12700)) : stroke ? 1 : undefined;

        const txBody = childByLocal(child, "txBody");
        const isTitle = phKey?.type === "title" || phKey?.type === "ctrTitle";
        const isSubTitle = phKey?.type === "subTitle";
        const masterFallback = isTitle
          ? masterTxStyles.title
          : phKey
            ? masterTxStyles.body
            : masterTxStyles.other;
        const inherited: PptxTextDefaults = {
          align:
            lPh?.defaults.align ??
            mPh?.defaults.align ??
            masterFallback.align ??
            (phKey?.type === "ctrTitle" || isSubTitle ? "center" : undefined),
          fontSizePt:
            lPh?.defaults.fontSizePt ??
            mPh?.defaults.fontSizePt ??
            masterFallback.fontSizePt ??
            (isTitle ? 36 : isSubTitle ? 22 : undefined),
          bold: lPh?.defaults.bold ?? mPh?.defaults.bold ?? masterFallback.bold ?? (isTitle ? true : undefined),
          color: lPh?.defaults.color ?? mPh?.defaults.color ?? masterFallback.color,
        };

        const paragraphs = txBody ? parsePptxParagraphs(txBody, themeColors, inherited) : [];
        if (paragraphs.length > 0) {
          const anchorAttr = attrByLocal(childByLocal(txBody, "bodyPr"), "anchor");
          const valign: "top" | "middle" | "bottom" =
            anchorAttr === "ctr" ? "middle" : anchorAttr === "b" ? "bottom" : "top";
          elements.push({
            kind: "text",
            left,
            top,
            width,
            height,
            fill,
            stroke,
            strokeWidthPx,
            valign,
            paragraphs,
          });
        } else if (fill || stroke) {
          elements.push({
            kind: "shape",
            left,
            top,
            width,
            height,
            fill,
            stroke,
            strokeWidthPx,
          });
        }
      }
    }
  };

  for (const sldId of childrenByLocal(sldIdLst, "sldId")) {
    const relId = relAttr(sldId, "id");
    const slidePath = relId ? presRels.byId.get(relId)?.target : undefined;
    const slideXml = slidePath ? loadPartXml(slidePath) : undefined;
    if (!slidePath || !slideXml) continue;

    const pageNo = slides.length + 1;
    const slideRels = loadPartRels(slidePath);
    const layoutPath = slideRels.byTypeSuffix("/slideLayout");
    const layoutXml = layoutPath ? loadPartXml(layoutPath) : undefined;
    const layoutRels = layoutPath ? loadPartRels(layoutPath) : undefined;
    const masterPath = layoutRels?.byTypeSuffix("/slideMaster");
    const masterXml = masterPath ? loadPartXml(masterPath) : undefined;
    const masterRels = masterPath ? loadPartRels(masterPath) : undefined;

    const themePath = masterRels?.byTypeSuffix("/theme");
    const themeColors = themePath ? parseThemeColors(entries, lowerIndex, themePath) : defaultThemeColors;

    const background =
      parsePptxBackground(slideXml, entries, lowerIndex, slideRels.byId, themeColors) ??
      (layoutRels ? parsePptxBackground(layoutXml, entries, lowerIndex, layoutRels.byId, themeColors) : undefined) ??
      (masterRels ? parsePptxBackground(masterXml, entries, lowerIndex, masterRels.byId, themeColors) : undefined);

    const txStyles = childByLocal(masterXml, "txStyles");
    const masterTxStyles = {
      title: extractLevelDefaults(childByLocal(txStyles, "titleStyle"), themeColors),
      body: extractLevelDefaults(childByLocal(txStyles, "bodyStyle"), themeColors),
      other: extractLevelDefaults(childByLocal(txStyles, "otherStyle"), themeColors),
    };
    const masterPh = collectPlaceholderStyles(masterXml, themeColors);
    const layoutPh = collectPlaceholderStyles(layoutXml, themeColors);

    const showSlideMaster = attrByLocal(slideXml, "showMasterSp") !== "0";
    const showLayoutMaster = attrByLocal(layoutXml, "showMasterSp") !== "0";
    const elements: PptxElement[] = [];

    if (showSlideMaster && showLayoutMaster && masterXml && masterRels) {
      appendShapes(
        childByLocal(childByLocal(masterXml, "cSld"), "spTree"),
        masterRels.byId,
        themeColors,
        true,
        layoutPh,
        masterPh,
        masterTxStyles,
        elements,
      );
    }
    if (showSlideMaster && layoutXml && layoutRels) {
      appendShapes(
        childByLocal(childByLocal(layoutXml, "cSld"), "spTree"),
        layoutRels.byId,
        themeColors,
        true,
        layoutPh,
        masterPh,
        masterTxStyles,
        elements,
      );
    }
    appendShapes(
      childByLocal(childByLocal(slideXml, "cSld"), "spTree"),
      slideRels.byId,
      themeColors,
      false,
      layoutPh,
      masterPh,
      masterTxStyles,
      elements,
    );

    slides.push({ pageNo, background, elements });
  }

  if (!slides.length) {
    throw new Error("未解析到 PPTX 幻灯片内容");
  }

  return { kind: "pptx", widthPx, heightPx, slides };
}

/** 从工作表资产说明中提取合并单元格范围（例如 "工作表 Sheet3；合并区域: F7:F10, A1:E1"） */
export function parseMergedRangesFromCaption(caption?: string): CellBounds[] {
  if (!caption) return [];
  const match = /合并区域\s*[:：]\s*(.+)$/.exec(caption);
  if (!match) return [];
  const merges: CellBounds[] = [];
  for (const token of match[1].split(/[,，\s]+/)) {
    const bounds = parseCellRange(token);
    if (bounds) merges.push(bounds);
  }
  return merges;
}

/** 将后端返回的单个工作表 CSV/TSV 预览文本组装为交互式电子表格结构（用于 .xls 等旧版表格） */
export function parseGridPreviewDocument(
  text: string,
  activeSheetName: string | undefined,
  caption: string | undefined,
  allSheetNames: string[],
): OriginalGrid | null {
  const firstLine = text.split(/\r?\n/)[0] ?? "";
  const delimiter = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
  const rows = parseDelimitedText(text, delimiter);
  if (!rows.length) return null;

  const merges = parseMergedRangesFromCaption(caption);
  let maxRow = rows.length - 1;
  let maxCol = rows.reduce((max, row) => Math.max(max, row.length - 1), 0);
  for (const m of merges) {
    if (m.r2 > maxRow) maxRow = m.r2;
    if (m.c2 > maxCol) maxCol = m.c2;
  }
  const colCount = Math.min(maxCol + 1, 200);
  const rowCount = Math.min(maxRow + 1, 5000);
  const normalizedRows: string[][] = [];
  for (let r = 0; r < rowCount; r += 1) {
    const src = rows[r] ?? [];
    const line: string[] = [];
    for (let c = 0; c < colCount; c += 1) {
      line.push(src[c] ?? "");
    }
    normalizedRows.push(line);
  }

  const currentName = activeSheetName || allSheetNames[0] || "Sheet1";
  const uniqueNames = allSheetNames.length
    ? Array.from(new Set(allSheetNames.includes(currentName) ? allSheetNames : [currentName, ...allSheetNames]))
    : [currentName];

  const sheets: GridSheet[] = uniqueNames.map((name) =>
    name === currentName
      ? { name, rows: normalizedRows, merges }
      : { name, rows: [], merges: [] },
  );

  return { kind: "grid", sheets };
}

export async function parseOriginalDocument(
  bytes: Uint8Array,
  format: OriginalFormat,
): Promise<ParsedOriginalDoc> {
  switch (format) {
    case "docx":
      return parseOriginalDocx(bytes);
    case "xlsx":
      return parseOriginalXlsx(bytes);
    case "pptx":
      return parseOriginalPptx(bytes);
    case "txt":
    case "md": {
      const text = decodeTextBytes(bytes);
      return {
        kind: "text",
        isMarkdown: format === "md",
        lines: text.split(/\r?\n/),
      };
    }
    case "html":
      return {
        kind: "html",
        rawHtml: decodeTextBytes(bytes),
      };
    case "csv": {
      const text = decodeTextBytes(bytes);
      const firstLine = text.split(/\r?\n/)[0] ?? "";
      const delimiter = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
      const rows = parseDelimitedText(text, delimiter);
      return {
        kind: "grid",
        sheets: [{ rows, merges: [] }],
      };
    }
  }
}
