import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { LoaderCircleIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  bboxRect,
  BLOCK_TYPE_LABELS,
  decodePreviewBlob,
  pageEntries,
  previewErrorMessage,
  type AnchorEntry,
  type RectPercent,
} from "./model";
import type { Anchor, Client, IR, Selection } from "./types";

interface PageSlotState {
  status: "loading" | "png" | "text" | "error";
  url?: string;
  text?: string;
  width?: number;
  height?: number;
  error?: string;
}

export interface ScrollJumpRequest {
  page: number;
  nonce: number;
  focusSelection?: boolean;
}

interface Props {
  client: Client;
  result: IR;
  pages: number[];
  anchor?: Anchor;
  selection?: Selection;
  zoomPercent: number;
  fallbackWidth: number;
  showBoxes: boolean;
  suppressAutoScroll?: boolean;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  jumpRequest: ScrollJumpRequest | null;
  onSelect: (selection: Selection, options?: { reveal?: boolean; showBlocks?: boolean }) => void;
  onVisiblePageChange: (page: number) => void;
  onFirstNaturalSize: (size: { width: number; height: number }) => void;
}

const MAX_CACHED_PNGS = 24;

export function ContinuousPageStream({
  client,
  result,
  pages,
  anchor,
  selection,
  zoomPercent,
  fallbackWidth,
  showBoxes,
  suppressAutoScroll,
  scrollRootRef,
  jumpRequest,
  onSelect,
  onVisiblePageChange,
  onFirstNaturalSize,
}: Props) {
  const [slotMap, setSlotMap] = useState<Map<number, PageSlotState>>(() => new Map());
  const [visibleSet, setVisibleSet] = useState<Set<number>>(() => new Set(pages.slice(0, 3)));
  const [defaultAspect, setDefaultAspect] = useState(1.414);
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const [retryMap, setRetryMap] = useState<Map<number, number>>(() => new Map());

  const pageEls = useRef<Map<number, HTMLDivElement>>(new Map());
  const selectedRef = useRef<HTMLButtonElement>(null);
  const inflight = useRef<Map<number, AbortController>>(new Map());
  const urlCache = useRef<Map<number, string>>(new Map());
  const lruOrder = useRef<number[]>([]);
  const firstNaturalReported = useRef(false);
  const suppressSyncUntil = useRef(0);
  const visibleSetRef = useRef(visibleSet);
  visibleSetRef.current = visibleSet;
  const reduceMotion = useReducedMotion();

  // 切换文档版本时彻底清理已分配的 Blob URL 与请求
  useEffect(() => {
    const controllers = inflight.current;
    const urls = urlCache.current;
    firstNaturalReported.current = false;
    setSlotMap(new Map());
    setVisibleSet(new Set(pages.slice(0, 3)));
    setMeasuredWidth(undefined);
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort();
      controllers.clear();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
      lruOrder.current = [];
    };
  }, [result.request_no, result.rev_no]);

  // 监听进入视口附近的页面槽位
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root || typeof IntersectionObserver === "undefined") {
      setVisibleSet(new Set(pages.slice(0, 6)));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setVisibleSet((prev) => {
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
    for (const el of pageEls.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [pages, scrollRootRef]);

  // 仅拉取当前接近视口的页图，并用有界 LRU 回收远离视口的旧 Blob URL
  useEffect(() => {
    const toLoad: number[] = [];
    for (const pageNo of visibleSet) {
      const existing = slotMap.get(pageNo);
      if (!existing && !inflight.current.has(pageNo)) {
        toLoad.push(pageNo);
      }
    }
    if (!toLoad.length) return;

    setSlotMap((prev) => {
      const next = new Map(prev);
      for (const pageNo of toLoad) {
        if (!next.has(pageNo)) next.set(pageNo, { status: "loading" });
      }
      return next;
    });

    for (const pageNo of toLoad) {
      const controller = new AbortController();
      inflight.current.set(pageNo, controller);
      client
        .getPreview(result.request_no, result.rev_no, { page_no: pageNo }, controller.signal)
        .then(async (blob) => {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (controller.signal.aborted) return;
          const decoded = decodePreviewBlob(bytes);
          if (decoded.kind === "png") {
            const url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
            if (controller.signal.aborted) {
              URL.revokeObjectURL(url);
              return;
            }
            const oldUrl = urlCache.current.get(pageNo);
            if (oldUrl) URL.revokeObjectURL(oldUrl);
            urlCache.current.set(pageNo, url);
            lruOrder.current = [...lruOrder.current.filter((p) => p !== pageNo), pageNo];

            const evicted: number[] = [];
            while (lruOrder.current.length > MAX_CACHED_PNGS) {
              const candidateIdx = lruOrder.current.findIndex((p) => !visibleSetRef.current.has(p));
              if (candidateIdx < 0) break;
              const [victim] = lruOrder.current.splice(candidateIdx, 1);
              const victimUrl = urlCache.current.get(victim);
              if (victimUrl) URL.revokeObjectURL(victimUrl);
              urlCache.current.delete(victim);
              evicted.push(victim);
            }

            setSlotMap((prev) => {
              const next = new Map(prev);
              for (const victim of evicted) next.delete(victim);
              next.set(pageNo, { status: "png", url });
              return next;
            });
          } else if (decoded.kind === "text") {
            setSlotMap((prev) => {
              const next = new Map(prev);
              next.set(pageNo, { status: "text", text: decoded.text });
              return next;
            });
          } else {
            setSlotMap((prev) => {
              const next = new Map(prev);
              next.set(pageNo, { status: "error", error: "预览内容为空或格式不受支持。" });
              return next;
            });
          }
        })
        .catch((error) => {
          if (controller.signal.aborted || (error as { name?: string } | null)?.name === "AbortError") return;
          setSlotMap((prev) => {
            const next = new Map(prev);
            next.set(pageNo, { status: "error", error: previewErrorMessage(error) });
            return next;
          });
        })
        .finally(() => {
          inflight.current.delete(pageNo);
        });
    }
  }, [visibleSet, slotMap, client, result.request_no, result.rev_no, retryMap]);

  // 随用户上下滚动实时同步顶部工具栏中的当前页码
  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root) return;
    let rafId = 0;
    const syncPage = () => {
      rafId = 0;
      if (Date.now() < suppressSyncUntil.current) return;
      const rootRect = root.getBoundingClientRect();
      const probeY = rootRect.top + rootRect.height * 0.35;
      let bestPage = pages[0];
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const pageNo of pages) {
        const el = pageEls.current.get(pageNo);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const center = rect.top + rect.height / 2;
        const contains = rect.top <= probeY && rect.bottom >= probeY;
        const distance = contains ? 0 : Math.abs(center - probeY);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestPage = pageNo;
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
  }, [pages, scrollRootRef, onVisiblePageChange]);

  // 响应工具栏翻页按钮或右侧点击内容块时的跳转请求
  useEffect(() => {
    if (!jumpRequest) return;
    suppressSyncUntil.current = Date.now() + 450;
    const pageEl = pageEls.current.get(jumpRequest.page);
    if (jumpRequest.focusSelection && selectedRef.current) {
      selectedRef.current.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
      return;
    }
    if (pageEl) {
      pageEl.scrollIntoView({
        block: "start",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    }
  }, [jumpRequest, reduceMotion]);

  // 选区变化且对应页的定位框已挂载时，仅对来自右侧/外部的定位请求滚动到可见区域
  const selectionKey = selection ? `${selection.blockNo}:${selection.partNo}` : "";
  const selectedPageLoaded = anchor?.kind === "PAGE" && slotMap.get(anchor.page_no)?.status === "png";
  useEffect(() => {
    if (!selectionKey || !selectedPageLoaded || suppressAutoScroll) return;
    const target = selectedRef.current;
    if (!target) return;
    suppressSyncUntil.current = Date.now() + 450;
    target.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [selectionKey, selectedPageLoaded, suppressAutoScroll, reduceMotion]);

  function retryPage(pageNo: number) {
    setSlotMap((prev) => {
      const next = new Map(prev);
      next.delete(pageNo);
      return next;
    });
    setRetryMap((prev) => {
      const next = new Map(prev);
      next.set(pageNo, (prev.get(pageNo) ?? 0) + 1);
      return next;
    });
  }

  const basePageWidth = measuredWidth ?? fallbackWidth;

  return (
    <div className="wb-page-stream" role="list" aria-label={`共 ${pages.length} 页连续原文`}>
      {pages.map((pageNo) => {
        const slot = slotMap.get(pageNo);
        const pageWidthPx = Math.round(((slot?.width ?? basePageWidth) * zoomPercent) / 100);
        const placeholderHeight = Math.max(260, Math.round(pageWidthPx * defaultAspect));

        const hotspots: { entry: AnchorEntry; rect: RectPercent }[] = [];
        if (slot?.status === "png" && showBoxes) {
          for (const entry of pageEntries(result, pageNo)) {
            if (entry.anchor.kind !== "PAGE") continue;
            const rect = bboxRect(entry.anchor.bbox);
            if (rect) hotspots.push({ entry, rect });
          }
        }

        return (
          <div
            key={pageNo}
            role="listitem"
            data-page-no={pageNo}
            ref={(el) => {
              if (el) pageEls.current.set(pageNo, el);
              else pageEls.current.delete(pageNo);
            }}
            className="wb-page-slot"
            style={{ width: `${pageWidthPx}px` }}
          >
            <div className="wb-page-slot-label">
              <span>第 {pageNo} 页</span>
              <span className="text-muted-foreground/70">/ {pages.length}</span>
            </div>

            {slot?.status === "png" && slot.url ? (
              <div className="wb-paper wb-paper-page" style={{ width: `${pageWidthPx}px` }}>
                <img
                  src={slot.url}
                  alt={`原文预览 · 第 ${pageNo} 页`}
                  draggable={false}
                  onLoad={(event) => {
                    const img = event.currentTarget;
                    const w = img.naturalWidth || 1;
                    const h = img.naturalHeight || 1;
                    if (!firstNaturalReported.current) {
                      firstNaturalReported.current = true;
                      setMeasuredWidth(w);
                      setDefaultAspect(h / w);
                      onFirstNaturalSize({ width: w, height: h });
                    }
                    setSlotMap((prev) => {
                      const cur = prev.get(pageNo);
                      if (!cur || (cur.width === w && cur.height === h)) return prev;
                      const next = new Map(prev);
                      next.set(pageNo, { ...cur, width: w, height: h });
                      return next;
                    });
                  }}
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
                      aria-label={`定位到第 ${pageNo} 页内容块 ${entry.block.block_no} 片段 ${entry.anchor.part_no}`}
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
              </div>
            ) : slot?.status === "text" ? (
              <div className="wb-paper wb-paper-text" style={{ width: `${pageWidthPx}px` }}>
                {slot.text}
              </div>
            ) : slot?.status === "error" ? (
              <div
                className="wb-paper flex flex-col items-center justify-center gap-2 rounded-[4px] border border-border px-4 py-8 text-center text-sm text-muted-foreground"
                style={{ width: `${pageWidthPx}px`, minHeight: `${Math.min(placeholderHeight, 320)}px` }}
              >
                <span>第 {pageNo} 页加载失败：{slot.error}</span>
                <Button type="button" variant="outline" size="xs" onClick={() => retryPage(pageNo)}>
                  <RefreshCwIcon className="size-3" aria-hidden="true" />
                  重试
                </Button>
              </div>
            ) : (
              <div
                className="wb-paper flex items-center justify-center gap-2 rounded-[2px] text-sm text-muted-foreground"
                style={{ width: `${pageWidthPx}px`, height: `${placeholderHeight}px` }}
              >
                {slot?.status === "loading" ? (
                  <>
                    <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
                    正在加载第 {pageNo} 页…
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground/70">第 {pageNo} 页</span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
