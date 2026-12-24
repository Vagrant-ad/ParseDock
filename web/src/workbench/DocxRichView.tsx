import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { LoaderCircleIcon } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { BLOCK_TYPE_LABELS, sortedAnchors, sortedBlocks, type AnchorEntry } from "./model";
import type { DocxBodySlot, OriginalDocx } from "./originalDoc";
import type { Anchor, Block, IR, Selection } from "./types";

interface DocxBodyElement {
  type?: string;
  className?: string;
}

const NODE_CLASS_PREFIX = "wb-docx-path-";

export function encodeDocxNodeClass(nodePath: string): string {
  return `${NODE_CLASS_PREFIX}${nodePath.replace(":", "-")}`;
}

export function decodeDocxNodeClass(element: HTMLElement): string | undefined {
  for (const cls of element.classList) {
    if (!cls.startsWith(NODE_CLASS_PREFIX)) continue;
    const raw = cls.slice(NODE_CLASS_PREFIX.length);
    if (raw.startsWith("paragraph-")) return `paragraph:${raw.slice("paragraph-".length)}`;
    if (raw.startsWith("table-")) return `table:${raw.slice("table-".length)}`;
  }
  return undefined;
}

function appendClass(existing: string | undefined, extra: string): string {
  return existing ? `${existing} ${extra}` : extra;
}

/**
 * 在 docx-preview 执行分页拆分前，为 wordDoc.documentPart.body.children 打上精确的 NODE 定位类。
 * 跨页拆分段落时 docx-preview 会浅拷贝原对象，拆分后的两段会自动继承同一 nodePath 类名。
 */
export function tagDocxBodyChildren(
  bodyChildren: DocxBodyElement[] | undefined,
  bodySlots: DocxBodySlot[] | undefined,
): void {
  if (!Array.isArray(bodyChildren) || bodyChildren.length === 0) return;

  const flowNodes = bodyChildren.filter(
    (item) => item && (item.type === "paragraph" || item.type === "table"),
  );

  // 优先按 XML 顶层槽位精确对齐（跳过 <w:sdt> 内的非直接子节点）
  if (
    bodySlots &&
    bodySlots.length === flowNodes.length &&
    bodySlots.every((slot, index) => slot.kind === flowNodes[index].type)
  ) {
    for (let i = 0; i < flowNodes.length; i += 1) {
      const nodePath = bodySlots[i].nodePath;
      if (!nodePath) continue;
      flowNodes[i].className = appendClass(
        flowNodes[i].className,
        `wb-docx-node ${encodeDocxNodeClass(nodePath)}`,
      );
    }
    return;
  }

  // 兜底：若文档含非标准封装导致槽位数不一致，按顺序编号
  let paragraphNo = 0;
  let tableNo = 0;
  for (const item of flowNodes) {
    if (item.type === "paragraph") {
      paragraphNo += 1;
      item.className = appendClass(
        item.className,
        `wb-docx-node ${encodeDocxNodeClass(`paragraph:${paragraphNo}`)}`,
      );
    } else if (item.type === "table") {
      tableNo += 1;
      item.className = appendClass(
        item.className,
        `wb-docx-node ${encodeDocxNodeClass(`table:${tableNo}`)}`,
      );
    }
  }
}

function buildNodeEntryMap(result: IR): Map<string, AnchorEntry[]> {
  const map = new Map<string, AnchorEntry[]>();
  for (const block of sortedBlocks(result)) {
    for (const anchor of sortedAnchors(block)) {
      if (anchor.kind !== "NODE") continue;
      const list = map.get(anchor.node_path) ?? [];
      list.push({ block, anchor, selection: { blockNo: block.block_no, partNo: anchor.part_no } });
      map.set(anchor.node_path, list);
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

interface Props {
  doc: OriginalDocx;
  result: IR;
  anchor?: Anchor;
  block?: Block;
  zoomPercent: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  onSelect: (selection: Selection, options?: { reveal?: boolean; showBlocks?: boolean }) => void;
  onFirstNaturalSize?: (size: { width: number; height: number }) => void;
  onRenderFailed: () => void;
}

export function DocxRichView({
  doc,
  result,
  anchor,
  block,
  zoomPercent,
  showBoxes,
  suppressAutoScroll,
  onSelect,
  onFirstNaturalSize,
  onRenderFailed,
}: Props) {
  const styleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [rendering, setRendering] = useState(true);
  const [renderVersion, setRenderVersion] = useState(0);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const reduceMotion = useReducedMotion();
  const onFirstNaturalSizeRef = useRef(onFirstNaturalSize);
  onFirstNaturalSizeRef.current = onFirstNaturalSize;
  const onRenderFailedRef = useRef(onRenderFailed);
  onRenderFailedRef.current = onRenderFailed;

  const nodeMap = useMemo(() => buildNodeEntryMap(result), [result]);
  const selectedPath = anchor?.kind === "NODE" ? anchor.node_path : undefined;
  const selectedSig = `${selectedPath ?? ""}|${block?.block_no ?? ""}`;

  // 1. 使用 docx-preview 将原始 DOCX 二进制渲染为带分页与完整样式的原生 DOM
  useEffect(() => {
    const rawBytes = doc.rawBytes;
    const styleEl = styleRef.current;
    const bodyEl = bodyRef.current;
    if (!rawBytes || !styleEl || !bodyEl) {
      onRenderFailedRef.current();
      return;
    }

    let cancelled = false;
    setRendering(true);
    setNaturalSize(null);

    (async () => {
      const { parseAsync, renderDocument } = await import("docx-preview");
      if (cancelled) return;

      const options = {
        className: "wb-docx",
        inWrapper: true,
        breakPages: true,
        ignoreWidth: false,
        ignoreHeight: false,
        ignoreFonts: false,
        ignoreLastRenderedPageBreak: false,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        useBase64URL: false,
        renderChanges: false,
        renderComments: false,
        renderAltChunks: false,
      };

      // 传入独立副本，避免底层解压或重复渲染修改共享缓冲区
      const wordDoc = await parseAsync(rawBytes.slice().buffer, options);
      if (cancelled) return;

      tagDocxBodyChildren(wordDoc?.documentPart?.body?.children, doc.bodySlots);

      const nodes = await renderDocument(wordDoc, options);
      if (cancelled) return;

      styleEl.innerHTML = "";
      bodyEl.innerHTML = "";
      for (const node of nodes) {
        if (node.nodeName === "STYLE") {
          styleEl.appendChild(node);
        } else {
          bodyEl.appendChild(node);
        }
      }

      // 渲染完成后补全 data-node-path 属性
      const tagged = bodyEl.querySelectorAll<HTMLElement>(".wb-docx-node");
      for (const el of tagged) {
        const path = decodeDocxNodeClass(el);
        if (path) {
          el.dataset.nodePath = path;
        }
      }

      setRendering(false);
      setRenderVersion((v) => v + 1);
    })().catch(() => {
      if (!cancelled) {
        onRenderFailedRef.current();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [doc]);

  // 2. 监听未缩放内容尺寸变化（图片异步解码、tab 宽度回算后保持准确）
  useEffect(() => {
    if (rendering) return;
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;

    let reportedPage = false;
    const measure = () => {
      const wrapper = bodyEl.querySelector<HTMLElement>(".wb-docx-wrapper") ?? bodyEl;
      const firstPage = bodyEl.querySelector<HTMLElement>("section.wb-docx");
      const pageWidth = Math.round(firstPage?.offsetWidth || wrapper.scrollWidth || 0);
      const pageHeight = Math.round(firstPage?.offsetHeight || 0);
      const totalWidth = Math.round(Math.max(pageWidth, wrapper.scrollWidth || 0));
      const totalHeight = Math.round(wrapper.scrollHeight || bodyEl.scrollHeight || 0);

      if (totalWidth > 0 && totalHeight > 0) {
        setNaturalSize((prev) =>
          prev && prev.width === totalWidth && prev.height === totalHeight
            ? prev
            : { width: totalWidth, height: totalHeight },
        );
      }
      if (!reportedPage && pageWidth > 0 && pageHeight > 0) {
        reportedPage = true;
        onFirstNaturalSizeRef.current?.({ width: pageWidth, height: pageHeight });
      }
    };

    measure();
    const timer = window.setTimeout(measure, 180);
    if (typeof ResizeObserver === "undefined") {
      return () => window.clearTimeout(timer);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(bodyEl);
    const wrapper = bodyEl.querySelector<HTMLElement>(".wb-docx-wrapper");
    if (wrapper) observer.observe(wrapper);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [rendering, renderVersion]);

  // 3. 将 IR 锚点交互状态同步到已渲染的 Word 段落与表格节点
  useEffect(() => {
    if (rendering) return;
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;

    const nodes = bodyEl.querySelectorAll<HTMLElement>(".wb-docx-node[data-node-path]");
    for (const el of nodes) {
      const path = el.dataset.nodePath;
      const entries = path ? nodeMap.get(path) : undefined;
      const preferred: Block["type"][] =
        el.tagName === "TABLE"
          ? ["table"]
          : ["heading", "paragraph", "list", "code", "image", "formula"];
      const primary = pickEntryForTarget(entries, preferred);
      if (primary) {
        el.dataset.anchored = "true";
        el.tabIndex = 0;
        el.title = `点击定位到右侧内容块 #${primary.block.block_no}（${BLOCK_TYPE_LABELS[primary.block.type]} · ${path}）`;
      } else {
        delete el.dataset.anchored;
        el.removeAttribute("tabindex");
        el.removeAttribute("title");
      }
    }
  }, [nodeMap, rendering, renderVersion]);

  // 4. 选中高亮与自动居中滚动
  useEffect(() => {
    if (rendering) return;
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;

    for (const prev of bodyEl.querySelectorAll<HTMLElement>(".wb-docx-node[data-selected='true']")) {
      delete prev.dataset.selected;
    }

    if (!selectedPath) return;
    const matches = Array.from(
      bodyEl.querySelectorAll<HTMLElement>(`.wb-docx-node[data-node-path="${CSS.escape(selectedPath)}"]`),
    );
    if (matches.length === 0) return;

    if (showBoxes) {
      for (const el of matches) {
        el.dataset.selected = "true";
      }
    }

    if (!suppressAutoScroll) {
      matches[0].scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    }
  }, [selectedSig, selectedPath, showBoxes, suppressAutoScroll, reduceMotion, rendering, renderVersion]);

  const selectNodeElement = (nodeEl: HTMLElement, rawTarget: HTMLElement | null) => {
    const path = nodeEl.dataset.nodePath;
    if (!path) return;
    const entries = nodeMap.get(path);
    if (!entries?.length) return;

    let preferred: Block["type"][];
    if (rawTarget?.closest("img, svg")) {
      preferred = ["image", "heading", "paragraph", "list", "code", "formula"];
    } else if (rawTarget?.closest("math")) {
      preferred = ["formula", "paragraph", "heading", "list", "code", "image"];
    } else if (nodeEl.tagName === "TABLE") {
      preferred = ["table"];
    } else {
      preferred = ["heading", "paragraph", "list", "code", "image", "formula"];
    }

    const matched = pickEntryForTarget(entries, preferred);
    if (matched) {
      onSelect(matched.selection, { reveal: true, showBlocks: true });
    }
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    // 允许用户正常拖选原文文字复制，不干扰选词
    const selectionText = window.getSelection?.()?.toString().trim();
    if (selectionText) return;

    const target = event.target instanceof HTMLElement ? event.target : null;
    const nodeEl = target?.closest<HTMLElement>(".wb-docx-node[data-anchored='true']");
    if (!nodeEl) return;
    selectNodeElement(nodeEl, target);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const nodeEl = target?.closest<HTMLElement>(".wb-docx-node[data-anchored='true']");
    if (!nodeEl) return;
    event.preventDefault();
    selectNodeElement(nodeEl, target);
  };

  const scale = Math.max(0.25, zoomPercent / 100);
  const scaledWidth = naturalSize ? Math.round(naturalSize.width * scale) : undefined;
  const scaledHeight = naturalSize ? Math.round(naturalSize.height * scale) : undefined;

  return (
    <div className="wb-docx-stage" aria-label="Word 原版分页预览">
      <div ref={styleRef} className="hidden" aria-hidden="true" />
      {rendering && (
        <div
          role="status"
          className="mx-auto flex max-w-[520px] items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
        >
          <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
          正在还原 Word 原版排版…
        </div>
      )}
      <div
        className="wb-docx-sizer"
        style={
          scaledWidth && scaledHeight
            ? { width: `${scaledWidth}px`, height: `${scaledHeight}px` }
            : undefined
        }
      >
        <div
          ref={bodyRef}
          className="wb-docx-scale-layer"
          style={
            naturalSize
              ? {
                  width: `${naturalSize.width}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }
              : rendering
                ? { visibility: "hidden", position: "absolute", pointerEvents: "none" }
                : undefined
          }
          onClick={handleClick}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  );
}
