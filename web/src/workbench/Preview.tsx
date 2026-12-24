import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FrameIcon,
  LoaderCircleIcon,
  MinusIcon,
  MoveHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { saveBlob } from "@/utils/format";
import { ContinuousPageStream, type ScrollJumpRequest } from "./ContinuousPageStream";
import { OriginalDocumentView } from "./OriginalDocumentView";
import {
  detectOriginalFormat,
  isLegacyBinaryFormat,
  parseGridPreviewDocument,
  parseOriginalDocument,
  type ParsedOriginalDoc,
} from "./originalDoc";
import {
  bboxRect,
  BLOCK_TYPE_LABELS,
  clampNumber,
  decodePreviewBlob,
  detectDelimitedText,
  entriesForQuery,
  findSelection,
  fitImageZoom,
  IMAGE_MAX_ZOOM,
  IMAGE_MIN_ZOOM,
  pageEntries,
  pageNavigation,
  previewErrorMessage,
  previewQueryKey,
  previewQueryProblem,
  queryForAnchor,
  sortedAnchors,
  sourceLabel,
  TEXT_MAX_ZOOM,
  TEXT_MIN_ZOOM,
  textBaseWidth,
  ZOOM_STEP,
  type AnchorEntry,
  type RectPercent,
  type ZoomMode,
} from "./model";
import type { Anchor, Client, IR, Query, Selection } from "./types";

type Fragment =
  | { key: string; status: "ready"; kind: "png"; url: string }
  | { key: string; status: "ready"; kind: "text"; text: string }
  | { key: string; status: "error"; message: string };

type OriginalState =
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; doc: ParsedOriginalDoc }
  | { key: string; status: "server-png" }
  | { key: string; status: "fallback"; reason: string };

interface Props {
  client: Client;
  result: IR;
  fileId?: string;
  filename?: string;
  formatCode?: string;
  /** 当前复核内容块；锚点缺失时仍应显示具体块的上下文 */
  blockNo?: number;
  selection?: Selection;
  onSelect: (selection: Selection, options?: { reveal?: boolean; showBlocks?: boolean }) => void;
  className?: string;
}

function partShortLabel(anchor: Anchor): string {
  if (anchor.kind === "PAGE") return `第 ${anchor.page_no} 页`;
  if (anchor.kind === "NODE") return "原生节点";
  return "工作表";
}

export function Preview({ client, result, fileId, filename, formatCode, blockNo, selection, onSelect, className }: Props) {
  const [fragment, setFragment] = useState<Fragment>();
  const [originalState, setOriginalState] = useState<OriginalState>();
  const [downloadingOriginal, setDownloadingOriginal] = useState(false);
  const [attempt, retry] = useState(0);
  const [imageMeta, setImageMeta] = useState<{ key: string; width: number; height: number }>();
  const [imageReadyKey, setImageReadyKey] = useState<string>();
  const [zoomMode, setZoomMode] = useState<ZoomMode>("fit-width");
  const [manualZoom, setManualZoom] = useState(100);
  const [showBoxes, setShowBoxes] = useState(true);
  const [mdViewMode, setMdViewMode] = useState<"rendered" | "source">("rendered");
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [browse, setBrowse] = useState<{ anchorSig: string; page: number }>();
  const [streamNatural, setStreamNatural] = useState<{ key: string; width: number; height: number }>();
  const [jumpRequest, setJumpRequest] = useState<ScrollJumpRequest | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const lastLoadedQuery = useRef<string | undefined>(undefined);
  const jumpNonce = useRef(0);
  const leftSelectKeyRef = useRef<string | null>(null);
  const reduceMotion = useReducedMotion();

  const match = findSelection(result, selection);
  const block = match?.block ?? result.blocks.find((item) => item.block_no === blockNo);
  const anchor = match?.anchor;
  const asset = block ? result.assets.find((item) => item.block_no === block.block_no) : undefined;
  const anchorSig = anchor ? `${anchor.kind}|${anchor.part_no}|${JSON.stringify(queryForAnchor(anchor))}` : "";
  const anchorQuery = useMemo(() => (anchor ? queryForAnchor(anchor) : undefined), [anchor]);
  const queryProblem = anchor ? previewQueryProblem(anchor) : undefined;
  // 浏览页与复核对象分离：翻页只改变 currentPage，不改变选区
  const currentPage =
    anchor?.kind === "PAGE"
      ? browse && browse.anchorSig === anchorSig
        ? browse.page
        : anchor.page_no
      : undefined;
  const viewQuery: Query | undefined = useMemo(() => {
    if (!anchorQuery) return undefined;
    if (anchor?.kind === "PAGE" && currentPage !== undefined) return { page_no: currentPage };
    return anchorQuery;
  }, [anchor?.kind, anchorQuery, currentPage]);
  const viewKey = viewQuery ? previewQueryKey(result, viewQuery) : "";
  const queryRef = useRef(viewQuery);
  queryRef.current = viewQuery;
  const problemRef = useRef(queryProblem);
  problemRef.current = queryProblem;

  const originalFormat = useMemo(() => detectOriginalFormat(filename, formatCode), [filename, formatCode]);
  const legacyBinary = useMemo(() => isLegacyBinaryFormat(filename, formatCode), [filename, formatCode]);
  const originalKey =
    originalFormat && fileId && client.downloadOriginal
      ? `${result.request_no}#${result.rev_no}:${fileId}:${originalFormat}`
      : "";

  useEffect(() => {
    if (!originalKey || !originalFormat || !fileId || !client.downloadOriginal) {
      setOriginalState(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setOriginalState({ key: originalKey, status: "loading" });

    (async () => {
      // PPTX 优先检查后端是否已产出高保真页图（previews/{page}.png），有则直接走连续页图流
      if (originalFormat === "pptx") {
        try {
          const probeBlob = await client.getPreview(result.request_no, result.rev_no, { page_no: 1 }, signal);
          const probeBytes = new Uint8Array(await probeBlob.arrayBuffer());
          if (signal.aborted) return;
          if (decodePreviewBlob(probeBytes).kind === "png") {
            setOriginalState({ key: originalKey, status: "server-png" });
            return;
          }
        } catch (error) {
          if (signal.aborted || (error as { name?: string } | null)?.name === "AbortError") return;
        }
      }
      const blob = await client.downloadOriginal!(fileId, signal);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (signal.aborted) return;
      const parsed = await parseOriginalDocument(bytes, originalFormat);
      if (signal.aborted) return;
      setOriginalState({ key: originalKey, status: "ready", doc: parsed });
    })().catch((error) => {
      if (signal.aborted || (error as { name?: string } | null)?.name === "AbortError") return;
      setOriginalState({
        key: originalKey,
        status: "fallback",
        reason: previewErrorMessage(error),
      });
    });

    return () => controller.abort();
  }, [client, fileId, originalFormat, originalKey, result.request_no, result.rev_no, attempt]);

  const activeOriginal =
    originalKey && originalState && originalState.key === originalKey ? originalState : undefined;
  const originalDoc = activeOriginal?.status === "ready" ? activeOriginal.doc : undefined;
  const waitingForOriginal = Boolean(originalKey) && (!activeOriginal || activeOriginal.status === "loading");
  const pageNav =
    anchor?.kind === "PAGE" && currentPage !== undefined ? pageNavigation(result, currentPage) : undefined;
  // 保持连续页图流的页码数组引用稳定，避免滚动翻页时重建 IntersectionObserver
  const streamPagesKey = pageNav ? pageNav.pages.join(",") : "";
  const streamPages = useMemo(
    () => (streamPagesKey ? streamPagesKey.split(",").map(Number) : []),
    [streamPagesKey],
  );
  const usePageStream = Boolean(
    anchor?.kind === "PAGE" &&
      !queryProblem &&
      !waitingForOriginal &&
      !originalDoc &&
      streamPages.length > 1,
  );
  const shouldFetchFragment =
    !usePageStream &&
    (!originalKey || activeOriginal?.status === "fallback" || activeOriginal?.status === "server-png");

  useEffect(() => {
    const activeQuery = queryRef.current;
    if (!shouldFetchFragment || !viewKey || problemRef.current || !activeQuery) {
      setFragment(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    setFragment(undefined);
    client
      .getPreview(result.request_no, result.rev_no, activeQuery, signal)
      .then(async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (signal.aborted) return;
        const decoded = decodePreviewBlob(bytes);
        if (decoded.kind === "empty") {
          setFragment({ key: viewKey, status: "error", message: "预览内容为空。" });
          return;
        }
        if (decoded.kind === "unsupported") {
          setFragment({ key: viewKey, status: "error", message: "暂不支持该预览格式（仅支持 PNG 与 UTF-8 文本）。" });
          return;
        }
        if (decoded.kind === "png") {
          url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
          if (signal.aborted) {
            URL.revokeObjectURL(url);
            url = undefined;
            return;
          }
          setFragment({ key: viewKey, status: "ready", kind: "png", url });
          return;
        }
        setFragment({ key: viewKey, status: "ready", kind: "text", text: decoded.text });
      })
      .catch((error) => {
        if (signal.aborted || (error as { name?: string } | null)?.name === "AbortError") return;
        setFragment({ key: viewKey, status: "error", message: previewErrorMessage(error) });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, result.request_no, result.rev_no, viewKey, attempt, shouldFetchFragment]);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const update = () =>
      setCanvasSize((previous) =>
        previous.width === element.clientWidth && previous.height === element.clientHeight
          ? previous
          : { width: element.clientWidth, height: element.clientHeight },
      );
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const docKey = `${result.request_no}#${result.rev_no}`;
  const current =
    shouldFetchFragment && anchor && !queryProblem && fragment && fragment.key === viewKey ? fragment : undefined;
  const ready = current?.status === "ready" ? current : undefined;
  const errorMessage = current?.status === "error" ? current.message : undefined;
  const allGridSheetNames = useMemo(() => {
    const names: string[] = [];
    for (const item of result.blocks) {
      for (const a of item.anchors) {
        if (a.kind === "GRID" && a.sheet_name && !names.includes(a.sheet_name)) {
          names.push(a.sheet_name);
        }
      }
    }
    return names;
  }, [result.blocks]);
  // .xls 等旧版表格无法在浏览器直接解包原件，但后端已返回当前工作表 CSV；将其还原为带列头与合并单元格的电子表格视图
  const fallbackGridDoc = useMemo(() => {
    if (originalDoc || ready?.kind !== "text" || anchor?.kind !== "GRID") return undefined;
    return parseGridPreviewDocument(ready.text, anchor.sheet_name, asset?.caption, allGridSheetNames) ?? undefined;
  }, [originalDoc, ready, anchor, asset?.caption, allGridSheetNames]);
  const effectiveOriginalDoc = originalDoc ?? fallbackGridDoc;
  const isRichDocx = Boolean(effectiveOriginalDoc?.kind === "docx" && effectiveOriginalDoc.rawBytes);
  const natural =
    effectiveOriginalDoc?.kind === "pptx"
      ? { key: originalKey, width: effectiveOriginalDoc.widthPx, height: effectiveOriginalDoc.heightPx }
      : (usePageStream || isRichDocx) && streamNatural && streamNatural.key === docKey
        ? streamNatural
        : ready?.kind === "png" && imageMeta && imageMeta.key === viewKey
          ? imageMeta
          : undefined;

  const availableWidth = Math.max((canvasSize.width || 600) - 48, 240);
  const availableHeight = Math.max((canvasSize.height || 560) - 64, 200);
  const textWidth = textBaseWidth(availableWidth);
  const isImageLike = Boolean(
    effectiveOriginalDoc?.kind === "pptx" || isRichDocx || usePageStream || ready?.kind === "png",
  );
  const isTextLike = Boolean(
    (effectiveOriginalDoc && effectiveOriginalDoc.kind !== "pptx" && !isRichDocx) || ready?.kind === "text",
  );
  const hasVisualReady = Boolean(effectiveOriginalDoc || usePageStream || ready);

  let effectiveZoom = 100;
  if (isImageLike && natural) {
    effectiveZoom =
      zoomMode === "manual"
        ? clampNumber(manualZoom, IMAGE_MIN_ZOOM, IMAGE_MAX_ZOOM)
        : fitImageZoom(zoomMode, natural.width, natural.height, availableWidth, availableHeight);
  } else if (isTextLike) {
    effectiveZoom =
      zoomMode === "manual" ? clampNumber(manualZoom, TEXT_MIN_ZOOM, TEXT_MAX_ZOOM) : 100;
  }
  const minZoom = isTextLike ? TEXT_MIN_ZOOM : IMAGE_MIN_ZOOM;
  const maxZoom = isTextLike ? TEXT_MAX_ZOOM : IMAGE_MAX_ZOOM;
  const roundedZoom = Math.round(effectiveZoom);
  const isImage = isImageLike;
  const readyForLayout =
    Boolean(effectiveOriginalDoc) ||
    usePageStream ||
    (Boolean(ready) && (ready?.kind === "text" || (natural && imageReadyKey === viewKey)));

  async function handleDownloadOriginal() {
    if (!fileId || !client.downloadOriginal || downloadingOriginal) return;
    setDownloadingOriginal(true);
    try {
      const blob = await client.downloadOriginal(fileId);
      saveBlob(blob, filename || `original-${fileId}`);
    } catch {
      // 下载失败时不破坏当前预览状态
    } finally {
      setDownloadingOriginal(false);
    }
  }

  const parts = block ? sortedAnchors(block) : [];
  const partIndex = anchor ? parts.findIndex((item) => item.part_no === anchor.part_no) : -1;
  const awayFromSelection =
    anchor?.kind === "PAGE" && currentPage !== undefined && currentPage !== anchor.page_no;
  const viewEntries: AnchorEntry[] = viewQuery && ready ? entriesForQuery(result, viewQuery) : [];
  const delimitedText = ready?.kind === "text" ? detectDelimitedText(ready.text) : undefined;

  const hotspots: { entry: AnchorEntry; rect: RectPercent }[] = [];
  if (ready?.kind === "png" && showBoxes && anchor?.kind === "PAGE" && currentPage !== undefined) {
    for (const entry of pageEntries(result, currentPage)) {
      if (entry.anchor.kind !== "PAGE") continue;
      const rect = bboxRect(entry.anchor.bbox);
      if (rect) hotspots.push({ entry, rect });
    }
  }
  const selectedRect =
    anchor?.kind === "PAGE" && ready?.kind === "png" && currentPage === anchor.page_no && showBoxes
      ? bboxRect(anchor.bbox)
      : undefined;

  const selectionSignature = anchor && block ? `${viewKey}|${block.block_no}|${anchor.part_no}` : "";
  const isContinuousStream = usePageStream || originalDoc?.kind === "pptx";
  const lastSelectionAnchorSig = useRef<string>("");
  const currentSelKey = selection ? `${selection.blockNo}:${selection.partNo}` : "";
  const selectedFromLeft = Boolean(currentSelKey && leftSelectKeyRef.current === currentSelKey);

  const handleSelectFromLeft = useCallback(
    (next: Selection, options?: { reveal?: boolean; showBlocks?: boolean }) => {
      leftSelectKeyRef.current = `${next.blockNo}:${next.partNo}`;
      onSelect(next, options);
    },
    [onSelect],
  );

  // 右侧或其他外部来源更新选区后清除左栏抑制标记
  useEffect(() => {
    if (leftSelectKeyRef.current && leftSelectKeyRef.current !== currentSelKey) {
      leftSelectKeyRef.current = null;
    }
  }, [currentSelKey]);

  useEffect(() => {
    if (!isContinuousStream || anchor?.kind !== "PAGE") return;
    if (lastSelectionAnchorSig.current === anchorSig) return;
    lastSelectionAnchorSig.current = anchorSig;
    if (selectedFromLeft) return;
    jumpNonce.current += 1;
    setJumpRequest({ page: anchor.page_no, nonce: jumpNonce.current, focusSelection: true });
  }, [isContinuousStream, anchor, anchorSig, selectedFromLeft]);

  useEffect(() => {
    if (!readyForLayout || isContinuousStream || originalDoc) return;
    const canvas = canvasRef.current;
    const isNewQuery = lastLoadedQuery.current !== viewKey;
    if (canvas && isNewQuery) {
      canvas.scrollTo({ top: 0, left: 0, behavior: "auto" });
      lastLoadedQuery.current = viewKey;
    }
    if (selectedFromLeft) return;
    const target = selectedRef.current;
    if (target) {
      target.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    }
  }, [readyForLayout, isContinuousStream, originalDoc, viewKey, selectionSignature, selectedFromLeft, reduceMotion, natural?.width, natural?.height]);

  const handleVisiblePageChange = useCallback(
    (pageNo: number) => {
      setBrowse((prev) => (prev && prev.anchorSig === anchorSig && prev.page === pageNo ? prev : { anchorSig, page: pageNo }));
    },
    [anchorSig],
  );

  const handleFirstNaturalSize = useCallback(
    (size: { width: number; height: number }) => {
      setStreamNatural({ key: docKey, width: size.width, height: size.height });
    },
    [docKey],
  );

  function goToPage(pageNo: number | undefined, focusSelection = false) {
    if (pageNo === undefined || !anchor) return;
    setBrowse({ anchorSig, page: pageNo });
    if (isContinuousStream) {
      jumpNonce.current += 1;
      setJumpRequest({ page: pageNo, nonce: jumpNonce.current, focusSelection });
    }
  }

  function resetZoom() {
    setZoomMode("fit-width");
  }

  function zoomBy(delta: number) {
    const next = clampNumber(Math.round(effectiveZoom) + delta, minZoom, maxZoom);
    setZoomMode("manual");
    setManualZoom(next);
  }

  // 支持在原文画布上通过 Ctrl + 滚轮缩放，以及 [ / ] 切换已知锚点页
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hasVisualReady) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      setZoomMode("manual");
      setManualZoom((prev) => {
        const base = zoomMode === "manual" ? prev : Math.round(effectiveZoom);
        return clampNumber(base + delta, minZoom, maxZoom);
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [hasVisualReady, zoomMode, effectiveZoom, minZoom, maxZoom]);

  useEffect(() => {
    if (!pageNav || !anchor) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]'))
      ) {
        return;
      }
      if (event.key === "[" && pageNav.prev !== undefined) {
        event.preventDefault();
        goToPage(pageNav.prev);
      } else if (event.key === "]" && pageNav.next !== undefined) {
        event.preventDefault();
        goToPage(pageNav.next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pageNav, anchor, anchorSig, isContinuousStream]);

  function handleImageError() {
    if (fragment && fragment.key === viewKey && fragment.status === "ready" && fragment.kind === "png") {
      URL.revokeObjectURL(fragment.url);
    }
    setFragment({ key: viewKey, status: "error", message: "预览图片无法显示，请重试。" });
  }

  const blockTitle = asset?.caption?.trim()
    ? asset.caption
    : block
      ? block.text && !block.text.startsWith("[[asset:") && block.text.trim()
        ? block.text
        : `内容块 #${block.block_no}`
      : "";
  const reviewContext = block
    ? `#${block.block_no} ${blockTitle} · ${anchor ? `片段 ${parts.length > 1 ? `${partIndex + 1}/${parts.length}` : "1"} · ${sourceLabel(anchor)}` : "缺少来源片段"}`
    : "未选中内容块";

  return (
    <section
      aria-label="原文预览"
      className={cn("grid min-h-0 min-w-0 grid-rows-[44px_30px_minmax(0,1fr)]", className)}
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto border-b border-border px-4 [scrollbar-width:none]">
        <b className="mr-auto shrink-0 text-sm">原文</b>
        {originalDoc?.kind === "text" && originalDoc.isMarkdown && (
          <div
            className="mr-1 flex shrink-0 items-center rounded-[6px] border border-border bg-table-header p-0.5"
            role="group"
            aria-label="切换 Markdown 视图"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "h-6 rounded-[4px] px-2 text-[11.5px]",
                mdViewMode === "rendered" && "bg-surface font-medium text-primary shadow-xs hover:bg-surface",
              )}
              aria-pressed={mdViewMode === "rendered"}
              onClick={() => setMdViewMode("rendered")}
            >
              渲染
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                "h-6 rounded-[4px] px-2 text-[11.5px]",
                mdViewMode === "source" && "bg-surface font-medium text-primary shadow-xs hover:bg-surface",
              )}
              aria-pressed={mdViewMode === "source"}
              onClick={() => setMdViewMode("source")}
            >
              源码
            </Button>
          </div>
        )}
        {anchor && pageNav && currentPage !== undefined && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={pageNav.hasTotalPages ? "上一页" : "上一已知锚点页"}
              title={
                pageNav.prev
                  ? `查看第 ${pageNav.prev} 页${pageNav.hasTotalPages ? "" : "（已知锚点页）"}`
                  : pageNav.hasTotalPages
                    ? "已是第一页"
                    : "没有更早的已知锚点页"
              }
              disabled={pageNav.prev === undefined}
              onClick={() => goToPage(pageNav.prev)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="whitespace-nowrap text-sm tabular-nums">第 {currentPage} 页</span>
            <span
              className="whitespace-nowrap text-[12px] text-muted-foreground tabular-nums"
              title={
                pageNav.hasTotalPages
                  ? `文档共 ${pageNav.pages.length} 页`
                  : "接口未提供文档总页数；翻页仅在结果中存在来源锚点的页面之间进行"
              }
            >
              {pageNav.hasTotalPages ? `/ 共 ${pageNav.pages.length} 页` : `已知锚点页 ${pageNav.index + 1}/${pageNav.pages.length}`}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={pageNav.hasTotalPages ? "下一页" : "下一已知锚点页"}
              title={
                pageNav.next
                  ? `查看第 ${pageNav.next} 页${pageNav.hasTotalPages ? "" : "（已知锚点页）"}`
                  : pageNav.hasTotalPages
                    ? "已是最后一页"
                    : "没有更晚的已知锚点页"
              }
              disabled={pageNav.next === undefined}
              onClick={() => goToPage(pageNav.next)}
            >
              <ChevronRightIcon />
            </Button>
          </>
        )}
        {anchor && !pageNav && queryProblem === undefined && (
          <Badge
            variant="outline"
            className="min-w-0 max-w-[220px] shrink justify-start font-normal"
            title={sourceLabel(anchor)}
          >
            <span className="truncate">
              {anchor.kind === "NODE" ? `原生节点 · ${anchor.node_path}` : `工作表 · ${sourceLabel(anchor)}`}
            </span>
          </Badge>
        )}
        {(ready?.kind === "png" || usePageStream || Boolean(originalDoc)) && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn("shrink-0", showBoxes && "bg-accent text-primary hover:bg-accent hover:text-primary")}
            aria-label={showBoxes ? "隐藏原文定位高亮" : "显示原文定位高亮"}
            aria-pressed={showBoxes}
            title={showBoxes ? "隐藏原文定位高亮" : "显示原文定位高亮"}
            onClick={() => setShowBoxes((value) => !value)}
          >
            {showBoxes ? <EyeIcon aria-hidden="true" /> : <EyeOffIcon aria-hidden="true" />}
          </Button>
        )}
        {fileId && client.downloadOriginal && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label="下载原始文档"
            title={filename ? `下载原件：${filename}` : "下载原始文档"}
            disabled={downloadingOriginal}
            onClick={() => void handleDownloadOriginal()}
          >
            <DownloadIcon aria-hidden="true" />
          </Button>
        )}
        <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn(
            "shrink-0",
            hasVisualReady && zoomMode === "fit-width" && "bg-accent text-primary hover:bg-accent hover:text-primary",
          )}
          aria-label="适应宽度"
          aria-pressed={hasVisualReady ? zoomMode === "fit-width" : undefined}
          title={isImage ? "适应宽度（相对原图尺寸缩放）" : "适应宽度（100% 基准阅读布局）"}
          disabled={!hasVisualReady}
          onClick={() => setZoomMode("fit-width")}
        >
          <MoveHorizontalIcon />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cn(
            "shrink-0",
            isImage && zoomMode === "fit-page" && "bg-accent text-primary hover:bg-accent hover:text-primary",
          )}
          aria-label="适应页面"
          aria-pressed={isImage ? zoomMode === "fit-page" : undefined}
          title={isImage ? "适应页面（同时适配高度与宽度）" : "流式文档没有固定页面尺寸，无法适应整页"}
          disabled={!isImage}
          onClick={() => setZoomMode("fit-page")}
        >
          <FrameIcon />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label="缩小"
          disabled={!hasVisualReady || effectiveZoom <= minZoom + 0.01}
          onClick={() => zoomBy(-ZOOM_STEP)}
        >
          <MinusIcon />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-[54px] shrink-0 px-2 tabular-nums"
          aria-label={`当前缩放 ${roundedZoom}%，点击复位为适应宽度`}
          title={
            isImage
              ? `100% 表示预览图原始像素尺寸${natural ? `（${natural.width}×${natural.height}px）` : ""}；点击复位为适应宽度`
              : "100% 表示基准阅读布局；点击复位为适应宽度"
          }
          disabled={!hasVisualReady}
          onClick={resetZoom}
        >
          {roundedZoom}%
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label="放大"
          disabled={!hasVisualReady || effectiveZoom >= maxZoom - 0.01}
          onClick={() => zoomBy(ZOOM_STEP)}
        >
          <PlusIcon />
        </Button>
      </div>

      <div className="wb-context" aria-label="当前复核上下文">
        <span className="shrink-0 rounded-[4px] bg-accent px-1.5 py-0.5 text-[11px] font-semibold text-primary">
          复核
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground" title={reviewContext}>
          {reviewContext}
        </span>
        {parts.length > 1 && anchor && block && (
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="切换来源片段">
            {parts.map((item) => (
              <Button
                key={item.part_no}
                type="button"
                variant={item.part_no === anchor.part_no ? "secondary" : "ghost"}
                size="xs"
                className={cn(
                  "h-6 px-1.5 text-[11px]",
                  item.part_no === anchor.part_no && "bg-accent font-semibold text-primary hover:bg-accent",
                )}
                aria-pressed={item.part_no === anchor.part_no}
                title={`片段 ${item.part_no} · ${sourceLabel(item)}`}
                onClick={() => onSelect({ blockNo: block.block_no, partNo: item.part_no })}
              >
                片段 {item.part_no}·{partShortLabel(item)}
              </Button>
            ))}
          </div>
        )}
        {awayFromSelection && anchor?.kind === "PAGE" && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="h-6 shrink-0 px-2 text-[11px]"
            onClick={() => goToPage(anchor.page_no, true)}
          >
            回到第 {anchor.page_no} 页
          </Button>
        )}
      </div>

      <div
        ref={canvasRef}
        className="wb-canvas"
        role="region"
        aria-label="原文预览区域"
        aria-busy={waitingForOriginal || (!!anchor && !queryProblem && shouldFetchFragment && !current)}
        tabIndex={0}
      >
        {waitingForOriginal ? (
          <div role="status" className="mx-auto flex max-w-[520px] items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
            正在加载完整原文…
          </div>
        ) : effectiveOriginalDoc ? (
          <OriginalDocumentView
            doc={effectiveOriginalDoc}
            result={result}
            anchor={anchor}
            block={block}
            selection={selection}
            currentPage={currentPage}
            zoomPercent={effectiveZoom}
            baseWidth={textWidth}
            showBoxes={showBoxes}
            mdViewMode={mdViewMode}
            suppressAutoScroll={selectedFromLeft}
            scrollRootRef={canvasRef}
            jumpRequest={jumpRequest}
            onVisiblePageChange={handleVisiblePageChange}
            onFirstNaturalSize={handleFirstNaturalSize}
            onSelect={handleSelectFromLeft}
          />
        ) : usePageStream && streamPages.length > 0 ? (
          <ContinuousPageStream
            client={client}
            result={result}
            pages={streamPages}
            anchor={anchor}
            selection={selection}
            zoomPercent={effectiveZoom}
            fallbackWidth={textWidth}
            showBoxes={showBoxes}
            suppressAutoScroll={selectedFromLeft}
            scrollRootRef={canvasRef}
            jumpRequest={jumpRequest}
            onSelect={handleSelectFromLeft}
            onVisiblePageChange={handleVisiblePageChange}
            onFirstNaturalSize={handleFirstNaturalSize}
          />
        ) : !anchor ? (
          <p className="mx-auto max-w-[560px] rounded-[8px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            {block
              ? `内容块 #${block.block_no} 缺少来源锚点，无法加载原文预览。可在右侧查看内容块或资产。`
              : "当前内容块缺少来源锚点，无法加载原文预览。"}
          </p>
        ) : queryProblem ? (
          <div
            role="alert"
            className="mx-auto max-w-[560px] rounded-[8px] border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning"
          >
            <b className="block">{sourceLabel(anchor)} 无法预览</b>
            <p className="mt-1">{queryProblem}。请检查该内容块在结果中的来源信息。</p>
          </div>
        ) : errorMessage ? (
          <div
            role="alert"
            className="mx-auto flex max-w-[560px] flex-wrap items-center justify-center gap-3 rounded-[8px] border border-border bg-card px-4 py-5 text-sm"
          >
            <div className="min-w-0 text-center">
              <b className="block">{sourceLabel(anchor)} 预览暂不可用</b>
              <span className="mt-1 block text-muted-foreground">{errorMessage}</span>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => retry(attempt + 1)}>
              <RefreshCwIcon aria-hidden="true" />
              重试
            </Button>
          </div>
        ) : !ready ? (
          <div role="status" className="mx-auto flex max-w-[520px] items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
            正在加载{sourceLabel(anchor)} 原文…
          </div>
        ) : (
          <>
            {legacyBinary && fileId && client.downloadOriginal && (
              <div className="mx-auto mb-3 flex max-w-[720px] flex-wrap items-center justify-between gap-2 rounded-[7px] border border-border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">
                <span>旧版二进制文档暂不支持浏览器整篇渲染，当前显示该锚点的预览片段。</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="h-6 gap-1 px-2 text-[11.5px]"
                  disabled={downloadingOriginal}
                  onClick={() => void handleDownloadOriginal()}
                >
                  <DownloadIcon className="size-3" aria-hidden="true" />
                  下载原件
                </Button>
              </div>
            )}
            {awayFromSelection && anchor.kind === "PAGE" && (
              <p className="mx-auto mb-3 max-w-[720px] rounded-[7px] border border-border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">
                正在浏览第 {currentPage} 页；当前复核对象仍为内容块 #{block?.block_no} · 片段 {anchor.part_no}（来源第 {anchor.page_no} 页）。
              </p>
            )}
            {ready.kind === "png" && anchor.kind === "PAGE" && currentPage === anchor.page_no && !selectedRect && showBoxes && (
              <p
                role="status"
                className="mx-auto mb-3 max-w-[720px] rounded-[7px] border border-warning/30 bg-warning-bg px-3 py-2 text-[13px] text-warning"
              >
                当前片段的定位框无效（需要 [x1,y1,x2,y2] 且 x1&lt;x2、y1&lt;y2），无法在原文上高亮显示。
              </p>
            )}
            {ready.kind === "png" && anchor.kind !== "PAGE" && (
              <p className="mx-auto mb-3 max-w-[720px] rounded-[7px] border border-border bg-card px-3 py-2 text-[12.5px] text-muted-foreground">
                该片段以图片形式返回，接口未提供可高亮的坐标；可点击下方内容块回链定位。
              </p>
            )}
            {ready.kind === "png" ? (
              <div
                className="wb-paper wb-paper-page"
                style={{ width: natural ? `${(natural.width * effectiveZoom) / 100}px` : undefined }}
              >
                <img
                  src={ready.url}
                  alt={`原文预览 · ${sourceLabel(anchor)}`}
                  draggable={false}
                  onLoad={(event) => {
                    const image = event.currentTarget;
                    setImageMeta({ key: viewKey, width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
                    setImageReadyKey(viewKey);
                  }}
                  onError={handleImageError}
                />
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
                      aria-label={`定位到内容块 ${entry.block.block_no} 片段 ${entry.anchor.part_no}`}
                      title={`${BLOCK_TYPE_LABELS[entry.block.type]} · 块 #${entry.block.block_no} · 片段 ${entry.anchor.part_no}`}
                      style={{
                        left: `${rect.left}%`,
                        top: `${rect.top}%`,
                        width: `${rect.width}%`,
                        height: `${rect.height}%`,
                      }}
                      onClick={() => handleSelectFromLeft(entry.selection, { reveal: true, showBlocks: true })}
                    />
                  );
                })}
              </div>
            ) : delimitedText ? (
              <pre
                className="wb-paper wb-paper-text"
                style={{
                  width: `${(textWidth * effectiveZoom) / 100}px`,
                  fontSize: `${Math.max(9, (14 * effectiveZoom) / 100)}px`,
                  margin: 0,
                  whiteSpace: "pre",
                  overflowX: "auto",
                  fontFamily: "Consolas, monospace",
                  lineHeight: 1.65,
                }}
                aria-label={`原文文本 · ${sourceLabel(anchor)}`}
              >
                {ready.text}
              </pre>
            ) : (
              <div
                className="wb-paper wb-paper-text"
                style={{
                  width: `${(textWidth * effectiveZoom) / 100}px`,
                  fontSize: `${Math.max(9, (14 * effectiveZoom) / 100)}px`,
                }}
                aria-label={`原文文本 · ${sourceLabel(anchor)}`}
              >
                {ready.text}
              </div>
            )}
            {viewEntries.length > 0 &&
              (ready.kind === "text" || anchor.kind !== "PAGE" || hotspots.length === 0) && (
                <div className="mx-auto mt-4 flex max-w-[720px] flex-wrap items-center gap-2">
                  <span className="text-[13px] text-muted-foreground">
                    {anchor.kind === "PAGE" ? `第 ${currentPage} 页关联内容块` : "对应内容块"}
                  </span>
                  {viewEntries.map((entry) => {
                    const isSelected =
                      selection?.blockNo === entry.block.block_no &&
                      selection?.partNo === entry.anchor.part_no;
                    return (
                      <Button
                        key={`${entry.block.block_no}-${entry.anchor.part_no}`}
                        type="button"
                        variant={isSelected ? "default" : "outline"}
                        size="sm"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectFromLeft(entry.selection, { reveal: true, showBlocks: true })}
                      >
                        #{entry.block.block_no} · 片段 {entry.anchor.part_no}
                      </Button>
                    );
                  })}
                </div>
              )}
          </>
        )}
      </div>
    </section>
  );
}
