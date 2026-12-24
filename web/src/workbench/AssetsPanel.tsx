import { useEffect, useRef, useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ImageIcon,
  InfoIcon,
  LoaderCircleIcon,
  MapPinIcon,
  Maximize2Icon,
  MinusIcon,
  PlusIcon,
  RefreshCwIcon,
  SigmaIcon,
  Table2Icon,
} from "lucide-react";
import { Dialog } from "@/components/Dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { copyText, saveBlob } from "@/utils/format";
import {
  ASSET_TYPE_LABELS,
  assetDownloadName,
  assetDisplayName,
  assetErrorMessage,
  assetPreviewPlan,
  assetSelection,
  decodeUtf8,
  delimiterForAsset,
  isAbortError,
  parseDelimitedText,
  sortedAnchors,
  sourceLabel,
} from "./model";
import type { Asset, Client, IR, SelectOptions, Selection } from "./types";

type AssetState =
  | { key: string; status: "ready"; kind: "image"; url: string }
  | { key: string; status: "ready"; kind: "text"; text: string }
  | { key: string; status: "ready"; kind: "unsupported"; message: string }
  | { key: string; status: "error"; message: string }
  | { key: string; status: "cancelled" };

type DownloadState =
  | { key: string; status: "loading" }
  | { key: string; status: "done"; filename: string }
  | { key: string; status: "error"; message: string }
  | { key: string; status: "cancelled" };

const TABLE_ROW_LIMIT = 200;

interface Props {
  client: Client;
  result: IR;
  active: boolean;
  activeAssetNo?: number;
  onOpenAsset: (blockNo: number) => void;
  onPick: (blockNo: number, partNo?: number, options?: SelectOptions) => void;
}

function AssetTypeIcon({ asset, className }: { asset: Pick<Asset, "asset_type">; className?: string }) {
  const props = { className: cn("size-3.5", className), "aria-hidden": true as const };
  if (asset.asset_type === "IMAGE") return <ImageIcon {...props} />;
  if (asset.asset_type === "FORMULA") return <SigmaIcon {...props} />;
  return <Table2Icon {...props} />;
}

export function AssetsPanel({ client, result, active, activeAssetNo, onOpenAsset, onPick }: Props) {
  const { assets } = result;
  const activeAsset = assets.find((asset) => asset.block_no === activeAssetNo);
  const assetKey = activeAsset ? `${result.request_no}#${result.rev_no}:asset:${activeAsset.block_no}` : undefined;
  const block = activeAsset ? result.blocks.find((item) => item.block_no === activeAsset.block_no) : undefined;
  const target: Selection | undefined = activeAsset ? assetSelection(result, activeAsset) : undefined;

  const [loadTick, setLoadTick] = useState(0);
  const [cancelledKey, setCancelledKey] = useState<string>();
  const [state, setState] = useState<AssetState>();
  const [previewMode, setPreviewMode] = useState<"table" | "raw">("table");
  const [download, setDownload] = useState<DownloadState>();
  const downloadAbort = useRef<AbortController | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>();
  const copyTimer = useRef<number | null>(null);
  const [imageZoom, setImageZoom] = useState<number | null>(null);
  const [bigOpen, setBigOpen] = useState(false);
  const [bigZoom, setBigZoom] = useState<number | null>(null);
  const bigTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!active || !activeAsset || !assetKey) return;
    if (cancelledKey === assetKey) {
      setState({ key: assetKey, status: "cancelled" });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    setState(undefined);
    client
      .downloadAsset(result.request_no, result.rev_no, activeAsset.block_no, signal)
      .then(async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (signal.aborted) return;
        if (!bytes.length) {
          setState({ key: assetKey, status: "error", message: "资产内容为空。" });
          return;
        }
        const plan = assetPreviewPlan(activeAsset, blob.type);
        if (plan.mode === "unsupported") {
          setState({
            key: assetKey,
            status: "ready",
            kind: "unsupported",
            message: `该资产类型（${activeAsset.mime_type || "未知"}）不支持在页面内预览，请下载原文件查看。`,
          });
          return;
        }
        if (plan.mode === "image") {
          url = URL.createObjectURL(new Blob([bytes], { type: plan.mime }));
          if (signal.aborted) {
            URL.revokeObjectURL(url);
            url = undefined;
            return;
          }
          setState({ key: assetKey, status: "ready", kind: "image", url });
          return;
        }
        const text = decodeUtf8(bytes);
        if (text === undefined) {
          setState({
            key: assetKey,
            status: "error",
            message: "资产文本不是有效的 UTF-8 编码，无法预览，请下载查看。",
          });
          return;
        }
        setState({ key: assetKey, status: "ready", kind: "text", text });
      })
      .catch((error) => {
        if (signal.aborted || isAbortError(error)) return;
        setState({ key: assetKey, status: "error", message: assetErrorMessage(error) });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setState((previous) => (previous && previous.key === assetKey ? undefined : previous));
    };
  }, [client, active, activeAsset, assetKey, loadTick, cancelledKey, result.request_no, result.rev_no]);

  useEffect(() => {
    return () => {
      downloadAbort.current?.abort();
      downloadAbort.current = null;
    };
  }, [assetKey]);

  useEffect(() => {
    setPreviewMode("table");
    setImageZoom(null);
    setBigOpen(false);
    setBigZoom(null);
  }, [assetKey]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  function startDownload() {
    if (!activeAsset || !assetKey) return;
    downloadAbort.current?.abort();
    const controller = new AbortController();
    downloadAbort.current = controller;
    setDownload({ key: assetKey, status: "loading" });
    client
      .downloadAsset(result.request_no, result.rev_no, activeAsset.block_no, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        const filename = assetDownloadName(activeAsset, activeAsset.block_no);
        saveBlob(blob, filename);
        setDownload({ key: assetKey, status: "done", filename });
      })
      .catch((error) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setDownload({ key: assetKey, status: "error", message: assetErrorMessage(error) });
      })
      .finally(() => {
        if (downloadAbort.current === controller) downloadAbort.current = null;
      });
  }

  function cancelDownload() {
    downloadAbort.current?.abort();
    downloadAbort.current = null;
    if (assetKey) setDownload({ key: assetKey, status: "cancelled" });
  }

  async function handleCopyText(text: string) {
    if (!assetKey) return;
    const ok = await copyText(text);
    if (!ok) return;
    setCopiedKey(assetKey);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedKey(undefined), 1600);
  }

  const current = activeAsset && state && state.key === assetKey ? state : undefined;
  const currentDownload = download && download.key === assetKey ? download : undefined;
  const isDownloading = currentDownload?.status === "loading";
  const delimiter = activeAsset ? delimiterForAsset(activeAsset) : undefined;
  const tableRows =
    current?.status === "ready" && current.kind === "text" && delimiter
      ? parseDelimitedText(current.text, delimiter)
      : undefined;
  const hasTable = Boolean(tableRows && tableRows.length > 0);
  const sourceNote = !activeAsset
    ? undefined
    : !block
      ? `关联内容块 #${activeAsset.block_no} 不存在，无法回链正文与来源；仍可预览与下载。`
      : !target
        ? `内容块 #${activeAsset.block_no} 缺少来源锚点，仅可预览与下载，无法定位原文。`
        : undefined;

  if (!assets.length) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center overflow-auto p-6">
        <div className="max-w-[340px] text-center">
          <span className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-table-header text-muted-foreground">
            <Table2Icon className="size-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold text-foreground">此版本没有独立资产</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
            表格、图片与公式资产会在解析发布后出现在这里；当前仍可查看内容块与原文预览。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="wb-assets flex h-full min-h-0 min-w-0">
      <aside aria-label="资产列表" className="wb-assets-rail flex w-[166px] shrink-0 flex-col border-r border-border bg-table-header/40">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-[12px] font-semibold text-muted-foreground">资产列表 · {assets.length}</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto p-1.5">
          {assets.map((asset) => {
            const selected = asset.block_no === activeAsset?.block_no;
            return (
              <Button
                key={asset.block_no}
                type="button"
                variant="ghost"
                className={cn(
                  "h-auto w-full shrink-0 flex-col items-stretch justify-start gap-0.5 whitespace-normal rounded-[6px] border border-transparent px-2 py-2 text-left font-normal hover:bg-accent/60",
                  selected && "border-primary/35 bg-accent hover:bg-accent",
                )}
                data-selected={selected ? "true" : undefined}
                aria-pressed={selected}
                title={`${assetDisplayName(asset)}\n${asset.path}`}
                onClick={() => onOpenAsset(asset.block_no)}
              >
                <span className="flex w-full items-center gap-1.5 text-[11px] text-muted-foreground">
                  <AssetTypeIcon asset={asset} className="size-3.5 shrink-0" />
                  <span>{ASSET_TYPE_LABELS[asset.asset_type]}</span>
                  <span className="ml-auto font-mono">#{asset.block_no}</span>
                </span>
                <span className="line-clamp-2 w-full break-words text-[12.5px] font-medium leading-snug text-foreground">
                  {assetDisplayName(asset)}
                </span>
                <span className="w-full truncate font-mono text-[10.5px] text-muted-foreground">
                  {asset.mime_type || asset.path}
                </span>
              </Button>
            );
          })}
        </div>
      </aside>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {!activeAsset ? (
          <div className="flex h-full min-h-[240px] items-center justify-center p-6 text-center text-sm text-muted-foreground">
            从左侧选择一个资产，查看预览、来源与下载操作。
          </div>
        ) : (
          <div className="flex flex-col gap-3 px-3.5 py-3">
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="break-words text-[15px] font-semibold leading-snug text-foreground">
                  {assetDisplayName(activeAsset)}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                  <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[11px] font-normal">
                    <AssetTypeIcon asset={activeAsset} className="size-3" />
                    {ASSET_TYPE_LABELS[activeAsset.asset_type]}
                  </Badge>
                  <span className="tabular-nums">内容块 #{activeAsset.block_no}</span>
                  <span>{activeAsset.mime_type || "未知类型"}</span>
                  <span className="tabular-nums" title="原始置信度来自 IR asset.confidence">
                    置信度 {Math.round(activeAsset.confidence * 100)}%
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 px-2.5 text-[12px]"
                  disabled={!target}
                  title={
                    target
                      ? "切换到内容块并定位对应来源片段"
                      : sourceNote
                  }
                  onClick={() =>
                    target &&
                    onPick(target.blockNo, target.partNo, { showBlocks: true, reveal: true, focus: true })
                  }
                >
                  <MapPinIcon aria-hidden="true" />
                  回链正文与来源
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 px-2.5 text-[12px]"
                  loading={isDownloading}
                  onClick={startDownload}
                >
                  <DownloadIcon aria-hidden="true" />
                  {isDownloading ? "下载中…" : currentDownload?.status === "error" ? "重试下载" : "下载资产"}
                </Button>
                {isDownloading && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-[12px]"
                    onClick={cancelDownload}
                  >
                    取消
                  </Button>
                )}
              </div>
            </div>

            {sourceNote && (
              <p className="flex items-start gap-1.5 rounded-[6px] border border-warning/30 bg-warning-bg px-2.5 py-2 text-[12px] leading-relaxed text-warning">
                <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{sourceNote}</span>
              </p>
            )}

            {currentDownload && (
              <div
                role={currentDownload.status === "error" ? "alert" : "status"}
                className={cn(
                  "text-[12.5px]",
                  currentDownload.status === "error" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {currentDownload.status === "loading" && "正在获取资产文件…"}
                {currentDownload.status === "done" && `已生成下载文件：${currentDownload.filename}`}
                {currentDownload.status === "error" && `资产下载失败：${currentDownload.message}`}
                {currentDownload.status === "cancelled" && "已取消资产下载。"}
              </div>
            )}

            <div>
              {!current ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center gap-2 rounded-[8px] border border-border bg-table-header px-3 py-5 text-sm text-muted-foreground"
                >
                  <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
                  正在加载 {assetDisplayName(activeAsset)}…
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ml-auto h-7 px-2 text-[12px]"
                    onClick={() => assetKey && setCancelledKey(assetKey)}
                  >
                    取消
                  </Button>
                </div>
              ) : current.status === "cancelled" ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center gap-2 rounded-[8px] border border-border bg-table-header px-3 py-4 text-sm text-muted-foreground"
                >
                  已取消 {assetDisplayName(activeAsset)} 的预览加载。
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[12px]"
                    onClick={() => {
                      setCancelledKey(undefined);
                      setLoadTick((tick) => tick + 1);
                    }}
                  >
                    重新加载
                  </Button>
                </div>
              ) : current.status === "error" ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-2 rounded-[8px] border border-border bg-card px-3 py-3 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <b className="block text-[13.5px]">{assetDisplayName(activeAsset)} 加载失败</b>
                    <span className="mt-0.5 block text-[12.5px] text-muted-foreground">{current.message}</span>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[12px]"
                    onClick={() => setLoadTick((tick) => tick + 1)}
                  >
                    <RefreshCwIcon aria-hidden="true" />
                    重试
                  </Button>
                </div>
              ) : current.kind === "image" ? (
                <>
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-muted-foreground">
                        {imageZoom === null ? "图片预览 · 完整适应显示" : `图片预览 · ${imageZoom}%（手动缩放）`}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="size-7"
                          aria-label="缩小图片"
                          disabled={imageZoom !== null && imageZoom <= 25}
                          onClick={() => setImageZoom((value) => Math.max(25, (value ?? 100) - 25))}
                        >
                          <MinusIcon />
                        </Button>
                        <Button
                          type="button"
                          variant={imageZoom === null ? "secondary" : "ghost"}
                          size="xs"
                          className={cn(
                            "h-7 min-w-[46px] px-1.5 tabular-nums",
                            imageZoom === null && "bg-accent text-primary hover:bg-accent",
                          )}
                          aria-label={imageZoom === null ? "当前为完整适应显示" : `重置为完整适应显示，当前 ${imageZoom}%`}
                          title="点击恢复完整图片适应显示"
                          onClick={() => setImageZoom(null)}
                        >
                          {imageZoom === null ? "适应" : `${imageZoom}%`}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="size-7"
                          aria-label="放大图片"
                          disabled={imageZoom !== null && imageZoom >= 300}
                          onClick={() => setImageZoom((value) => Math.min(300, (value ?? 100) + 25))}
                        >
                          <PlusIcon />
                        </Button>
                        <Button
                          ref={bigTriggerRef}
                          type="button"
                          variant="outline"
                          size="xs"
                          className="h-7 gap-1 bg-card px-2 text-[11.5px]"
                          onClick={() => {
                            setBigZoom(null);
                            setBigOpen(true);
                          }}
                        >
                          <Maximize2Icon aria-hidden="true" />
                          查看大图
                        </Button>
                      </div>
                    </div>
                    <div
                      className={cn(
                        "rounded-[8px] border border-border bg-white p-3",
                        imageZoom === null
                          ? "flex h-[min(460px,calc(100dvh-310px))] min-h-[260px] items-center justify-center overflow-hidden"
                          : "max-h-[min(460px,calc(100dvh-310px))] overflow-auto",
                      )}
                    >
                      <img
                        src={current.url}
                        alt={assetDisplayName(activeAsset)}
                        draggable={false}
                        className={cn(
                          "block rounded-[4px]",
                          imageZoom === null
                            ? "max-h-full max-w-full h-auto w-auto object-contain"
                            : "mx-auto h-auto max-w-none",
                        )}
                        style={imageZoom === null ? undefined : { width: `${imageZoom}%` }}
                        onError={() => {
                          if (current.kind === "image") URL.revokeObjectURL(current.url);
                          if (assetKey) {
                            setState({
                              key: assetKey,
                              status: "error",
                              message: "资产图片无法显示，可下载原文件查看。",
                            });
                          }
                        }}
                      />
                    </div>
                  </div>
                  <Dialog
                    open={bigOpen}
                    title={assetDisplayName(activeAsset)}
                    onClose={() => setBigOpen(false)}
                    wide
                    returnFocusRef={bigTriggerRef}
                    footer={
                      <div className="flex w-full flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            aria-label="缩小大图"
                            disabled={bigZoom !== null && bigZoom <= 25}
                            onClick={() => setBigZoom((value) => Math.max(25, (value ?? 100) - 25))}
                          >
                            <MinusIcon />
                          </Button>
                          <span className="min-w-[52px] text-center text-[12.5px] tabular-nums">
                            {bigZoom === null ? "适应" : `${bigZoom}%`}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            aria-label="放大大图"
                            disabled={bigZoom !== null && bigZoom >= 300}
                            onClick={() => setBigZoom((value) => Math.min(300, (value ?? 100) + 25))}
                          >
                            <PlusIcon />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-[12px]"
                            onClick={() => setBigZoom(null)}
                          >
                            完整适应
                          </Button>
                        </div>
                        <Button type="button" variant="outline" size="sm" onClick={() => setBigOpen(false)}>
                          关闭
                        </Button>
                      </div>
                    }
                  >
                    <div
                      className={cn(
                        "rounded-[8px] border border-border bg-white p-3",
                        bigZoom === null
                          ? "flex h-[68vh] items-center justify-center overflow-hidden"
                          : "max-h-[68vh] overflow-auto",
                      )}
                    >
                      <img
                        src={current.url}
                        alt={assetDisplayName(activeAsset)}
                        draggable={false}
                        className={cn(
                          "block",
                          bigZoom === null
                            ? "max-h-full max-w-full h-auto w-auto object-contain"
                            : "mx-auto h-auto max-w-none",
                        )}
                        style={bigZoom === null ? undefined : { width: `${bigZoom}%` }}
                      />
                    </div>
                  </Dialog>
                </>
              ) : current.kind === "unsupported" ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center gap-2 rounded-[8px] border border-warning/30 bg-warning-bg px-3 py-3 text-[13px] text-warning"
                >
                  <InfoIcon className="size-4 shrink-0" aria-hidden="true" />
                  {current.message}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-muted-foreground">
                      {hasTable
                        ? previewMode === "table"
                          ? "CSV 结构化预览"
                          : "CSV 原始文本"
                        : "文本预览"}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hasTable && (
                        <div className="flex items-center gap-1" role="group" aria-label="切换 CSV 预览方式">
                          <Button
                            type="button"
                            variant={previewMode === "table" ? "default" : "outline"}
                            size="xs"
                            className={cn(
                              "h-7 px-2 text-[11.5px]",
                              previewMode === "table" &&
                                "bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] hover:text-primary-foreground",
                            )}
                            aria-pressed={previewMode === "table"}
                            onClick={() => setPreviewMode("table")}
                          >
                            表格
                          </Button>
                          <Button
                            type="button"
                            variant={previewMode === "raw" ? "default" : "outline"}
                            size="xs"
                            className={cn(
                              "h-7 px-2 text-[11.5px]",
                              previewMode === "raw" &&
                                "bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] hover:text-primary-foreground",
                            )}
                            aria-pressed={previewMode === "raw"}
                            onClick={() => setPreviewMode("raw")}
                          >
                            原始文本
                          </Button>
                        </div>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="h-7 gap-1 px-2 text-[11.5px]"
                        onClick={() => void handleCopyText(current.text)}
                      >
                        {copiedKey === assetKey ? (
                          <CheckIcon className="size-3.5 text-success" aria-hidden="true" />
                        ) : (
                          <CopyIcon className="size-3.5" aria-hidden="true" />
                        )}
                        {copiedKey === assetKey ? "已复制" : "复制文本"}
                      </Button>
                    </div>
                  </div>
                  {hasTable && previewMode === "table" ? (
                    <StructuredTable rows={tableRows!} />
                  ) : (
                    <pre className="m-0 max-h-[380px] overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-border bg-table-header p-3 font-mono text-[12.5px] leading-[1.7] text-foreground">
                      {current.text}
                    </pre>
                  )}
                </div>
              )}
            </div>

            <dl className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-2 gap-y-1.5 border-t border-border pt-2.5 text-[11.5px] leading-relaxed">
              <dt className="text-muted-foreground">来源</dt>
              <dd className="min-w-0 break-words text-foreground">
                {target && block ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>内容块 #{block.block_no}</span>
                    {sortedAnchors(block).map((item) => (
                      <Button
                        key={item.part_no}
                        type="button"
                        variant="outline"
                        size="xs"
                        className="h-6 bg-card px-2 text-[11px]"
                        title={`在左侧原文定位片段 ${item.part_no} · ${sourceLabel(item)}`}
                        onClick={() => onPick(block.block_no, item.part_no)}
                      >
                        片段 {item.part_no} · {sourceLabel(item)}
                      </Button>
                    ))}
                  </div>
                ) : (
                  sourceNote ?? "未关联来源"
                )}
              </dd>
              <dt className="text-muted-foreground">文件</dt>
              <dd className="min-w-0 break-all font-mono text-foreground">{activeAsset.path}</dd>
              <dt className="text-muted-foreground">下载名</dt>
              <dd className="min-w-0 break-all font-mono text-muted-foreground">
                {assetDownloadName(activeAsset, activeAsset.block_no)}
              </dd>
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}

function StructuredTable({ rows }: { rows: string[][] }) {
  const columnCount = Math.max(rows.reduce((max, row) => Math.max(max, row.length), 0), 1);
  const header = rows[0] ?? [];
  const bodyAll = rows.slice(1);
  const body = bodyAll.slice(0, TABLE_ROW_LIMIT);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="wb-asset-table max-h-[360px] overflow-auto rounded-[8px] border border-border bg-card">
        <Table className="w-max min-w-full text-[12.5px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {Array.from({ length: columnCount }, (_, column) => (
                <TableHead
                  key={column}
                  className="sticky top-0 z-[1] h-auto whitespace-nowrap border-b border-border bg-table-header px-3 py-2 text-[12px] font-medium text-muted-foreground"
                >
                  {header[column] ?? `列 ${column + 1}`}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {body.map((row, rowIndex) => (
              <TableRow key={rowIndex} className="border-b-border/70 hover:bg-accent/30">
                {Array.from({ length: columnCount }, (_, column) => (
                  <TableCell
                    key={column}
                    className="whitespace-nowrap px-3 py-1.5 align-top text-[12px] text-foreground"
                  >
                    {row[column] ?? ""}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
        首行作为表头 · 共 {rows.length} 行（含表头）× {columnCount} 列
        {bodyAll.length > TABLE_ROW_LIMIT
          ? `；仅预览前 ${TABLE_ROW_LIMIT} 行数据，完整内容请下载原文件`
          : ""}
        。可切换“原始文本”核对原文格式。
      </p>
    </div>
  );
}
