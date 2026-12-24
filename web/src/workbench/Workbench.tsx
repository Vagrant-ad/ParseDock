import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  Columns2Icon,
  DownloadIcon,
  FocusIcon,
  HistoryIcon,
  KeyboardIcon,
  LoaderCircleIcon,
  LockKeyholeIcon,
  Minimize2Icon,
  PanelLeftIcon,
  PanelRightIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { fileExtTone, formatDateTime, saveBlob } from "@/utils/format";
import { readLocation, readRevision } from "./access";
import { LocationView } from "./LocationView";
import {
  adjacentBlockNo,
  buildWorkbenchSearch,
  clampNumber,
  EXPORT_GROUPS,
  EXPORT_PARTS,
  exportErrorMessage,
  exportFileName,
  findSelection,
  firstSelectionOfBlock,
  isAbortError,
  locationErrorMessage,
  nextWarnSelection,
  parseWorkbenchSearch,
  requestErrorMessage,
  sortedAnchors,
  sortedBlocks,
} from "./model";
import { Preview } from "./Preview";
import { Results, type RevealTarget } from "./Results";
import type {
  Access,
  Client,
  ExportPart,
  IR,
  LocationResult,
  Revision,
  Route,
  SelectOptions,
  Selection,
  WorkbenchTab,
} from "./types";
import "./workbench.css";

interface Props extends Route {
  access: Access;
  client: Client;
  filename?: string;
  /** 宿主路由查询串，省略时读取 window.location.search */
  search?: string;
  /** denied 时的权限说明（例如无法确认权限） */
  notice?: string;
  onOpenRevision?: (revNo: number) => void;
  /** 跳转到当前请求的运行追溯页；缺失时不渲染追溯按钮 */
  onOpenTrace?: () => void;
  /** 返回任务列表等上一级入口；缺失时不渲染返回按钮 */
  onBack?: () => void;
  /** 权限探测失败时由宿主重新确认权限 */
  onRetryAccess?: () => void;
}

export function Workbench(props: Props) {
  const { taskId, requestNo, revNo, access } = props;
  // 切换结果或权限时同步丢弃旧视图和选区
  return <Revision key={JSON.stringify([taskId, requestNo, revNo, access])} {...props} />;
}

type ExportState =
  | { part: ExportPart; status: "loading" }
  | { part: ExportPart; status: "done"; filename: string }
  | { part: ExportPart; status: "error"; message: string }
  | { part: ExportPart; status: "cancelled" };

type RevisionStatus = "idle" | "loading" | "ready" | "error";

const SPLIT_MIN = 30;
const SPLIT_MAX = 70;
const SPLIT_DEFAULT = 53;

function Revision(props: Props) {
  const {
    client,
    requestNo,
    taskId,
    revNo,
    access,
    filename,
    search,
    notice,
    onOpenRevision,
    onOpenTrace,
    onBack,
    onRetryAccess,
  } = props;
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<IR>();
  const [error, setError] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const initialLink = useRef(search !== undefined ? search : typeof window !== "undefined" ? window.location.search : "");
  const previousSearch = useRef(search);
  const revealNonce = useRef(0);

  const [tab, setTab] = useState<WorkbenchTab>("blocks");
  const [blockNo, setBlockNo] = useState<number>();
  const [selection, setSelection] = useState<Selection>();
  const [activeAssetNo, setActiveAssetNo] = useState<number>();
  const [reveal, setReveal] = useState<RevealTarget | null>(null);

  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [revisionStatus, setRevisionStatus] = useState<RevisionStatus>("idle");
  const [revisionError, setRevisionError] = useState("");
  const [revisionAttempt, setRevisionAttempt] = useState(0);

  const [locationData, setLocationData] = useState<LocationResult>();
  const [locationLoading, setLocationLoading] = useState(access === "location");
  const [locationError, setLocationError] = useState("");
  const [locationAttempt, retryLocation] = useState(0);

  const [exportState, setExportState] = useState<ExportState>();
  const exportAbort = useRef<AbortController | null>(null);

  const [splitPercent, setSplitPercent] = useState(SPLIT_DEFAULT);
  const [maximized, setMaximized] = useState<"left" | "right" | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [dragging, setDragging] = useState(false);
  const deskRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startSplit: number; width: number } | null>(null);

  useEffect(() => {
    if (access !== "full") return;
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    setResult(undefined);
    setHydrated(false);
    readRevision(client, { taskId, requestNo, revNo }, access, signal)
      .then((data) => {
        if (signal.aborted) return;
        const parsed = parseWorkbenchSearch(initialLink.current, data);
        setTab(parsed.tab);
        setBlockNo(parsed.blockNo);
        setSelection(parsed.selection);
        if (parsed.tab === "assets") {
          const hasAssetBlock = parsed.blockNo !== undefined && data.assets.some((asset) => asset.block_no === parsed.blockNo);
          setActiveAssetNo(hasAssetBlock ? parsed.blockNo : data.assets[0]?.block_no);
        }
        setHydrated(true);
        setResult(data);
      })
      .catch((err) => {
        if (signal.aborted || isAbortError(err)) return;
        setError(
          requestErrorMessage(err, {
            notFound: "请求或版本不存在。",
            fallback: "解析结果加载失败。",
            forbidden: "没有查看权限。",
            network: "网络异常，请检查连接后重试。",
          }),
        );
      });
    return () => controller.abort();
  }, [client, taskId, requestNo, revNo, access, attempt]);

  useEffect(() => {
    if (access !== "location") return;
    const controller = new AbortController();
    const { signal } = controller;
    setLocationError("");
    setLocationData(undefined);
    setLocationLoading(true);
    readLocation(client, { taskId, requestNo, revNo }, access, signal)
      .then((data) => {
        if (signal.aborted) return;
        setLocationData(data);
        setLocationLoading(false);
      })
      .catch((err) => {
        if (signal.aborted || isAbortError(err)) return;
        setLocationError(locationErrorMessage(err));
        setLocationLoading(false);
      });
    return () => controller.abort();
  }, [client, taskId, requestNo, revNo, access, locationAttempt]);

  useEffect(() => {
    if (access !== "full") return;
    const controller = new AbortController();
    const { signal } = controller;
    setRevisionStatus("loading");
    setRevisionError("");
    client
      .listRevisions(requestNo, { page: 1, size: 100 }, signal)
      .then((page) => {
        if (signal.aborted) return;
        const items = Array.isArray(page?.items)
          ? page.items.filter((item) => Number.isInteger(item.rev_no) && item.rev_no >= 1)
          : [];
        setRevisions(items);
        setRevisionStatus("ready");
      })
      .catch((err) => {
        if (signal.aborted || isAbortError(err)) return;
        setRevisions([]);
        setRevisionError(
          requestErrorMessage(err, {
            notFound: "请求或版本不存在。",
            fallback: "历史版本列表加载失败。",
            forbidden: "没有查看历史版本的权限。",
            network: "网络异常，历史版本列表加载失败。",
          }),
        );
        setRevisionStatus("error");
      });
    return () => controller.abort();
  }, [client, requestNo, access, revisionAttempt]);

  useEffect(() => {
    return () => {
      exportAbort.current?.abort();
      exportAbort.current = null;
    };
  }, []);

  useEffect(() => {
    if (search === undefined || !result) return;
    if (previousSearch.current === search) return;
    previousSearch.current = search;
    const parsed = parseWorkbenchSearch(search, result);
    setTab(parsed.tab);
    setBlockNo(parsed.blockNo);
    setSelection(parsed.selection);
    if (parsed.tab === "assets") {
      const hasAssetBlock = parsed.blockNo !== undefined && result.assets.some((asset) => asset.block_no === parsed.blockNo);
      setActiveAssetNo(hasAssetBlock ? parsed.blockNo : result.assets[0]?.block_no);
    }
  }, [search, result]);

  const currentBlockNo = useMemo(
    () => (result && blockNo !== undefined && result.blocks.some((block) => block.block_no === blockNo) ? blockNo : undefined),
    [result, blockNo],
  );
  const currentSelection = useMemo(
    () => (result && selection && findSelection(result, selection) ? selection : undefined),
    [result, selection],
  );
  const currentAssetNo = useMemo(
    () => (result && activeAssetNo !== undefined && result.assets.some((asset) => asset.block_no === activeAssetNo) ? activeAssetNo : undefined),
    [result, activeAssetNo],
  );

  useEffect(() => {
    if (!hydrated || !result || !result.blocks.length) return;
    const nextSearch = buildWorkbenchSearch(tab, currentBlockNo, currentSelection);
    if (window.location.search === nextSearch) return;
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${nextSearch}${window.location.hash}`,
    );
  }, [hydrated, result, tab, currentBlockNo, currentSelection]);

  function pickBlock(blockId: number, partNo?: number, options?: SelectOptions) {
    if (!result) return;
    const block = result.blocks.find((item) => item.block_no === blockId);
    if (!block) return;
    const anchors = sortedAnchors(block);
    const anchor = partNo !== undefined ? anchors.find((item) => item.part_no === partNo) : anchors[0];
    setBlockNo(blockId);
    setSelection(anchor ? { blockNo: blockId, partNo: anchor.part_no } : undefined);
    if (options?.showBlocks) setTab("blocks");
    if (options?.reveal) {
      revealNonce.current += 1;
      setReveal({ blockNo: blockId, focus: options.focus === true, nonce: revealNonce.current });
    }
  }

  function handleSelectFromPreview(next: Selection, options?: SelectOptions) {
    pickBlock(next.blockNo, next.partNo, options);
  }

  function handleTabChange(next: WorkbenchTab) {
    if (result && next === "assets") {
      const currentValid = activeAssetNo !== undefined && result.assets.some((asset) => asset.block_no === activeAssetNo);
      if (!currentValid) {
        const blockAsset = result.assets.find((asset) => asset.block_no === currentBlockNo);
        setActiveAssetNo(blockAsset?.block_no ?? result.assets[0]?.block_no);
      }
    }
    setTab(next);
  }

  function handleOpenAsset(assetBlockNo: number) {
    if (!result || !result.assets.some((asset) => asset.block_no === assetBlockNo)) return;
    setTab("assets");
    setActiveAssetNo(assetBlockNo);
    const block = result.blocks.find((item) => item.block_no === assetBlockNo);
    if (block) {
      const first = firstSelectionOfBlock(block);
      setBlockNo(block.block_no);
      setSelection(first);
    } else {
      // 资产关联的内容块缺失时不假设正文位置，只允许预览与下载
      setBlockNo(undefined);
      setSelection(undefined);
    }
  }

  async function startExport(part: ExportPart) {
    if (!result) return;
    exportAbort.current?.abort();
    const controller = new AbortController();
    exportAbort.current = controller;
    setExportState({ part, status: "loading" });
    try {
      const blob = await client.exportResult(result.request_no, result.rev_no, part, controller.signal);
      if (controller.signal.aborted) return;
      const name = exportFileName(result.request_no, result.rev_no, part);
      saveBlob(blob, name);
      setExportState({ part, status: "done", filename: name });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      setExportState({ part, status: "error", message: exportErrorMessage(err) });
    } finally {
      if (exportAbort.current === controller) exportAbort.current = null;
    }
  }

  function cancelExport() {
    exportAbort.current?.abort();
    exportAbort.current = null;
    setExportState((previous) =>
      previous?.status === "loading" ? { part: previous.part, status: "cancelled" } : previous,
    );
  }

  function onSplitterPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const rect = deskRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startSplit: splitPercent, width: rect.width };
    setDragging(true);
    event.preventDefault();
  }

  function onSplitterPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const next = drag.startSplit + ((event.clientX - drag.startX) / Math.max(drag.width, 1)) * 100;
    setSplitPercent(Math.round(clampNumber(next, SPLIT_MIN, SPLIT_MAX) * 10) / 10);
  }

  function onSplitterPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 指针捕获可能已由浏览器释放
    }
  }

  function onSplitterKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta = (event.shiftKey ? 5 : 2) * (event.key === "ArrowLeft" ? -1 : 1);
      setMaximized(null);
      setSplitPercent((value) => Math.round(clampNumber(value + delta, SPLIT_MIN, SPLIT_MAX) * 10) / 10);
    } else if (event.key === "Home") {
      event.preventDefault();
      setMaximized(null);
      setSplitPercent(SPLIT_MIN);
    } else if (event.key === "End") {
      event.preventDefault();
      setMaximized(null);
      setSplitPercent(SPLIT_MAX);
    }
  }

  function resetLayout() {
    setMaximized(null);
    setSplitPercent(SPLIT_DEFAULT);
  }

  const currentRev = Number(revNo);
  const revisionData = useMemo(() => {
    const items = revisions.filter((item) => Number.isInteger(item.rev_no) && item.rev_no >= 1);
    const current =
      items.find((item) => item.rev_no === currentRev) ??
      (Number.isSafeInteger(currentRev) && currentRev >= 1
        ? { rev_no: currentRev, published_at: "", restored_from: null as number | null }
        : undefined);
    const histories = items.filter((item) => item.rev_no !== currentRev).sort((a, b) => b.rev_no - a.rev_no);
    return { current, histories };
  }, [revisions, currentRev]);

  const warning = result ? result.quality.warned > 0 : false;
  const title = access === "full" && filename ? filename : `任务 #${taskId}`;
  const extension = filename?.includes(".") ? filename.split(".").pop()?.toUpperCase().slice(0, 4) : undefined;
  const extTone = extension ? fileExtTone(extension) : "default";
  const exporting = exportState?.status === "loading";
  const exportLabel = exportState
    ? EXPORT_PARTS.find((item) => item.part === exportState.part)?.label ?? exportState.part
    : "";
  const layoutLocked = !result || access !== "full";

  // 工作台高频复核快捷键：J/K 或 Alt+↑/↓ 切换内容块，Esc 退出专注视图
  useEffect(() => {
    if (!result || access !== "full") return;
    const ordered = sortedBlocks(result);
    const onKeyDown = (event: KeyboardEvent) => {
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
      if (event.key === "Escape" && focusMode) {
        event.preventDefault();
        setFocusMode(false);
        return;
      }
      if (event.ctrlKey || event.metaKey) return;
      const isNext = (!event.altKey && event.key === "j") || (event.altKey && event.key === "ArrowDown");
      const isPrev = (!event.altKey && event.key === "k") || (event.altKey && event.key === "ArrowUp");
      if (isNext || isPrev) {
        const nextBlock = adjacentBlockNo(ordered, currentBlockNo, isNext ? 1 : -1);
        if (nextBlock !== undefined) {
          event.preventDefault();
          pickBlock(nextBlock, undefined, { reveal: true });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [result, access, focusMode, currentBlockNo]);

  function jumpNextWarn() {
    if (!result) return;
    const next = nextWarnSelection(result, currentSelection);
    if (!next) return;
    pickBlock(next.selection.blockNo, next.selection.partNo, { reveal: true });
  }

  return (
    <div className={cn("wb", focusMode && access === "full" && result && "wb-focus")}>
      <div className="wb-title">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {onBack && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label="返回任务列表"
                  onClick={onBack}
                >
                  <ArrowLeftIcon aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">返回任务列表</TooltipContent>
            </Tooltip>
          )}
          {access === "full" && filename && (
            <span
              className={cn(
                "wb-file",
                extTone === "pdf" && "wb-file-pdf",
                extTone === "sheet" && "wb-file-sheet",
              )}
              aria-hidden="true"
            >
              {extension || "FILE"}
            </span>
          )}
          <b className="min-w-0 truncate text-[14.5px]" title={access === "full" ? filename : undefined}>
            {title}
          </b>
          <small className="shrink-0 tabular-nums" title={`请求编号 ${requestNo}`}>{requestNo}</small>
          {access === "full" ? (
            result ? (
              <Badge
                variant="secondary"
                className={cn(
                  "h-5 shrink-0 px-2 text-[11px]",
                  warning ? "bg-warning-bg text-warning" : "bg-success-bg text-success",
                )}
                title={warning ? `质量报告存在 ${result.quality.warned} 个预警单元` : "结果已发布，无预警单元"}
              >
                {warning ? "● 有预警" : "● 已发布"}
              </Badge>
            ) : null
          ) : access === "location" ? (
            <Badge variant="secondary" className="h-5 shrink-0 bg-accent px-2 text-[11px] text-primary">
              仅定位
            </Badge>
          ) : (
            <Badge variant="secondary" className="h-5 shrink-0 bg-destructive-bg px-2 text-[11px] text-destructive">
              无权限
            </Badge>
          )}

          {access === "full" &&
            (onOpenRevision && revisionStatus === "ready" && revisionData.histories.length > 0 ? (
              <Select
                value={String(currentRev)}
                onValueChange={(value) => {
                  const next = Number(value);
                  if (Number.isSafeInteger(next) && next >= 1 && next !== currentRev) onOpenRevision(next);
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="切换历史版本"
                  className="h-8 min-w-[106px] shrink-0 gap-1 text-[12.5px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="start" sideOffset={4} className="min-w-[220px]">
                  <SelectGroup>
                    <SelectLabel className="text-[11px]">当前版本</SelectLabel>
                    {revisionData.current && (
                      <SelectItem value={String(revisionData.current.rev_no)} className="text-[13px]">
                        {`v${revisionData.current.rev_no} · 当前`}
                      </SelectItem>
                    )}
                  </SelectGroup>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel className="text-[11px]">历史版本</SelectLabel>
                    {revisionData.histories.map((item) => (
                      <SelectItem key={item.rev_no} value={String(item.rev_no)} className="text-[13px]">
                        {`v${item.rev_no} · 历史${item.published_at ? ` · ${formatDateTime(item.published_at).slice(0, 10)}` : ""}${item.restored_from !== null ? ` · 恢复自 v${item.restored_from}` : ""}`}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : onOpenRevision && revisionStatus === "loading" ? (
              <span
                className="inline-flex shrink-0 items-center gap-1"
                role="status"
                aria-label="正在加载历史版本"
                title="正在加载历史版本…"
              >
                <Badge variant="outline" className="h-6 shrink-0 px-2 text-[12px] tabular-nums">
                  v{revNo}
                </Badge>
                <LoaderCircleIcon className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
              </span>
            ) : onOpenRevision && revisionStatus === "error" ? (
              <span className="inline-flex min-w-0 shrink-0 items-center gap-1" role="status">
                <Badge variant="outline" className="h-6 shrink-0 px-2 text-[12px] tabular-nums">
                  v{revNo}
                </Badge>
                <span className="hidden max-w-[128px] truncate text-[11.5px] text-warning sm:inline" title={revisionError}>
                  历史版本加载失败
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-6 shrink-0"
                  aria-label="重试加载历史版本"
                  title={`${revisionError} 点击重试`}
                  onClick={() => setRevisionAttempt((tick) => tick + 1)}
                >
                  <RefreshCwIcon aria-hidden="true" />
                </Button>
              </span>
            ) : (
              <Badge
                variant="outline"
                className="h-6 shrink-0 px-2 text-[12px] tabular-nums"
                title={revisionStatus === "ready" ? "当前版本（仅有一个版本）" : "当前版本"}
              >
                v{revNo}
              </Badge>
            ))}
        </div>

        {access === "full" && (
          <div className="flex min-w-0 shrink-0 items-center gap-1.5">
            {exportState && (
              <div
                role={exportState.status === "error" ? "alert" : "status"}
                className={cn(
                  "flex min-w-0 max-w-[320px] items-center gap-1.5 text-[12.5px]",
                  exportState.status === "error" ? "text-destructive" : "text-muted-foreground",
                )}
                title={exportState.status === "error" ? exportState.message : undefined}
              >
                {exportState.status === "loading" && (
                  <>
                    <LoaderCircleIcon className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                    <span className="truncate">正在导出{exportLabel}…</span>
                    <Button type="button" variant="ghost" size="xs" className="h-6 shrink-0 px-1.5" onClick={cancelExport}>
                      取消
                    </Button>
                  </>
                )}
                {exportState.status === "done" && (
                  <span className="truncate" title={exportState.filename}>
                    已生成下载文件：{exportState.filename}
                  </span>
                )}
                {exportState.status === "error" && (
                  <>
                    <AlertTriangleIcon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 text-right leading-snug">导出失败：{exportState.message}</span>
                    <Button
                      type="button"
                      variant="link"
                      size="xs"
                      className="h-6 shrink-0 px-1"
                      onClick={() => void startExport(exportState.part)}
                    >
                      重试
                    </Button>
                  </>
                )}
                {exportState.status === "cancelled" && <span className="truncate">已取消导出{exportLabel}。</span>}
              </div>
            )}

            {!layoutLocked && (
              <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="工作台布局">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="size-8 text-muted-foreground hover:text-foreground"
                      aria-label="快捷键说明"
                    >
                      <KeyboardIcon aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-[240px] text-left leading-relaxed">
                    <div>J / K：切换下一块 / 上一块</div>
                    <div>[ / ]：切换已知锚点页</div>
                    <div>Ctrl + 滚轮：缩放原文</div>
                    <div>Esc：退出专注视图</div>
                  </TooltipContent>
                </Tooltip>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={cn("size-8", maximized === "left" && "bg-accent text-primary hover:bg-accent hover:text-primary")}
                  aria-label="最大化原文栏"
                  aria-pressed={maximized === "left"}
                  title={maximized === "left" ? "恢复双栏显示" : "最大化原文栏"}
                  onClick={() => setMaximized((value) => (value === "left" ? null : "left"))}
                >
                  <PanelLeftIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-8"
                  aria-label="复位 53:47 分栏"
                  title="复位 53:47 分栏"
                  disabled={maximized === null && Math.abs(splitPercent - SPLIT_DEFAULT) < 0.05}
                  onClick={resetLayout}
                >
                  <Columns2Icon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={cn("size-8", maximized === "right" && "bg-accent text-primary hover:bg-accent hover:text-primary")}
                  aria-label="最大化结果栏"
                  aria-pressed={maximized === "right"}
                  title={maximized === "right" ? "恢复双栏显示" : "最大化结果栏"}
                  onClick={() => setMaximized((value) => (value === "right" ? null : "right"))}
                >
                  <PanelRightIcon />
                </Button>
                <Button
                  type="button"
                  variant={focusMode ? "secondary" : "outline"}
                  size="sm"
                  className={cn("h-8 gap-1.5 px-2 text-[12px]", focusMode && "bg-accent text-primary hover:bg-accent")}
                  aria-pressed={focusMode}
                  title={focusMode ? "退出专注视图 (Esc)" : "专注视图：隐藏侧栏并使用全宽工作区"}
                  onClick={() => setFocusMode((value) => !value)}
                >
                  {focusMode ? <Minimize2Icon aria-hidden="true" /> : <FocusIcon aria-hidden="true" />}
                  {focusMode ? "退出专注" : "专注"}
                </Button>
              </div>
            )}

            {onOpenTrace && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 gap-1.5 px-2.5 text-[12px]"
                title={`查看请求 ${requestNo} 的运行追溯与步骤快照`}
                onClick={onOpenTrace}
              >
                <HistoryIcon aria-hidden="true" />
                追溯
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5 px-2.5 text-[12.5px]"
                  loading={exporting}
                  disabled={!result || exporting}
                >
                  <DownloadIcon aria-hidden="true" />
                  导出
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-[336px] p-1.5">
                <DropdownMenuLabel className="px-2 py-1.5">
                  <span className="block text-[12px] font-semibold text-foreground">导出当前版本</span>
                  <span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">
                    请求 {requestNo} · 版本 v{revNo} · 共 {EXPORT_PARTS.length} 项，文件以 Blob 下载
                  </span>
                </DropdownMenuLabel>
                {EXPORT_GROUPS.map((group, groupIndex) => (
                  <Fragment key={group.key}>
                    {groupIndex > 0 && <DropdownMenuSeparator />}
                    <DropdownMenuLabel className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">
                      {group.label}
                    </DropdownMenuLabel>
                    <DropdownMenuGroup>
                      {group.items.map((item) => (
                        <DropdownMenuItem
                          key={item.part}
                          className="flex cursor-pointer items-start gap-2 px-2 py-1.5"
                          onSelect={() => void startExport(item.part)}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[13px] font-medium leading-tight">
                              {item.label}
                              <span className="rounded bg-table-header px-1 py-0.5 font-mono text-[10px] font-normal text-muted-foreground">
                                {item.extension}
                              </span>
                            </div>
                            <div className="mt-1 whitespace-normal text-[11.5px] font-normal leading-snug text-muted-foreground">
                              {item.description}
                            </div>
                          </div>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                  </Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {access === "denied" ? (
        <div className="grid min-h-0 place-items-center overflow-auto bg-background p-8">
          <div
            role="alert"
            className="flex max-w-md flex-col items-center gap-3 rounded-[10px] border border-border bg-card px-6 py-6 text-center"
          >
            <span className="grid size-11 place-items-center rounded-full bg-destructive-bg text-destructive">
              <LockKeyholeIcon className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[15px] font-semibold text-foreground">无法查看该解析结果</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                {notice ?? "当前账户没有查看该版本正文、原文预览、资产或导出的权限。"}
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
                请求 {requestNo} · 版本 v{revNo}。请确认请求编号与版本，或联系文件所有者授权。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onRetryAccess && (
                <Button type="button" variant="outline" size="sm" onClick={onRetryAccess}>
                  <RefreshCwIcon aria-hidden="true" />
                  重新检查权限
                </Button>
              )}
              {onBack && (
                <Button type="button" variant="outline" size="sm" onClick={onBack}>
                  返回任务列表
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : access === "location" ? (
        <LocationView
          data={locationData}
          loading={locationLoading}
          error={locationError}
          requestNo={requestNo}
          revNo={revNo}
          onRetry={() => retryLocation((tick) => tick + 1)}
          onBack={onBack}
        />
      ) : error ? (
        <div className="grid min-h-0 place-items-center overflow-auto bg-background p-8">
          <div
            role="alert"
            className="flex max-w-md flex-col items-center gap-3 rounded-[10px] border border-border bg-card px-6 py-6 text-center"
          >
            <span className="grid size-11 place-items-center rounded-full bg-warning-bg text-warning">
              <AlertTriangleIcon className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[15px] font-semibold text-foreground">无法加载解析结果</p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                请求 {requestNo} · 版本 v{revNo}：{error}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => retry(attempt + 1)}>
                <RefreshCwIcon aria-hidden="true" />
                重新加载
              </Button>
              {onBack && (
                <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                  返回任务列表
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : !result ? (
        <div className="wb-desk" style={{ gridTemplateColumns: "53% 47%" }} role="status" aria-label="正在加载解析结果">
          <div className="grid min-h-0 grid-rows-[54px_34px_minmax(0,1fr)]">
            <div className="border-b border-border" />
            <div className="border-b border-border" />
            <div className="wb-canvas">
              <Skeleton className="mx-auto h-full min-h-[380px] w-full max-w-[620px] rounded-[4px]" />
            </div>
          </div>
          <div className="flex min-h-0 flex-col border-l border-border">
            <div className="flex h-[54px] items-center gap-4 border-b border-border px-[18px]">
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-4 w-16" />
              <Skeleton className="h-4 w-16" />
            </div>
            <div className="flex flex-col gap-3 px-[18px] py-3">
              <Skeleton className="h-8 w-full" />
              {[1, 2, 3, 4].map((item) => (
                <Skeleton key={item} className="h-[76px] w-full rounded-[8px]" />
              ))}
            </div>
          </div>
        </div>
      ) : !result.blocks.length ? (
        <div className="grid min-h-0 place-items-center overflow-auto bg-background p-8">
          <div role="status" className="flex max-w-sm flex-col items-center gap-3 text-center text-sm text-muted-foreground">
            <p>请求 {requestNo} · 版本 v{revNo} 没有内容块。</p>
            {onBack && (
              <Button type="button" variant="outline" size="sm" onClick={onBack}>
                返回任务列表
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={deskRef}
          className={cn("wb-desk", dragging && "is-resizing")}
          style={{
            gridTemplateColumns: maximized ? "minmax(0,1fr)" : `${splitPercent}fr 9px ${100 - splitPercent}fr`,
          }}
        >
          <Preview
            className={maximized === "right" ? "hidden" : undefined}
            client={client}
            result={result}
            blockNo={currentBlockNo}
            selection={currentSelection}
            onSelect={handleSelectFromPreview}
          />
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整原文与结果栏宽度"
            aria-valuemin={SPLIT_MIN}
            aria-valuemax={SPLIT_MAX}
            aria-valuenow={Math.round(splitPercent)}
            aria-valuetext={`原文 ${Math.round(splitPercent)}%，结果 ${100 - Math.round(splitPercent)}%`}
            tabIndex={0}
            title="拖动调整栏宽，双击复位为 53:47"
            className={cn("wb-splitter", maximized && "hidden")}
            onPointerDown={onSplitterPointerDown}
            onPointerMove={onSplitterPointerMove}
            onPointerUp={onSplitterPointerUp}
            onPointerCancel={onSplitterPointerUp}
            onDoubleClick={() => setSplitPercent(SPLIT_DEFAULT)}
            onKeyDown={onSplitterKeyDown}
          />
          <Results
            className={maximized === "left" ? "hidden" : undefined}
            client={client}
            result={result}
            tab={tab}
            onTabChange={handleTabChange}
            blockNo={currentBlockNo}
            selection={currentSelection}
            activeAssetNo={currentAssetNo}
            onPick={pickBlock}
            onOpenAsset={handleOpenAsset}
            onJumpNextWarn={jumpNextWarn}
            reveal={reveal}
          />
        </div>
      )}
    </div>
  );
}
