import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { encodeDocxNodeClass, tagDocxBodyChildren } from "./DocxRichView";
import {
  columnLabel,
  detectOriginalFormat,
  isLegacyBinaryFormat,
  parseCellRange,
  parseGridPreviewDocument,
  parseLineRange,
  parseMarkdownBlocks,
  parseOriginalDocument,
} from "./originalDoc";

const datasetPath = (name: string) => resolve(process.cwd(), "..", "evaluation", "datasets", name);

describe("originalDoc helpers", () => {
  it("detects formats for browser original rendering vs page-image / legacy fallback", () => {
    expect(detectOriginalFormat("DOC-DOCX-001.docx", "DOCX")).toBe("docx");
    expect(detectOriginalFormat("report.md")).toBe("md");
    expect(detectOriginalFormat("notes.txt")).toBe("txt");
    expect(detectOriginalFormat("page.html")).toBe("html");
    expect(detectOriginalFormat("data.csv")).toBe("csv");
    expect(detectOriginalFormat("sheet.xlsx")).toBe("xlsx");
    expect(detectOriginalFormat("deck.pptx")).toBe("pptx");

    expect(detectOriginalFormat("scan.pdf", "PDF")).toBeNull();
    expect(detectOriginalFormat("photo.jpg", "JPEG")).toBeNull();
    expect(detectOriginalFormat("legacy.doc", "DOC")).toBeNull();

    expect(isLegacyBinaryFormat("legacy.doc", "DOC")).toBe(true);
    expect(isLegacyBinaryFormat("legacy.xls")).toBe(true);
    expect(isLegacyBinaryFormat("legacy.ppt")).toBe(true);
    expect(isLegacyBinaryFormat("modern.docx")).toBe(false);
  });

  it("parses line ranges and Excel cell ranges accurately", () => {
    expect(parseLineRange("line:5-8")).toEqual({ start: 5, end: 8 });
    expect(parseLineRange("line:12")).toEqual({ start: 12, end: 12 });
    expect(parseLineRange("paragraph:3")).toBeNull();

    expect(parseCellRange("A1:E10")).toEqual({ r1: 0, c1: 0, r2: 9, c2: 4 });
    expect(parseCellRange("AA2")).toEqual({ r1: 1, c1: 26, r2: 1, c2: 26 });
    expect(parseCellRange("bad")).toBeNull();
    expect(columnLabel(0)).toBe("A");
    expect(columnLabel(26)).toBe("AA");
  });
});

describe("originalDoc real dataset parsing", () => {
  it("parses DOC-DOCX-001.docx with headings, embedded image at paragraph:11, and table", async () => {
    const bytes = new Uint8Array(readFileSync(datasetPath("DOC-DOCX-001.docx")));
    const parsed = await parseOriginalDocument(bytes, "docx");
    expect(parsed.kind).toBe("docx");
    if (parsed.kind !== "docx") return;

    const p1 = parsed.elements.find((el) => el.kind === "paragraph" && el.nodePath === "paragraph:1");
    expect(p1?.kind).toBe("paragraph");
    if (p1?.kind === "paragraph") {
      expect(p1.runs.map((r) => r.text).join("")).toContain("校园网络质量调查报告");
      expect(p1.headingLevel).toBe(1);
    }

    const p11 = parsed.elements.find((el) => el.kind === "paragraph" && el.nodePath === "paragraph:11");
    expect(p11?.kind).toBe("paragraph");
    if (p11?.kind === "paragraph") {
      expect(p11.images.length).toBeGreaterThan(0);
      expect(p11.images[0].mime).toBe("image/png");
      expect(p11.images[0].bytes.byteLength).toBeGreaterThan(100);
    }

    const table1 = parsed.elements.find((el) => el.kind === "table" && el.nodePath === "table:1");
    expect(table1?.kind).toBe("table");
    if (table1?.kind === "table") {
      expect(table1.rows.length).toBeGreaterThan(1);
    }
    expect(parsed.rawBytes?.byteLength).toBe(bytes.byteLength);
    expect(parsed.bodySlots?.some((slot) => slot.nodePath === "paragraph:1")).toBe(true);
    expect(parsed.bodySlots?.some((slot) => slot.nodePath === "table:1")).toBe(true);
  });

  it("tags docx-preview body children accurately while skipping sdt content controls", () => {
    const bodyChildren: Array<{ type: string; className?: string }> = [
      { type: "paragraph" }, // 顶层 paragraph:1
      { type: "paragraph" }, // 来自 <w:sdt> 目录，不应占号
      { type: "paragraph" }, // 来自 <w:sdt> 目录，不应占号
      { type: "paragraph" }, // 顶层 paragraph:2
      { type: "table" }, // 顶层 table:1
    ];
    tagDocxBodyChildren(bodyChildren, [
      { kind: "paragraph", nodePath: "paragraph:1" },
      { kind: "paragraph" },
      { kind: "paragraph" },
      { kind: "paragraph", nodePath: "paragraph:2" },
      { kind: "table", nodePath: "table:1" },
    ]);

    expect(bodyChildren[0].className).toContain(encodeDocxNodeClass("paragraph:1"));
    expect(bodyChildren[1].className).toBeUndefined();
    expect(bodyChildren[2].className).toBeUndefined();
    expect(bodyChildren[3].className).toContain(encodeDocxNodeClass("paragraph:2"));
    expect(bodyChildren[4].className).toContain(encodeDocxNodeClass("table:1"));
  });

  it("parses DOC-FORMULA-001.docx and extracts readable OMML formulas", async () => {
    const bytes = new Uint8Array(readFileSync(datasetPath("DOC-FORMULA-001.docx")));
    const parsed = await parseOriginalDocument(bytes, "docx");
    expect(parsed.kind).toBe("docx");
    if (parsed.kind !== "docx") return;

    const formulas = parsed.elements.flatMap((el) => (el.kind === "paragraph" ? el.formulas : []));
    expect(formulas.length).toBeGreaterThan(0);
    expect(formulas.some((expr) => expr.includes("/") || expr.includes("^") || expr.includes("√"))).toBe(true);
  });

  it("parses XLS-XLSX-001.xlsx with sheets and cell values", async () => {
    const bytes = new Uint8Array(readFileSync(datasetPath("XLS-XLSX-001.xlsx")));
    const parsed = await parseOriginalDocument(bytes, "xlsx");
    expect(parsed.kind).toBe("grid");
    if (parsed.kind !== "grid") return;

    expect(parsed.sheets.length).toBeGreaterThan(0);
    expect(parsed.sheets[0].name).toBeTruthy();
    expect(parsed.sheets[0].rows.length).toBeGreaterThan(1);
  });

  it("parses PPT-PPTX-001.pptx with slides and positioned shapes", async () => {
    const bytes = new Uint8Array(readFileSync(datasetPath("PPT-PPTX-001.pptx")));
    const parsed = await parseOriginalDocument(bytes, "pptx");
    expect(parsed.kind).toBe("pptx");
    if (parsed.kind !== "pptx") return;

    expect(parsed.slides.length).toBeGreaterThan(0);
    expect(parsed.widthPx).toBe(960);
    expect(parsed.heightPx).toBeGreaterThan(300);
    expect(parsed.slides[0].elements.length).toBeGreaterThan(0);
  });

  it("parses TXT, MD, CSV, and HTML originals cleanly", async () => {
    const txt = await parseOriginalDocument(new Uint8Array(readFileSync(datasetPath("TXT-TXT-001.txt"))), "txt");
    expect(txt.kind).toBe("text");
    if (txt.kind === "text") expect(txt.lines.length).toBeGreaterThan(3);

    const md = await parseOriginalDocument(new Uint8Array(readFileSync(datasetPath("MD-MD-001.md"))), "md");
    expect(md.kind).toBe("text");
    if (md.kind === "text") expect(md.isMarkdown).toBe(true);

    const csv = await parseOriginalDocument(new Uint8Array(readFileSync(datasetPath("CSV-CSV-001.csv"))), "csv");
    expect(csv.kind).toBe("grid");
    if (csv.kind === "grid") expect(csv.sheets[0].rows.length).toBeGreaterThan(1);

    const html = await parseOriginalDocument(new Uint8Array(readFileSync(datasetPath("HTM-HTML-001.html"))), "html");
    expect(html.kind).toBe("html");
    if (html.kind === "html") expect(html.rawHtml).toContain("校园网络使用指南");
  });

  it("parses Markdown GFM tables, formulas, quotes, and code with exact line ranges", () => {
    const lines = [
      "# 标题",
      "",
      "| 成员 | 角色 |",
      "|---|---|",
      "| 甲 | 架构 |",
      "| 乙 | 后端 |",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "> 引用说明",
    ];
    const blocks = parseMarkdownBlocks(lines);
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "table", "formula", "quote"]);
    const table = blocks[1];
    expect(table.kind === "table" && table.headers).toEqual(["成员", "角色"]);
    expect(table.kind === "table" && table.rows).toHaveLength(2);
    expect([table.startLine, table.endLine]).toEqual([3, 6]);
    const formula = blocks[2];
    expect(formula.kind === "formula" && formula.expr).toBe("E = mc^2");
  });

  it("parses legacy Excel CSV preview with merged cells and cleans _x000D_", () => {
    const csv = '课表标题,,,\n节次,星期一,"编译原理_x000D_\n张昕_x000D_\n8-13周",星期三\n';
    const doc = parseGridPreviewDocument(
      csv,
      "Sheet3",
      "工作表 Sheet3；合并区域: A1:D1, B2:B3",
      ["Sheet3", "Sheet1"],
    );
    expect(doc).not.toBeNull();
    expect(doc?.sheets.map((s) => s.name)).toEqual(["Sheet3", "Sheet1"]);
    expect(doc?.sheets[0].rows[1][2]).toBe("编译原理\n张昕\n8-13周");
    expect(doc?.sheets[0].merges).toEqual([
      { r1: 0, c1: 0, r2: 0, c2: 3 },
      { r1: 1, c1: 1, r2: 2, c2: 1 },
    ]);
  });
});
