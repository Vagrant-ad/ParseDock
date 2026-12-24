import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DocxRichView } from "./DocxRichView";
import {
  bboxRect,
  BLOCK_TYPE_LABELS,
  pageEntries,
  sortedAnchors,
  sortedBlocks,
  type AnchorEntry,
  type RectPercent,
} from "./model";
import {
  columnLabel,
  parseCellRange,
  parseLineRange,
  parseMarkdownBlocks,
  type CellBounds,
  type DocxParagraph,
  type DocxRun,
  type DocxTable,
  type OriginalDocx,
  type OriginalGrid,
  type OriginalHtml,
  type OriginalPptx,
  type OriginalText,
  type ParsedOriginalDoc,
} from "./originalDoc";
import type { ScrollJumpRequest } from "./ContinuousPageStream";
import type { Anchor, Block, IR, Selection } from "./types";

interface Props {
  doc: ParsedOriginalDoc;
  result: IR;
  anchor?: Anchor;
  block?: Block;
  selection?: Selection;
  currentPage?: number;
  zoomPercent: number;
  baseWidth: number;
  showBoxes: boolean;
  mdViewMode?: "rendered" | "source";
  suppressAutoScroll?: boolean;
  scrollRootRef?: React.RefObject<HTMLDivElement | null>;
  jumpRequest?: ScrollJumpRequest | null;
  onVisiblePageChange?: (page: number) => void;
  onFirstNaturalSize?: (size: { width: number; height: number }) => void;
  onSelect: (selection: Selection, options?: { reveal?: boolean; showBlocks?: boolean }) => void;
}

function normalizeDomPath(path: string): string {
  return path.trim().replace(/^\[document\]\/?/i, "").replace(/^\/+/, "").toLowerCase();
}

function buildNodeEntryMap(result: IR, normalizeHtml = false): Map<string, AnchorEntry[]> {
  const map = new Map<string, AnchorEntry[]>();
  for (const block of sortedBlocks(result)) {
    for (const anchor of sortedAnchors(block)) {
      if (anchor.kind !== "NODE") continue;
      const key = normalizeHtml ? normalizeDomPath(anchor.node_path) : anchor.node_path;
      const list = map.get(key) ?? [];
      list.push({ block, anchor, selection: { blockNo: block.block_no, partNo: anchor.part_no } });
      map.set(key, list);
    }
  }
  return map;
}

function pickEntryForTarget(
  entries: AnchorEntry[] | undefined,
  preferredTypes?: Block["type"][],
): AnchorEntry | undefined {
  if (!entries || !entries.length) return undefined;
  if (preferredTypes?.length) {
    for (const type of preferredTypes) {
      const matched = entries.find((item) => item.block.type === type);
      if (matched) return matched;
    }
  }
  return entries[0];
}

function renderRuns(runs: DocxRun[], keyPrefix: string, scaleFont?: boolean) {
  return runs.map((run, idx) => {
    const style: React.CSSProperties = {};
    if (run.color) style.color = run.color;
    if (run.fontSizePt && scaleFont) {
      style.fontSize = `${Math.max(10, Math.min(36, Math.round(run.fontSizePt * 1.15)))}px`;
    }
    const cls = cn(
      run.bold && "font-semibold",
      run.italic && "italic",
      run.underline && "underline",
      run.strike && "line-through",
      run.code && "rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]",
    );
    return (
      <span key={`${keyPrefix}-${idx}`} className={cls || undefined} style={style}>
        {run.text}
      </span>
    );
  });
}

function DocxView({
  doc,
  result,
  anchor,
  block,
  zoomPercent,
  baseWidth,
  showBoxes,
  suppressAutoScroll,
  onSelect,
}: {
  doc: OriginalDocx;
  result: IR;
  anchor?: Anchor;
  block?: Block;
  zoomPercent: number;
  baseWidth: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  onSelect: Props["onSelect"];
}) {
  const [imageUrls, setImageUrls] = useState<Map<string, string>>(() => new Map());
  const selectedRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const urls = new Map<string, string>();
    const collectParagraphImages = (paragraph: DocxParagraph) => {
      for (const img of paragraph.images) {
        if (!urls.has(img.relId)) {
          urls.set(img.relId, URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: img.mime })));
        }
      }
    };
    for (const el of doc.elements) {
      if (el.kind === "paragraph") {
        collectParagraphImages(el);
      } else {
        for (const row of el.rows) {
          for (const cell of row) {
            for (const p of cell.paragraphs) collectParagraphImages(p);
          }
        }
      }
    }
    setImageUrls(urls);
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [doc]);

  const nodeMap = useMemo(() => buildNodeEntryMap(result, false), [result]);
  const selectedPath = anchor?.kind === "NODE" ? anchor.node_path : undefined;
  const selectedSig = `${selectedPath ?? ""}|${block?.block_no ?? ""}`;

  useEffect(() => {
    if (suppressAutoScroll) return;
    const target = selectedRef.current;
    if (!target) return;
    target.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [selectedSig, suppressAutoScroll, reduceMotion]);

  const paperWidth = Math.round((baseWidth * zoomPercent) / 100);
  const bodyFontSize = Math.max(10, (14 * zoomPercent) / 100);

  const renderParagraphContent = (
    paragraph: DocxParagraph,
    entries: AnchorEntry[] | undefined,
    keyPrefix: string,
    inTable = false,
  ) => {
    const hasText = paragraph.runs.some((run) => run.text.trim().length > 0);
    const headingClass =
      paragraph.headingLevel === 1
        ? "text-[1.55em] font-bold leading-snug tracking-tight text-foreground"
        : paragraph.headingLevel === 2
          ? "text-[1.28em] font-semibold leading-snug text-foreground"
          : paragraph.headingLevel === 3
            ? "text-[1.12em] font-semibold leading-snug text-foreground"
            : paragraph.headingLevel
              ? "text-[1.03em] font-semibold leading-snug text-foreground"
              : "leading-[1.78] text-foreground";

    const alignClass =
      paragraph.align === "center"
        ? "text-center"
        : paragraph.align === "right"
          ? "text-right"
          : paragraph.align === "justify"
            ? "text-justify"
            : "text-left";

    return (
      <>
        {hasText && (
          <div
            className={cn(headingClass, alignClass, paragraph.isList && "flex items-start gap-2")}
            style={paragraph.isList ? { paddingLeft: `${(paragraph.listLevel ?? 0) * 18 + 6}px` } : undefined}
          >
            {paragraph.isList && (
              <span className="mt-[0.15em] shrink-0 select-none text-muted-foreground" aria-hidden="true">
                •
              </span>
            )}
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              {renderRuns(paragraph.runs, `${keyPrefix}-r`, !paragraph.headingLevel && !inTable)}
            </span>
          </div>
        )}
        {paragraph.formulas.map((formula, fIdx) => (
          <div
            key={`${keyPrefix}-f-${fIdx}`}
            className="my-2 overflow-x-auto rounded-[6px] border border-border/80 bg-muted/40 px-3 py-2 font-serif text-[1.05em] italic text-foreground"
            onClick={(event) => {
              const matched = pickEntryForTarget(entries, ["formula"]);
              if (matched) {
                event.stopPropagation();
                onSelect(matched.selection, { reveal: true, showBlocks: true });
              }
            }}
          >
            {formula}
          </div>
        ))}
        {paragraph.images.map((img, iIdx) => {
          const src = imageUrls.get(img.relId);
          if (!src) return null;
          return (
            <figure
              key={`${keyPrefix}-img-${iIdx}`}
              className={cn("my-2.5 flex flex-col", paragraph.align === "center" ? "items-center" : "items-start")}
              onClick={(event) => {
                const matched = pickEntryForTarget(entries, ["image"]);
                if (matched) {
                  event.stopPropagation();
                  onSelect(matched.selection, { reveal: true, showBlocks: true });
                }
              }}
            >
              <img
                src={src}
                alt={img.alt ?? "DOCX 原文图片"}
                className="max-w-full rounded-[4px] border border-border/60 bg-white"
                style={img.widthPx ? { width: `${Math.min(img.widthPx, Math.max(240, paperWidth - 88))}px`, height: "auto" } : undefined}
                draggable={false}
              />
            </figure>
          );
        })}
      </>
    );
  };

  const renderTable = (table: DocxTable) => (
    <div className="my-1 overflow-x-auto">
      <table className="w-full border-collapse border border-border text-[0.92em]">
        <tbody>
          {table.rows.map((row, rIdx) => (
            <tr key={`${table.nodePath}-r-${rIdx}`} className={rIdx === 0 ? "bg-table-header font-medium" : undefined}>
              {row.map((cell, cIdx) => (
                <td
                  key={`${table.nodePath}-r-${rIdx}-c-${cIdx}`}
                  colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                  rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                  className="border border-border px-2.5 py-1.5 align-top"
                >
                  {cell.paragraphs.map((p, pIdx) => (
                    <div key={`${table.nodePath}-r-${rIdx}-c-${cIdx}-p-${pIdx}`} className="min-h-[1em]">
                      {renderParagraphContent(p, undefined, `${table.nodePath}-${rIdx}-${cIdx}-${pIdx}`, true)}
                    </div>
                  ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <article
      className="wb-paper wb-paper-doc"
      style={{ width: `${paperWidth}px`, fontSize: `${bodyFontSize}px` }}
      aria-label="DOCX 完整原文"
    >
      {doc.elements.map((el, index) => {
        const nodePath = el.nodePath;
        const entries = nodePath ? nodeMap.get(nodePath) : undefined;
        const isSelected = Boolean(nodePath && selectedPath === nodePath);
        const isEmptyParagraph =
          el.kind === "paragraph" &&
          el.runs.every((r) => !r.text.trim()) &&
          el.images.length === 0 &&
          el.formulas.length === 0;

        if (isEmptyParagraph && !isSelected && !entries?.length) {
          return <div key={`empty-${index}`} className="h-2.5" aria-hidden="true" />;
        }

        const primaryEntry =
          el.kind === "table"
            ? pickEntryForTarget(entries, ["table"])
            : pickEntryForTarget(entries, ["heading", "paragraph", "list", "code", "image", "formula"]);
        const clickable = Boolean(primaryEntry);

        return (
          <div
            key={nodePath ?? `el-${index}`}
            ref={isSelected ? selectedRef : undefined}
            data-node-path={nodePath}
            data-anchored={clickable ? "true" : undefined}
            data-selected={isSelected && showBoxes ? "true" : undefined}
            role={clickable ? "button" : undefined}
            tabIndex={clickable ? 0 : undefined}
            title={
              primaryEntry
                ? `点击定位到右侧内容块 #${primaryEntry.block.block_no}（${BLOCK_TYPE_LABELS[primaryEntry.block.type]} · ${nodePath}）`
                : undefined
            }
            className={cn(
              "wb-orig-node",
              el.kind === "paragraph" && el.headingLevel ? "mt-4 mb-1.5 first:mt-0" : "my-1.5",
            )}
            onClick={() => {
              if (primaryEntry) onSelect(primaryEntry.selection, { reveal: true, showBlocks: true });
            }}
            onKeyDown={(event) => {
              if (!primaryEntry) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(primaryEntry.selection, { reveal: true, showBlocks: true });
              }
            }}
          >
            {el.kind === "table"
              ? renderTable(el)
              : renderParagraphContent(el, entries, nodePath ?? `p-${index}`)}
          </div>
        );
      })}
    </article>
  );
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|\[([^\]]+)\]\(([^)]+)\))/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    key += 1;
    if (token.startsWith("`")) {
      nodes.push(
        <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.88em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("~~")) {
      nodes.push(
        <del key={key} className="line-through opacity-75">
          {token.slice(2, -2)}
        </del>,
      );
    } else if (token.startsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("[")) {
      nodes.push(
        <span key={key} className="text-primary underline decoration-primary/40" title={match[3]}>
          {match[2]}
        </span>,
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function MarkdownRenderedView({
  doc,
  result,
  anchor,
  zoomPercent,
  baseWidth,
  showBoxes,
  suppressAutoScroll,
  onSelect,
}: {
  doc: OriginalText;
  result: IR;
  anchor?: Anchor;
  zoomPercent: number;
  baseWidth: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  onSelect: Props["onSelect"];
}) {
  const selectedRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const mdBlocks = useMemo(() => parseMarkdownBlocks(doc.lines), [doc.lines]);

  const lineRanges = useMemo(() => {
    const entries: { start: number; end: number; entry: AnchorEntry }[] = [];
    for (const block of sortedBlocks(result)) {
      for (const item of sortedAnchors(block)) {
        if (item.kind !== "NODE") continue;
        const parsed = parseLineRange(item.node_path);
        if (parsed) {
          entries.push({
            start: parsed.start,
            end: parsed.end,
            entry: { block, anchor: item, selection: { blockNo: block.block_no, partNo: item.part_no } },
          });
        }
      }
    }
    return entries;
  }, [result]);

  const activeRange = anchor?.kind === "NODE" ? parseLineRange(anchor.node_path) : null;
  const activeSig = activeRange ? `${activeRange.start}-${activeRange.end}` : "";

  useEffect(() => {
    if (suppressAutoScroll) return;
    const target = selectedRef.current;
    if (!target) return;
    target.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeSig, suppressAutoScroll, reduceMotion]);

  const paperWidth = Math.round((baseWidth * zoomPercent) / 100);
  const fontSize = Math.max(10, (14 * zoomPercent) / 100);

  let attachedSelectedRef = false;

  return (
    <article
      className="wb-paper wb-paper-doc wb-paper-html"
      style={{ width: `${paperWidth}px`, fontSize: `${fontSize}px` }}
      aria-label="Markdown 渲染原文"
    >
      {mdBlocks.map((mb, idx) => {
        const isSelected = Boolean(
          activeRange && mb.startLine <= activeRange.end && mb.endLine >= activeRange.start,
        );
        const shouldAttachRef = isSelected && !attachedSelectedRef;
        if (shouldAttachRef) attachedSelectedRef = true;

        const matched = lineRanges.find(
          (item) => mb.startLine <= item.end && mb.endLine >= item.start,
        );
        const clickable = Boolean(matched);

        if (mb.kind === "hr") {
          return <hr key={idx} className="my-4 border-border" />;
        }

        return (
          <div
            key={`${mb.kind}-${mb.startLine}-${idx}`}
            ref={shouldAttachRef ? selectedRef : undefined}
            data-anchored={clickable ? "true" : undefined}
            data-selected={isSelected && showBoxes ? "true" : undefined}
            role={clickable ? "button" : undefined}
            tabIndex={clickable ? 0 : undefined}
            title={
              matched
                ? `点击定位到内容块 #${matched.entry.block.block_no}（line:${mb.startLine}-${mb.endLine}）`
                : undefined
            }
            className={cn("wb-orig-node", mb.kind === "heading" ? "mt-4 mb-1.5 first:mt-0" : "my-2")}
            onClick={() => {
              if (matched) onSelect(matched.entry.selection, { reveal: true, showBlocks: true });
            }}
            onKeyDown={(event) => {
              if (!matched) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(matched.entry.selection, { reveal: true, showBlocks: true });
              }
            }}
          >
            {mb.kind === "heading" ? (
              mb.level === 1 ? (
                <h1>{renderInlineMarkdown(mb.text)}</h1>
              ) : mb.level === 2 ? (
                <h2>{renderInlineMarkdown(mb.text)}</h2>
              ) : mb.level === 3 ? (
                <h3>{renderInlineMarkdown(mb.text)}</h3>
              ) : (
                <h4>{renderInlineMarkdown(mb.text)}</h4>
              )
            ) : mb.kind === "table" ? (
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      {mb.headers.map((head, cIdx) => (
                        <th key={cIdx}>{renderInlineMarkdown(head)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {mb.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {Array.from({ length: Math.max(mb.headers.length, row.length) }, (_, cIdx) => (
                          <td key={cIdx}>{renderInlineMarkdown(row[cIdx] ?? "")}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : mb.kind === "code" ? (
              <pre>
                <code>{mb.code}</code>
              </pre>
            ) : mb.kind === "formula" ? (
              <div className="overflow-x-auto rounded-[6px] border border-border bg-table-header px-3 py-2 text-center font-serif text-[1.05em] italic">
                {mb.expr}
              </div>
            ) : mb.kind === "quote" ? (
              <blockquote className="my-1 border-l-[3px] border-primary/45 bg-table-header/60 px-3 py-1.5 text-muted-foreground">
                {mb.lines.map((qLine, qIdx) => (
                  <p key={qIdx} className="my-0.5">
                    {renderInlineMarkdown(qLine)}
                  </p>
                ))}
              </blockquote>
            ) : mb.kind === "list" ? (
              mb.ordered ? (
                <ol>
                  {mb.items.map((item, lIdx) => (
                    <li key={lIdx}>{renderInlineMarkdown(item)}</li>
                  ))}
                </ol>
              ) : (
                <ul>
                  {mb.items.map((item, lIdx) => (
                    <li key={lIdx}>{renderInlineMarkdown(item)}</li>
                  ))}
                </ul>
              )
            ) : (
              <p>{renderInlineMarkdown(mb.lines.join("\n"))}</p>
            )}
          </div>
        );
      })}
    </article>
  );
}

function TextView({
  doc,
  result,
  anchor,
  zoomPercent,
  baseWidth,
  showBoxes,
  suppressAutoScroll,
  onSelect,
}: {
  doc: OriginalText;
  result: IR;
  anchor?: Anchor;
  zoomPercent: number;
  baseWidth: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  onSelect: Props["onSelect"];
}) {
  const selectedRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  const lineRanges = useMemo(() => {
    const entries: { start: number; end: number; entry: AnchorEntry }[] = [];
    for (const block of sortedBlocks(result)) {
      for (const item of sortedAnchors(block)) {
        if (item.kind !== "NODE") continue;
        const parsed = parseLineRange(item.node_path);
        if (parsed) {
          entries.push({
            start: parsed.start,
            end: parsed.end,
            entry: { block, anchor: item, selection: { blockNo: block.block_no, partNo: item.part_no } },
          });
        }
      }
    }
    return entries;
  }, [result]);

  const activeRange = anchor?.kind === "NODE" ? parseLineRange(anchor.node_path) : null;
  const activeSig = activeRange ? `${activeRange.start}-${activeRange.end}` : "";

  useEffect(() => {
    if (suppressAutoScroll) return;
    const target = selectedRef.current;
    if (!target) return;
    target.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeSig, suppressAutoScroll, reduceMotion]);

  const paperWidth = Math.round((baseWidth * zoomPercent) / 100);
  const fontSize = Math.max(10, (13.5 * zoomPercent) / 100);

  return (
    <div
      className="wb-paper wb-paper-source"
      style={{ width: `${paperWidth}px`, fontSize: `${fontSize}px` }}
      aria-label={doc.isMarkdown ? "Markdown 完整原文" : "纯文本完整原文"}
    >
      {doc.lines.map((line, index) => {
        const lineNo = index + 1;
        const isHighlighted = Boolean(
          showBoxes && activeRange && lineNo >= activeRange.start && lineNo <= activeRange.end,
        );
        const isFirstHighlight = Boolean(activeRange && lineNo === activeRange.start);
        const matched = lineRanges.find((item) => lineNo >= item.start && lineNo <= item.end);
        const clickable = Boolean(matched);

        return (
          <div
            key={lineNo}
            ref={isFirstHighlight ? selectedRef : undefined}
            data-line={lineNo}
            data-selected={isHighlighted ? "true" : undefined}
            data-anchored={clickable ? "true" : undefined}
            className="wb-source-line"
            onClick={() => {
              if (matched) onSelect(matched.entry.selection, { reveal: true, showBlocks: true });
            }}
            title={matched ? `点击定位到内容块 #${matched.entry.block.block_no}` : undefined}
          >
            <span className="wb-source-lineno" aria-hidden="true">
              {lineNo}
            </span>
            <span className="wb-source-code">{line || " "}</span>
          </div>
        );
      })}
    </div>
  );
}

const SAFE_HTML_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "div",
  "section",
  "article",
  "main",
  "header",
  "footer",
  "nav",
  "aside",
  "ul",
  "ol",
  "li",
  "pre",
  "code",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "small",
  "sub",
  "sup",
  "br",
  "hr",
  "a",
  "img",
  "figure",
  "figcaption",
  "caption",
  "dl",
  "dt",
  "dd",
]);

function safeDataImageSrc(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function HtmlView({
  doc,
  result,
  anchor,
  zoomPercent,
  baseWidth,
  showBoxes,
  suppressAutoScroll,
  onSelect,
}: {
  doc: OriginalHtml;
  result: IR;
  anchor?: Anchor;
  zoomPercent: number;
  baseWidth: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  onSelect: Props["onSelect"];
}) {
  const selectedRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();
  const nodeMap = useMemo(() => buildNodeEntryMap(result, true), [result]);
  const selectedPath = anchor?.kind === "NODE" ? normalizeDomPath(anchor.node_path) : undefined;

  const parsedBody = useMemo(() => {
    if (typeof DOMParser === "undefined") return null;
    const htmlDoc = new DOMParser().parseFromString(doc.rawHtml, "text/html");
    return htmlDoc.body;
  }, [doc.rawHtml]);

  useEffect(() => {
    if (suppressAutoScroll) return;
    const target = selectedRef.current;
    if (!target) return;
    target.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [selectedPath, suppressAutoScroll, reduceMotion]);

  const paperWidth = Math.round((baseWidth * zoomPercent) / 100);
  const bodyFontSize = Math.max(10, (14 * zoomPercent) / 100);

  const renderDomNode = (node: ChildNode, parentPath: string, key: string): ReactNode => {
    if (node.nodeType === 3) {
      return node.textContent;
    }
    if (node.nodeType !== 1) return null;

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object" || tag === "embed") {
      return null;
    }

    // 计算与 BeautifulSoup _dom_path 一致的同标签兄弟序号（1-based）
    let sameTagIndex = 1;
    let sibling = el.previousElementSibling;
    while (sibling) {
      if (sibling.tagName.toLowerCase() === tag) sameTagIndex += 1;
      sibling = sibling.previousElementSibling;
    }
    const currentPath = `${parentPath}/${tag}[${sameTagIndex}]`;
    const normalized = normalizeDomPath(currentPath);
    const entries = nodeMap.get(normalized);
    const primary = entries?.[0];
    const isSelected = Boolean(selectedPath && normalized === selectedPath);

    if (tag === "br") return <br key={key} />;
    if (tag === "hr") return <hr key={key} className="my-4 border-border" />;

    if (tag === "img") {
      const safeSrc = safeDataImageSrc(el.getAttribute("src"));
      if (!safeSrc) {
        return (
          <span
            key={key}
            ref={isSelected ? (selectedRef as React.RefObject<HTMLSpanElement>) : undefined}
            data-selected={isSelected && showBoxes ? "true" : undefined}
            className="wb-orig-node inline-block rounded border border-dashed border-border px-2 py-1 text-xs text-muted-foreground"
          >
            [图片: {el.getAttribute("alt") || "外部资源已按安全策略拦截"}]
          </span>
        );
      }
      return (
        <img
          key={key}
          ref={isSelected ? (selectedRef as React.RefObject<HTMLImageElement>) : undefined}
          src={safeSrc}
          alt={el.getAttribute("alt") || "HTML 原文图片"}
          data-selected={isSelected && showBoxes ? "true" : undefined}
          data-anchored={primary ? "true" : undefined}
          className="wb-orig-node my-2 max-w-full rounded-[4px] border border-border/60"
          onClick={(event) => {
            if (!primary) return;
            event.stopPropagation();
            onSelect(primary.selection, { reveal: true, showBlocks: true });
          }}
        />
      );
    }

    const children = Array.from(el.childNodes).map((child, idx) => renderDomNode(child, currentPath, `${key}-${idx}`));
    if (!SAFE_HTML_TAGS.has(tag)) {
      return <Fragment key={key}>{children}</Fragment>;
    }

    const commonProps: Record<string, unknown> = {
      key,
      "data-node-path": currentPath,
      "data-anchored": primary ? "true" : undefined,
      "data-selected": isSelected && showBoxes ? "true" : undefined,
      className: cn(primary || isSelected ? "wb-orig-node" : undefined),
      onClick: primary
        ? (event: React.MouseEvent) => {
            event.stopPropagation();
            onSelect(primary.selection, { reveal: true, showBlocks: true });
          }
        : undefined,
    };
    if (isSelected) commonProps.ref = selectedRef;

    if (tag === "a") {
      return (
        <span {...commonProps} className={cn("text-primary underline decoration-primary/40", commonProps.className as string)}>
          {children}
        </span>
      );
    }

    if (tag === "td" || tag === "th") {
      const colSpan = Number.parseInt(el.getAttribute("colspan") ?? "", 10);
      const rowSpan = Number.parseInt(el.getAttribute("rowspan") ?? "", 10);
      if (Number.isFinite(colSpan) && colSpan > 1) commonProps.colSpan = colSpan;
      if (Number.isFinite(rowSpan) && rowSpan > 1) commonProps.rowSpan = rowSpan;
    }

    const Tag = tag as keyof React.JSX.IntrinsicElements;
    return <Tag {...commonProps}>{children}</Tag>;
  };

  if (!parsedBody) {
    return (
      <pre className="wb-paper wb-paper-text" style={{ width: `${paperWidth}px`, fontSize: `${bodyFontSize}px` }}>
        {doc.rawHtml}
      </pre>
    );
  }

  return (
    <article
      className="wb-paper wb-paper-doc wb-paper-html"
      style={{ width: `${paperWidth}px`, fontSize: `${bodyFontSize}px` }}
      aria-label="HTML 完整原文"
    >
      {Array.from(parsedBody.childNodes).map((child, idx) =>
        renderDomNode(child, "html[1]/body[1]", `root-${idx}`),
      )}
    </article>
  );
}

function GridView({
  doc,
  result,
  anchor,
  zoomPercent,
  showBoxes,
  suppressAutoScroll,
  onSelect,
}: {
  doc: OriginalGrid;
  result: IR;
  anchor?: Anchor;
  zoomPercent: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  onSelect: Props["onSelect"];
}) {
  const anchorSheetName = anchor?.kind === "GRID" ? anchor.sheet_name : undefined;
  const anchorSheetIndex = useMemo(() => {
    if (!anchorSheetName) return 0;
    const found = doc.sheets.findIndex((s) => s.name === anchorSheetName);
    return found >= 0 ? found : 0;
  }, [doc.sheets, anchorSheetName]);

  const [activeSheetIdx, setActiveSheetIdx] = useState(anchorSheetIndex);
  useEffect(() => {
    setActiveSheetIdx(anchorSheetIndex);
  }, [anchorSheetIndex, anchor?.kind === "GRID" ? anchor.cell_range : ""]);

  const selectedCellRef = useRef<HTMLTableCellElement>(null);
  const reduceMotion = useReducedMotion();

  const sheet = doc.sheets[activeSheetIdx] ?? doc.sheets[0];
  const isAnchorSheet = activeSheetIdx === anchorSheetIndex;
  const activeBounds: CellBounds | null =
    showBoxes && isAnchorSheet && anchor?.kind === "GRID" ? parseCellRange(anchor.cell_range) : null;

  useEffect(() => {
    if (suppressAutoScroll) return;
    const target = selectedCellRef.current;
    if (!target) return;
    target.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeSheetIdx, anchor?.kind === "GRID" ? anchor.cell_range : "", suppressAutoScroll, reduceMotion]);

  const sheetEntries = useMemo(() => {
    const map = new Map<string, AnchorEntry>();
    for (const block of sortedBlocks(result)) {
      for (const item of sortedAnchors(block)) {
        if (item.kind === "GRID" && item.sheet_name && !map.has(item.sheet_name)) {
          map.set(item.sheet_name, {
            block,
            anchor: item,
            selection: { blockNo: block.block_no, partNo: item.part_no },
          });
        }
      }
    }
    return map;
  }, [result]);

  if (!sheet || !sheet.rows.length) {
    return (
      <div className="mx-auto max-w-[560px] rounded-[8px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
        当前工作表为空。
      </div>
    );
  }

  const colCount = Math.max(...sheet.rows.map((r) => r.length), 1);
  const mergeStart = new Map<string, { rowSpan: number; colSpan: number }>();
  const mergeHidden = new Set<string>();
  for (const m of sheet.merges) {
    mergeStart.set(`${m.r1}:${m.c1}`, { rowSpan: m.r2 - m.r1 + 1, colSpan: m.c2 - m.c1 + 1 });
    for (let r = m.r1; r <= m.r2; r += 1) {
      for (let c = m.c1; c <= m.c2; c += 1) {
        if (r === m.r1 && c === m.c1) continue;
        mergeHidden.add(`${r}:${c}`);
      }
    }
  }

  const fontSize = Math.max(10, (13 * zoomPercent) / 100);

  return (
    <div className="wb-paper wb-paper-grid" style={{ fontSize: `${fontSize}px` }} aria-label="电子表格完整原文">
      {doc.sheets.length > 1 && (
        <div className="flex flex-wrap items-center gap-1 border-b border-border bg-table-header px-3 py-2" role="tablist" aria-label="工作表切换">
          {doc.sheets.map((item, idx) => {
            const label = item.name ?? `Sheet${idx + 1}`;
            const isCurrent = idx === activeSheetIdx;
            return (
              <Button
                key={`${label}-${idx}`}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                variant={isCurrent ? "secondary" : "ghost"}
                size="xs"
                className={cn(
                  "h-7 px-2.5 text-[12px]",
                  isCurrent && "bg-accent font-semibold text-primary hover:bg-accent",
                )}
                onClick={() => {
                  const entry = item.name ? sheetEntries.get(item.name) : undefined;
                  if (item.rows.length > 0) {
                    setActiveSheetIdx(idx);
                    if (entry) onSelect(entry.selection, { reveal: true, showBlocks: true });
                  } else if (entry) {
                    // 后端分片模式（如 .xls）按工作表按需拉取，直接切换选区加载对应工作表
                    onSelect(entry.selection, { reveal: true, showBlocks: true });
                  }
                }}
              >
                {label}
              </Button>
            );
          })}
          {!isAnchorSheet && anchorSheetName && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="ml-auto h-7 px-2 text-[11.5px]"
              onClick={() => setActiveSheetIdx(anchorSheetIndex)}
            >
              回到 {anchorSheetName}
            </Button>
          )}
        </div>
      )}
      <div className="overflow-auto">
        <table className="wb-grid-table">
          <thead>
            <tr>
              <th className="wb-grid-corner" aria-hidden="true" />
              {Array.from({ length: colCount }, (_, c) => (
                <th key={c} className="wb-grid-colhead">
                  {columnLabel(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, rIdx) => (
              <tr key={rIdx}>
                <th className="wb-grid-rowhead">{rIdx + 1}</th>
                {Array.from({ length: colCount }, (_, cIdx) => {
                  const cellKey = `${rIdx}:${cIdx}`;
                  if (mergeHidden.has(cellKey)) return null;
                  const span = mergeStart.get(cellKey);
                  const inRange = Boolean(
                    activeBounds &&
                      rIdx >= activeBounds.r1 &&
                      rIdx <= activeBounds.r2 &&
                      cIdx >= activeBounds.c1 &&
                      cIdx <= activeBounds.c2,
                  );
                  const isRangeOrigin = Boolean(activeBounds && rIdx === activeBounds.r1 && cIdx === activeBounds.c1);
                  return (
                    <td
                      key={cIdx}
                      ref={isRangeOrigin ? selectedCellRef : undefined}
                      colSpan={span && span.colSpan > 1 ? span.colSpan : undefined}
                      rowSpan={span && span.rowSpan > 1 ? span.rowSpan : undefined}
                      data-selected={inRange ? "true" : undefined}
                      className="wb-grid-cell"
                    >
                      {row[cIdx] ?? ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PptxSlideCard({
  slide,
  docWidthPx,
  docHeightPx,
  width,
  height,
  result,
  selection,
  showBoxes,
  active,
  selectedRef,
  onSelect,
}: {
  slide: OriginalPptx["slides"][number];
  docWidthPx: number;
  docHeightPx: number;
  width: number;
  height: number;
  result: IR;
  selection?: Selection;
  showBoxes: boolean;
  active: boolean;
  selectedRef: React.RefObject<HTMLButtonElement | null>;
  onSelect: Props["onSelect"];
}) {
  const [imageUrls, setImageUrls] = useState<Map<string, string>>(() => new Map());

  useEffect(() => {
    if (!active) {
      setImageUrls(new Map());
      return;
    }
    const urls = new Map<string, string>();
    if (slide.background?.image) {
      urls.set(
        "bg",
        URL.createObjectURL(
          new Blob([slide.background.image.bytes as BlobPart], { type: slide.background.image.mime }),
        ),
      );
    }
    slide.elements.forEach((el, idx) => {
      if (el.kind === "image") {
        urls.set(`el-${idx}`, URL.createObjectURL(new Blob([el.bytes as BlobPart], { type: el.mime })));
      }
    });
    setImageUrls(urls);
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [slide, active]);

  const hotspots: { entry: AnchorEntry; rect: RectPercent }[] = [];
  if (active && showBoxes) {
    for (const entry of pageEntries(result, slide.pageNo)) {
      if (entry.anchor.kind !== "PAGE") continue;
      const rect = bboxRect(entry.anchor.bbox);
      if (rect) hotspots.push({ entry, rect });
    }
  }

  const scale = width / docWidthPx;
  const bgStyle: React.CSSProperties = {
    width: `${width}px`,
    height: `${height}px`,
    backgroundColor: slide.background?.color ?? "#ffffff",
    backgroundImage: slide.background?.gradient,
  };
  const bgImgUrl = imageUrls.get("bg");

  return (
    <div
      className="wb-paper wb-paper-slide"
      style={bgStyle}
      aria-label={`PPTX 第 ${slide.pageNo} 页原文幻灯片`}
      data-doc-height={docHeightPx}
    >
      {active ? (
        <>
          {bgImgUrl && (
            <img
              src={bgImgUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
              draggable={false}
            />
          )}
          {slide.elements.map((el, idx) => {
            const boxStyle: React.CSSProperties = {
              left: `${el.left}%`,
              top: `${el.top}%`,
              width: `${el.width}%`,
              height: `${el.height}%`,
            };
            if (el.kind === "image") {
              const src = imageUrls.get(`el-${idx}`);
              if (!src) return null;
              return (
                <img
                  key={idx}
                  src={src}
                  alt={el.alt ?? `第 ${slide.pageNo} 页图片`}
                  style={boxStyle}
                  className="pointer-events-none absolute object-contain"
                  draggable={false}
                />
              );
            }
            if (el.kind === "shape") {
              return (
                <div
                  key={idx}
                  style={{
                    ...boxStyle,
                    background: el.fill,
                    border: el.stroke ? `${Math.max(1, (el.strokeWidthPx ?? 1) * scale)}px solid ${el.stroke}` : undefined,
                  }}
                  className="pointer-events-none absolute"
                />
              );
            }
            if (el.kind === "table") {
              return (
                <div key={idx} style={boxStyle} className="pointer-events-none absolute overflow-hidden bg-white/95">
                  <table
                    className="h-full w-full border-collapse border border-border"
                    style={{ fontSize: `${Math.max(8, 12 * scale)}px` }}
                  >
                    <tbody>
                      {el.rows.map((row, rIdx) => (
                        <tr key={rIdx} className={rIdx === 0 ? "bg-table-header font-medium" : undefined}>
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="border border-border px-1.5 py-0.5 align-middle">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }
            return (
              <div
                key={idx}
                style={{
                  ...boxStyle,
                  background: el.fill,
                  border: el.stroke ? `${Math.max(1, (el.strokeWidthPx ?? 1) * scale)}px solid ${el.stroke}` : undefined,
                  fontSize: `${Math.max(9, 16 * scale)}px`,
                  lineHeight: 1.35,
                }}
                className={cn(
                  "pointer-events-none absolute flex flex-col overflow-hidden px-1.5 py-0.5 text-foreground",
                  el.valign === "middle" ? "justify-center" : el.valign === "bottom" ? "justify-end" : "justify-start",
                )}
              >
                {el.paragraphs.map((p, pIdx) => (
                  <div
                    key={pIdx}
                    className={cn(
                      "whitespace-pre-wrap break-words",
                      p.align === "center"
                        ? "text-center"
                        : p.align === "right"
                          ? "text-right"
                          : p.align === "justify"
                            ? "text-justify"
                            : "text-left",
                    )}
                    style={p.level ? { paddingLeft: `${p.level * 14 * scale}px` } : undefined}
                  >
                    {p.bullet && <span className="mr-1 opacity-75">•</span>}
                    {p.runs.map((run, rIdx) => (
                      <span
                        key={rIdx}
                        className={cn(run.bold && "font-semibold", run.italic && "italic")}
                        style={{
                          color: run.color,
                          fontSize: run.fontSizePt ? `${Math.max(8, run.fontSizePt * 1.15 * scale)}px` : undefined,
                        }}
                      >
                        {run.text}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            );
          })}

          {hotspots.map(({ entry, rect }) => {
            const isSelected =
              selection?.blockNo === entry.block.block_no && selection?.partNo === entry.anchor.part_no;
            return (
              <Button
                key={`${entry.block.block_no}-${entry.anchor.part_no}`}
                ref={isSelected ? selectedRef : undefined}
                type="button"
                variant="ghost"
                size="icon-sm"
                className="wb-hotspot"
                data-selected={isSelected ? "true" : undefined}
                aria-pressed={isSelected}
                aria-label={`定位到第 ${slide.pageNo} 页内容块 ${entry.block.block_no} 片段 ${entry.anchor.part_no}`}
                title={`${BLOCK_TYPE_LABELS[entry.block.type]} · 块 #${entry.block.block_no} · 片段 ${entry.anchor.part_no}`}
                style={{
                  left: `${rect.left}%`,
                  top: `${rect.top}%`,
                  width: `${rect.width}%`,
                  height: `${rect.height}%`,
                }}
                onClick={() => onSelect(entry.selection, { reveal: true, showBlocks: true })}
              />
            );
          })}
        </>
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground/70">
          第 {slide.pageNo} 页
        </div>
      )}
    </div>
  );
}

function PptxView({
  doc,
  result,
  selection,
  zoomPercent,
  showBoxes,
  scrollRootRef,
  jumpRequest,
  onVisiblePageChange,
  onSelect,
}: {
  doc: OriginalPptx;
  result: IR;
  selection?: Selection;
  zoomPercent: number;
  showBoxes: boolean;
  scrollRootRef?: React.RefObject<HTMLDivElement | null>;
  jumpRequest?: ScrollJumpRequest | null;
  onVisiblePageChange?: (page: number) => void;
  onSelect: Props["onSelect"];
}) {
  const [visibleSlides, setVisibleSlides] = useState<Set<number>>(
    () => new Set(doc.slides.slice(0, 4).map((s) => s.pageNo)),
  );
  const slideEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const selectedRef = useRef<HTMLButtonElement>(null);
  const suppressSyncUntil = useRef(0);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const root = scrollRootRef?.current;
    if (!root || typeof IntersectionObserver === "undefined") {
      setVisibleSlides(new Set(doc.slides.map((s) => s.pageNo)));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleSlides((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const entry of entries) {
            const pageNo = Number((entry.target as HTMLElement).dataset.pageNo);
            if (!Number.isInteger(pageNo)) continue;
            if (entry.isIntersecting) {
              if (!next.has(pageNo)) {
                next.add(pageNo);
                changed = true;
              }
            } else if (next.has(pageNo)) {
              next.delete(pageNo);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root, rootMargin: "900px 0px" },
    );
    for (const el of slideEls.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [doc.slides, scrollRootRef]);

  useEffect(() => {
    const root = scrollRootRef?.current;
    if (!root || !onVisiblePageChange) return;
    let rafId = 0;
    const syncPage = () => {
      rafId = 0;
      if (Date.now() < suppressSyncUntil.current) return;
      const rootRect = root.getBoundingClientRect();
      const probeY = rootRect.top + rootRect.height * 0.35;
      let bestPage = doc.slides[0]?.pageNo;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const slide of doc.slides) {
        const el = slideEls.current.get(slide.pageNo);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const contains = rect.top <= probeY && rect.bottom >= probeY;
        const distance = contains ? 0 : Math.abs(rect.top + rect.height / 2 - probeY);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPage = slide.pageNo;
          if (contains) break;
        }
      }
      if (bestPage !== undefined) onVisiblePageChange(bestPage);
    };
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncPage);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [doc.slides, scrollRootRef, onVisiblePageChange]);

  useEffect(() => {
    if (!jumpRequest) return;
    suppressSyncUntil.current = Date.now() + 450;
    if (jumpRequest.focusSelection && selectedRef.current) {
      selectedRef.current.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
      return;
    }
    const el = slideEls.current.get(jumpRequest.page);
    if (el) {
      el.scrollIntoView({
        block: "start",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    }
  }, [jumpRequest, reduceMotion]);

  const width = Math.round((doc.widthPx * zoomPercent) / 100);
  const height = Math.round((doc.heightPx * zoomPercent) / 100);

  return (
    <div className="wb-page-stream" role="list" aria-label={`共 ${doc.slides.length} 页幻灯片`}>
      {doc.slides.map((slide) => (
        <div
          key={slide.pageNo}
          role="listitem"
          data-page-no={slide.pageNo}
          ref={(el) => {
            if (el) slideEls.current.set(slide.pageNo, el);
            else slideEls.current.delete(slide.pageNo);
          }}
          className="wb-page-slot"
          style={{ width: `${width}px` }}
        >
          <div className="wb-page-slot-label">
            <span>第 {slide.pageNo} 页</span>
            <span className="text-muted-foreground/70">/ {doc.slides.length}</span>
          </div>
          <PptxSlideCard
            slide={slide}
            docWidthPx={doc.widthPx}
            docHeightPx={doc.heightPx}
            width={width}
            height={height}
            result={result}
            selection={selection}
            showBoxes={showBoxes}
            active={visibleSlides.has(slide.pageNo)}
            selectedRef={selectedRef}
            onSelect={onSelect}
          />
        </div>
      ))}
    </div>
  );
}

export function OriginalDocumentView({
  doc,
  result,
  anchor,
  block,
  selection,
  zoomPercent,
  baseWidth,
  showBoxes,
  mdViewMode = "rendered",
  suppressAutoScroll,
  scrollRootRef,
  jumpRequest,
  onVisiblePageChange,
  onFirstNaturalSize,
  onSelect,
}: Props) {
  const [docxFallbackFor, setDocxFallbackFor] = useState<OriginalDocx | null>(null);

  switch (doc.kind) {
    case "docx":
      if (doc.rawBytes && docxFallbackFor !== doc) {
        return (
          <DocxRichView
            doc={doc}
            result={result}
            anchor={anchor}
            block={block}
            zoomPercent={zoomPercent}
            showBoxes={showBoxes}
            suppressAutoScroll={suppressAutoScroll}
            onSelect={onSelect}
            onFirstNaturalSize={onFirstNaturalSize}
            onRenderFailed={() => setDocxFallbackFor(doc)}
          />
        );
      }
      return (
        <DocxView
          doc={doc}
          result={result}
          anchor={anchor}
          block={block}
          zoomPercent={zoomPercent}
          baseWidth={baseWidth}
          showBoxes={showBoxes}
          suppressAutoScroll={suppressAutoScroll}
          onSelect={onSelect}
        />
      );
    case "text":
      if (doc.isMarkdown && mdViewMode === "rendered") {
        return (
          <MarkdownRenderedView
            doc={doc}
            result={result}
            anchor={anchor}
            zoomPercent={zoomPercent}
            baseWidth={baseWidth}
            showBoxes={showBoxes}
            suppressAutoScroll={suppressAutoScroll}
            onSelect={onSelect}
          />
        );
      }
      return (
        <TextView
          doc={doc}
          result={result}
          anchor={anchor}
          zoomPercent={zoomPercent}
          baseWidth={baseWidth}
          showBoxes={showBoxes}
          suppressAutoScroll={suppressAutoScroll}
          onSelect={onSelect}
        />
      );
    case "html":
      return (
        <HtmlView
          doc={doc}
          result={result}
          anchor={anchor}
          zoomPercent={zoomPercent}
          baseWidth={baseWidth}
          showBoxes={showBoxes}
          suppressAutoScroll={suppressAutoScroll}
          onSelect={onSelect}
        />
      );
    case "grid":
      return (
        <GridView
          doc={doc}
          result={result}
          anchor={anchor}
          zoomPercent={zoomPercent}
          showBoxes={showBoxes}
          suppressAutoScroll={suppressAutoScroll}
          onSelect={onSelect}
        />
      );
    case "pptx":
      return (
        <PptxView
          doc={doc}
          result={result}
          selection={selection}
          zoomPercent={zoomPercent}
          showBoxes={showBoxes}
          scrollRootRef={scrollRootRef}
          jumpRequest={jumpRequest}
          onVisiblePageChange={onVisiblePageChange}
          onSelect={onSelect}
        />
      );
  }
}
