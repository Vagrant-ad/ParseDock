import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  CodeIcon,
  CopyIcon,
  ExternalLinkIcon,
  FileTextIcon,
  HeadingIcon,
  ImageIcon,
  InfoIcon,
  ListIcon,
  MapPinIcon,
  SearchIcon,
  SigmaIcon,
  Table2Icon,
  TypeIcon,
  XIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { copyText } from "@/utils/format";
import { AssetsPanel } from "./AssetsPanel";
import {
  ASSET_TYPE_LABELS,
  assetDisplayName,
  BLOCK_TYPE_LABELS,
  BLOCK_TYPE_OPTIONS,
  filterBlocks,
  filterIssues,
  issueProblem,
  issueSelection,
  ISSUE_FILTER_OPTIONS,
  issuesByBlock,
  outlineInfo,
  SEVERITY_FILTER_OPTIONS,
  sortedAnchors,
  sortedBlocks,
  sourceLabel,
  type BlockTypeFilter,
  type IssueFilter,
  type SeverityFilter,
} from "./model";
import type { Block, Client, IR, QualityIssue, SelectOptions, Selection, WorkbenchTab } from "./types";

export interface RevealTarget {
  blockNo: number;
  nonce: number;
  focus: boolean;
}

interface ResultsProps {
  client: Client;
  result: IR;
  tab: WorkbenchTab;
  onTabChange: (tab: WorkbenchTab) => void;
  blockNo?: number;
  selection?: Selection;
  activeAssetNo?: number;
  onPick: (blockNo: number, partNo?: number, options?: SelectOptions) => void;
  onOpenAsset: (blockNo: number) => void;
  onJumpNextWarn?: () => void;
  reveal: RevealTarget | null;
  className?: string;
}

const SCROLL_PANEL =
  "min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring";

export function Results({
  client,
  result,
  tab,
  onTabChange,
  blockNo,
  selection,
  activeAssetNo,
  onPick,
  onOpenAsset,
  onJumpNextWarn,
  reveal,
  className,
}: ResultsProps) {
  const id = useId();
  const { assets, quality } = result;
  const warnCount = quality.issues.filter((issue) => issue.severity === "WARN").length;
  return (
    <section
      aria-label="解析结果"
      className={cn("flex min-h-0 min-w-0 flex-col border-l border-border bg-surface", className)}
    >
      <Tabs
        value={tab}
        onValueChange={(value) => onTabChange(value as WorkbenchTab)}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <TabsList
          variant="line"
          aria-label="结果视图"
          className="h-[44px] w-full shrink-0 justify-start gap-4 rounded-none border-b border-border bg-transparent px-4 pt-0"
        >
          <TabsTrigger value="blocks" className="h-full flex-none px-1 py-2 text-[13.5px]">
            内容块 {result.blocks.length}
          </TabsTrigger>
          <TabsTrigger value="assets" className="h-full flex-none px-1 py-2 text-[13.5px]">
            资产 {assets.length}
          </TabsTrigger>
          <TabsTrigger value="quality" className="h-full flex-none gap-1.5 px-1 py-2 text-[13.5px]">
            质量 {quality.issues.length}
            {warnCount > 0 && <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="blocks" forceMount className={cn(SCROLL_PANEL, tab !== "blocks" && "hidden")}>
          <BlocksPanel
            idPrefix={id}
            result={result}
            blockNo={blockNo}
            selection={selection}
            onPick={onPick}
            onOpenAsset={onOpenAsset}
            onJumpNextWarn={onJumpNextWarn}
            warnCount={warnCount}
            reveal={reveal}
            visible={tab === "blocks"}
          />
        </TabsContent>

        <TabsContent
          value="assets"
          forceMount
          className={cn(
            "min-h-0 flex-1 overflow-hidden outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
            tab !== "assets" && "hidden",
          )}
        >
          <AssetsPanel
            client={client}
            result={result}
            active={tab === "assets"}
            activeAssetNo={activeAssetNo}
            onOpenAsset={onOpenAsset}
            onPick={onPick}
          />
        </TabsContent>

        <TabsContent value="quality" forceMount className={cn(SCROLL_PANEL, tab !== "quality" && "hidden")}>
          <QualityPanel
            result={result}
            selection={selection}
            onPick={onPick}
            onOpenAsset={onOpenAsset}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

function BlockTypeIcon({ type, className }: { type: Block["type"]; className?: string }) {
  const props = { className: cn("size-3.5", className), "aria-hidden": true as const };
  if (type === "heading") return <HeadingIcon {...props} />;
  if (type === "table") return <Table2Icon {...props} />;
  if (type === "image") return <ImageIcon {...props} />;
  if (type === "formula") return <SigmaIcon {...props} />;
  if (type === "code") return <CodeIcon {...props} />;
  if (type === "list") return <ListIcon {...props} />;
  return <TypeIcon {...props} />;
}

function BlocksPanel({
  idPrefix,
  result,
  blockNo,
  selection,
  onPick,
  onOpenAsset,
  onJumpNextWarn,
  warnCount,
  reveal,
  visible,
}: {
  idPrefix: string;
  result: IR;
  blockNo?: number;
  selection?: Selection;
  onPick: (blockNo: number, partNo?: number, options?: SelectOptions) => void;
  onOpenAsset: (blockNo: number) => void;
  onJumpNextWarn?: () => void;
  warnCount: number;
  reveal: RevealTarget | null;
  visible: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<BlockTypeFilter>("ALL");
  const [issueFilter, setIssueFilter] = useState<IssueFilter>("ALL");
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [copiedBlock, setCopiedBlock] = useState<number>();
  const copyTimer = useRef<number | null>(null);

  const blocks = useMemo(() => sortedBlocks(result), [result]);
  const outline = useMemo(() => outlineInfo(result, blockNo), [result, blockNo]);
  const issueMap = useMemo(() => issuesByBlock(result), [result]);
  const assetMap = useMemo(() => new Map(result.assets.map((asset) => [asset.block_no, asset])), [result]);
  const filtered = useMemo(
    () => filterBlocks(result, blocks, { query, type: typeFilter, issue: issueFilter }),
    [result, blocks, query, typeFilter, issueFilter],
  );
  const filtersActive = query.trim() !== "" || typeFilter !== "ALL" || issueFilter !== "ALL";

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!reveal || !visible) return;
    const element = document.getElementById(`${idPrefix}-block-${reveal.blockNo}`);
    if (!element) {
      // 显式定位的目标被筛选隐藏时先恢复完整列表，避免静默跳转失败
      if (filtersActive) {
        setQuery("");
        setTypeFilter("ALL");
        setIssueFilter("ALL");
      }
      return;
    }
    element.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
    if (reveal.focus) element.focus({ preventScroll: true });
  }, [reveal, visible, idPrefix, reduceMotion, filtersActive, filtered.length]);

  function clearFilters() {
    setQuery("");
    setTypeFilter("ALL");
    setIssueFilter("ALL");
  }

  async function handleCopy(block: Block) {
    const asset = assetMap.get(block.block_no);
    const text = asset?.caption?.trim() || block.text;
    const ok = await copyText(text);
    if (!ok) return;
    setCopiedBlock(block.block_no);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedBlock(undefined), 1600);
  }

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1.5 border-b border-border bg-surface px-4 py-2">
        <div className="relative min-w-[116px] flex-1">
          <SearchIcon
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索内容、资产或页码…"
            aria-label="搜索内容块、资产或来源"
            className="h-7 pl-7 text-[12.5px]"
          />
        </div>
        <Select value={typeFilter} onValueChange={(value) => setTypeFilter(value as BlockTypeFilter)}>
          <SelectTrigger size="sm" className="h-7 w-[96px] shrink-0 px-2 text-[12px]" aria-label="筛选内容类型">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start" className="min-w-[120px]">
            {BLOCK_TYPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value} className="text-[12.5px]">
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={issueFilter} onValueChange={(value) => setIssueFilter(value as IssueFilter)}>
          <SelectTrigger size="sm" className="h-7 w-[100px] shrink-0 px-2 text-[12px]" aria-label="筛选质量疑点状态">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start" className="min-w-[132px]">
            {ISSUE_FILTER_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value} className="text-[12.5px]">
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {warnCount > 0 && onJumpNextWarn && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="h-7 shrink-0 gap-1 border-warning/30 bg-warning-bg/70 px-2 text-[11.5px] text-warning hover:bg-warning-bg hover:text-warning"
            title="定位下一条 WARN 预警"
            onClick={onJumpNextWarn}
          >
            <AlertTriangleIcon className="size-3" aria-hidden="true" />
            下一预警
          </Button>
        )}
        {filtersActive && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 shrink-0 gap-1 px-1.5 text-[12px]"
            onClick={clearFilters}
          >
            <XIcon aria-hidden="true" />
            清除
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2.5 px-4 pb-5 pt-2.5">
        {outline.headings.length > 0 ? (
          <section aria-label="文档大纲" className="rounded-[7px] border border-border bg-table-header">
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left font-normal hover:bg-accent/60"
              aria-expanded={outlineOpen}
              onClick={() => setOutlineOpen((value) => !value)}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <HeadingIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="shrink-0 text-[12px] font-semibold text-foreground">大纲</span>
                <span className="truncate text-[12px] text-muted-foreground">
                  {outline.current ? outline.current.text : "未选中章节"}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-[11.5px] tabular-nums text-muted-foreground">
                <span>
                  {filtersActive ? `匹配 ${filtered.length}/${blocks.length}` : `${outline.headings.length} 节`}
                </span>
                <ChevronDownIcon
                  className={cn("size-3.5 transition-transform duration-150", outlineOpen && "rotate-180")}
                  aria-hidden="true"
                />
              </span>
            </Button>
            {outlineOpen && (
              <nav aria-label="标题列表" className="max-h-[172px] overflow-auto border-t border-border p-1.5">
                {outline.headings.map((heading) => {
                  const active = outline.current?.block_no === heading.block_no;
                  return (
                    <Button
                      key={heading.block_no}
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={cn(
                        "h-auto w-full justify-start gap-2 rounded-[5px] px-2 py-1.5 text-left text-[12.5px] font-normal",
                        active
                          ? "bg-accent font-medium text-primary hover:bg-accent hover:text-primary"
                          : "text-foreground hover:bg-accent/60",
                      )}
                      style={{ paddingLeft: `${8 + Math.max(0, (heading.heading_level ?? 1) - 1) * 12}px` }}
                      aria-current={active ? "location" : undefined}
                      onClick={() => onPick(heading.block_no, undefined, { reveal: true })}
                    >
                      <span className="w-4 shrink-0 font-mono text-[11px] text-muted-foreground" aria-hidden="true">
                        {heading.heading_level ? `H${heading.heading_level}` : ""}
                      </span>
                      <span className="truncate">{heading.text || `标题 #${heading.block_no}`}</span>
                    </Button>
                  );
                })}
              </nav>
            )}
          </section>
        ) : filtersActive ? (
          <div className="text-[12px] tabular-nums text-muted-foreground">
            显示 {filtered.length} / 共 {blocks.length} 个内容块
          </div>
        ) : null}

        {!blocks.length ? (
          <p className="rounded-[8px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            该版本没有内容块。
          </p>
        ) : !filtered.length ? (
          <div className="flex flex-col items-center gap-3 rounded-[8px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            <span>没有符合搜索或筛选条件的内容块。</span>
            <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
              清除筛选条件
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filtered.map((block) => {
              const selected = block.block_no === blockNo;
              const asset = assetMap.get(block.block_no);
              const issues = issueMap.get(block.block_no) ?? [];
              const anchors = sortedAnchors(block);
              return (
                <article
                  key={block.block_no}
                  id={`${idPrefix}-block-${block.block_no}`}
                  tabIndex={-1}
                  data-selected={selected ? "true" : undefined}
                  className={cn(
                    "group rounded-[8px] border border-border bg-card outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                    selected
                      ? "border-primary/45 bg-accent/45 shadow-[inset_3px_0_0_var(--primary)]"
                      : "hover:border-border hover:bg-table-header/70",
                  )}
                  onClick={(event) => {
                    if (event.defaultPrevented) return;
                    const text = window.getSelection?.()?.toString().trim();
                    if (text) return;
                    onPick(block.block_no);
                  }}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 pt-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className={cn(
                        "h-6 shrink-0 gap-1 rounded-[5px] px-1.5 text-[11.5px] font-medium",
                        selected
                          ? "bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] hover:text-primary-foreground"
                          : "bg-table-header text-muted-foreground hover:bg-accent hover:text-primary",
                      )}
                      aria-pressed={selected}
                      aria-label={`选中内容块 ${block.block_no}`}
                      title="选中该内容块进行复核"
                      onClick={(event) => {
                        event.stopPropagation();
                        onPick(block.block_no);
                      }}
                    >
                      <span className="tabular-nums">{String(block.read_order).padStart(2, "0")}</span>
                      <BlockTypeIcon type={block.type} className="size-3" />
                      {BLOCK_TYPE_LABELS[block.type]}
                      {selected && <CheckIcon className="size-3" aria-hidden="true" />}
                    </Button>
                    <span className="min-w-0 max-w-full truncate text-[11.5px] text-muted-foreground">
                      {anchors.length
                        ? anchors.map(sourceLabel).join(" / ")
                        : "缺少来源锚点"}
                    </span>
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      {block.confidence !== null && (
                        <span
                          className="text-[11px] tabular-nums text-muted-foreground"
                          title="解析置信度，原始值来自 IR confidence；预警以质量规则为准"
                        >
                          置信度 {Math.round(block.confidence * 100)}%
                        </span>
                      )}
                      {issues.map((issue) => (
                        <span
                          key={issue.issue_no}
                          className={cn(
                            "rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-tight",
                            issue.severity === "WARN"
                              ? "bg-warning-bg text-warning"
                              : "bg-accent text-primary",
                          )}
                          title={`${issue.severity} · ${issue.rule_code}：${issue.reason}`}
                        >
                          {issue.rule_code}
                        </span>
                      ))}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={copiedBlock === block.block_no ? `已复制内容块 ${block.block_no} 文本` : `复制内容块 ${block.block_no} 文本`}
                        title={copiedBlock === block.block_no ? "已复制" : "复制内容块文本"}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleCopy(block);
                        }}
                      >
                        {copiedBlock === block.block_no ? (
                          <CheckIcon className="size-3.5 text-success" aria-hidden="true" />
                        ) : (
                          <CopyIcon className="size-3.5" aria-hidden="true" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div className="px-3 pb-2.5 pt-1.5">
                    <BlockBody block={block} asset={asset} onOpenAsset={onOpenAsset} />
                  </div>

                  {anchors.length > 1 && (
                    <div
                      className="flex flex-wrap items-center gap-1 border-t border-border/70 px-3 py-1.5"
                      role="group"
                      aria-label={`内容块 ${block.block_no} 来源片段`}
                    >
                      <span className="mr-1 text-[11px] text-muted-foreground">来源片段</span>
                      {anchors.map((item) => {
                        const active = selected && selection?.partNo === item.part_no;
                        return (
                          <Button
                            key={item.part_no}
                            type="button"
                            variant={active ? "default" : "outline"}
                            size="xs"
                            className={cn(
                              "h-6 px-2 text-[11px]",
                              active
                                ? "bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] hover:text-primary-foreground"
                                : "bg-card",
                            )}
                            aria-pressed={active}
                            title={sourceLabel(item)}
                            onClick={(event) => {
                              event.stopPropagation();
                              onPick(block.block_no, item.part_no);
                            }}
                          >
                            片段 {item.part_no} · {item.kind === "PAGE" ? `第 ${item.page_no} 页` : item.kind === "NODE" ? "原生节点" : "工作表"}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function BlockBody({
  block,
  asset,
  onOpenAsset,
}: {
  block: Block;
  asset: IR["assets"][number] | undefined;
  onOpenAsset: (blockNo: number) => void;
}) {
  const placeholder = block.text.startsWith("[[asset:");
  if (block.type === "heading") {
    return (
      <h3
        className={cn(
          "whitespace-pre-wrap break-words font-semibold leading-snug text-foreground",
          (block.heading_level ?? 1) <= 1 ? "text-[18px]" : "text-[16px]",
        )}
      >
        {block.text}
      </h3>
    );
  }
  if (block.type === "paragraph") {
    return (
      <p className="whitespace-pre-wrap break-words text-[14px] leading-[1.7] text-foreground selection:bg-primary/20">
        {block.text}
      </p>
    );
  }
  if (block.type === "list") {
    return (
      <div className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-[14px] leading-[1.7] text-foreground">
        {block.text}
      </div>
    );
  }
  if (block.type === "code") {
    return (
      <pre className="m-0 max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-[6px] border border-border bg-table-header px-3 py-2 font-mono text-[12.5px] leading-[1.65] text-foreground">
        {block.text}
      </pre>
    );
  }
  if (block.type === "formula") {
    const bodyText = asset?.caption?.trim() || (placeholder ? `公式资产 #${block.block_no}` : block.text);
    return (
      <div className="flex items-center gap-2.5 rounded-[6px] border border-border bg-table-header px-3 py-2.5">
        <div className="min-w-0 flex-1 overflow-x-auto text-center font-mono text-[14px] leading-relaxed text-foreground">
          {bodyText}
        </div>
        {asset && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="h-7 shrink-0 bg-card px-2 text-[12px]"
            title="在资产页查看公式原文与下载"
            onClick={(event) => {
              event.stopPropagation();
              onOpenAsset(block.block_no);
            }}
          >
            <ExternalLinkIcon aria-hidden="true" />
            查看公式
          </Button>
        )}
      </div>
    );
  }
  // 表格、图片：展示资产卡片，明确进入资产详情；关联缺失时说明原因
  if (!asset) {
    return (
      <div className="rounded-[6px] border border-warning/30 bg-warning-bg px-3 py-2 text-[12.5px] text-warning">
        对应资产缺失，无法预览：{block.text || `内容块 #${block.block_no}`}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2.5 rounded-[6px] border border-border bg-table-header px-2.5 py-2">
      <span className="grid size-8 shrink-0 place-items-center rounded-[6px] bg-accent text-primary">
        <BlockTypeIcon type={block.type} className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-medium text-foreground">{assetDisplayName(asset)}</p>
        <p className="truncate text-[11.5px] text-muted-foreground">
          {ASSET_TYPE_LABELS[asset.asset_type]}资产 · {asset.path} · {asset.mime_type || "未知类型"}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="xs"
        className="h-7 shrink-0 bg-card px-2 text-[12px]"
        title={`在资产页查看${ASSET_TYPE_LABELS[asset.asset_type]}详情`}
        onClick={(event) => {
          event.stopPropagation();
          onOpenAsset(block.block_no);
        }}
      >
        <ExternalLinkIcon aria-hidden="true" />
        查看{ASSET_TYPE_LABELS[asset.asset_type]}
      </Button>
    </div>
  );
}

function QualityPanel({
  result,
  selection,
  onPick,
  onOpenAsset,
}: {
  result: IR;
  selection?: Selection;
  onPick: (blockNo: number, partNo?: number, options?: SelectOptions) => void;
  onOpenAsset: (blockNo: number) => void;
}) {
  const { quality } = result;
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState<SeverityFilter>("ALL");
  const warnCount = quality.issues.filter((issue) => issue.severity === "WARN").length;
  const infoCount = quality.issues.filter((issue) => issue.severity === "INFO").length;
  const unitLabel = quality.unit === "page" ? "页" : "个内容块";
  const unitScopeLabel = quality.unit === "page" ? "按页统计" : "按内容块统计";
  const warnedScopeLabel = quality.unit === "page" ? "含预警页面" : "含预警内容块";
  const filtered = useMemo(
    () => filterIssues(quality.issues, { query, severity }),
    [quality.issues, query, severity],
  );
  const filterActive = query.trim() !== "" || severity !== "ALL";
  const checks = [
    { key: "schema", label: "结构 Schema", value: quality.checks.schema },
    { key: "anchors", label: "来源锚点", value: quality.checks.anchors },
    { key: "links", label: "资产关联", value: quality.checks.links },
  ];

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-surface px-4 py-2">
        <div className="relative min-w-[132px] flex-1">
          <SearchIcon
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索规则码、原因或块号…"
            aria-label="搜索质量疑点"
            className="h-7 pl-7 text-[12.5px]"
          />
        </div>
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label="按严重程度筛选质量疑点">
          {SEVERITY_FILTER_OPTIONS.map((option) => {
            const count = option.value === "ALL" ? quality.issues.length : option.value === "WARN" ? warnCount : infoCount;
            const active = severity === option.value;
            return (
              <Button
                key={option.value}
                type="button"
                variant={active ? "default" : "outline"}
                size="xs"
                className={cn(
                  "h-7 gap-1 px-2 text-[12px] font-normal",
                  active
                    ? "bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] hover:text-primary-foreground"
                    : "bg-card",
                )}
                aria-pressed={active}
                onClick={() => setSeverity(option.value)}
              >
                {option.label}
                <span className="tabular-nums opacity-80">{count}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2.5 px-4 pb-5 pt-2.5">
        <section aria-label="质量摘要" className="rounded-[8px] border border-border bg-card">
          <div className="grid grid-cols-4 divide-x divide-border px-1 py-2.5">
            <div className="min-w-0 px-2.5">
              <div className="text-[11.5px] text-muted-foreground">质量得分</div>
              <div className="mt-0.5 text-[20px] font-semibold leading-tight tabular-nums text-foreground">
                {Math.round(quality.quality_score * 100)}%
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title="无预警单元占比 · 自评规则版本">
                规则 v{quality.rule_ver}
              </div>
            </div>
            <div className="min-w-0 px-2.5">
              <div className="text-[11.5px] text-muted-foreground">检查范围</div>
              <div className="mt-0.5 text-[17px] font-semibold leading-tight tabular-nums text-foreground">
                {quality.checked} {unitLabel}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {unitScopeLabel}
              </div>
            </div>
            <div className="min-w-0 px-2.5">
              <div className="text-[11.5px] text-muted-foreground">预警单元</div>
              <div className="mt-0.5 text-[17px] font-semibold leading-tight tabular-nums text-foreground">
                {quality.warned} {unitLabel}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {warnedScopeLabel}
              </div>
            </div>
            <div className="min-w-0 px-2.5">
              <div className="text-[11.5px] text-muted-foreground">质量疑点</div>
              <div className="mt-0.5 text-[17px] font-semibold leading-tight tabular-nums text-foreground">
                {quality.issues.length} 条
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                预警 {warnCount} · 提示 {infoCount}
              </div>
            </div>
          </div>
        </section>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-medium text-muted-foreground">自动检查</span>
          {checks.map((check) => (
            <Badge
              key={check.key}
              variant="outline"
              className={cn(
                "gap-1 font-normal",
                check.value
                  ? "border-success/30 bg-success-bg text-success"
                  : "border-destructive/30 bg-destructive-bg text-destructive",
              )}
            >
              {check.value ? <CheckIcon aria-hidden="true" /> : <XIcon aria-hidden="true" />}
              {check.label}
              {check.value ? " 通过" : " 未通过"}
            </Badge>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <small>
            疑点列表 · 显示 {filtered.length} / {quality.issues.length} 条（点击“定位原文”可在左侧逐条对照）
          </small>
          {filterActive && (
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-6 shrink-0 px-1"
              onClick={() => {
                setQuery("");
                setSeverity("ALL");
              }}
            >
              清除筛选
            </Button>
          )}
        </div>

        {!quality.issues.length ? (
          <p className="rounded-[8px] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
            当前版本未报告质量疑点，自动检查项已通过。
          </p>
        ) : !filtered.length ? (
          <div className="flex flex-col items-center gap-3 rounded-[8px] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
            <span>没有符合搜索或严重程度筛选的质量疑点。</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery("");
                setSeverity("ALL");
              }}
            >
              清除筛选条件
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {filtered.map((issue) => (
              <IssueCard
                key={issue.issue_no}
                issue={issue}
                result={result}
                selection={selection}
                onPick={onPick}
                onOpenAsset={onOpenAsset}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function IssueCard({
  issue,
  result,
  selection,
  onPick,
  onOpenAsset,
}: {
  issue: QualityIssue;
  result: IR;
  selection?: Selection;
  onPick: (blockNo: number, partNo?: number, options?: SelectOptions) => void;
  onOpenAsset: (blockNo: number) => void;
}) {
  const warn = issue.severity === "WARN";
  const target = issueSelection(result, issue);
  const problem = issueProblem(result, issue);
  const asset = issue.block_no === null ? undefined : result.assets.find((item) => item.block_no === issue.block_no);
  const isCurrent = Boolean(
    target && selection && selection.blockNo === target.blockNo && selection.partNo === target.partNo,
  );
  return (
    <article
      data-selected={isCurrent ? "true" : undefined}
      className={cn(
        "rounded-[8px] border border-border border-l-[3px] bg-card px-3.5 py-2.5 transition-colors",
        warn ? "border-l-warning" : "border-l-primary",
        target && "cursor-pointer hover:bg-table-header/70",
        isCurrent && "border-primary/45 bg-accent/40",
      )}
      onClick={() => {
        if (target) onPick(target.blockNo, target.partNo);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight",
            warn ? "bg-warning-bg text-warning" : "bg-accent text-primary",
          )}
        >
          {warn ? "预警 WARN" : "提示 INFO"}
        </span>
        <code className="rounded bg-table-header px-1.5 py-0.5 font-mono text-[11.5px] text-muted-foreground">
          {issue.rule_code}
        </code>
        <span className="ml-auto text-[11.5px] tabular-nums text-muted-foreground">
          {issue.block_no === null
            ? "未关联内容块"
            : `内容块 #${issue.block_no}${issue.part_no !== null ? ` · 片段 ${issue.part_no}` : ""}`}
        </span>
      </div>
      <p className="mt-1.5 whitespace-pre-wrap break-words text-[13.5px] leading-[1.6] text-foreground">
        {issue.reason}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {target ? (
          <>
            <Button
              type="button"
              variant={isCurrent ? "default" : "outline"}
              size="xs"
              className={cn("h-7 gap-1.5 px-2.5 text-[12px]", !isCurrent && "bg-card")}
              onClick={(event) => {
                event.stopPropagation();
                onPick(target.blockNo, target.partNo);
              }}
            >
              <MapPinIcon aria-hidden="true" />
              {isCurrent ? "已在原文高亮" : "定位原文"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-7 gap-1 px-2 text-[12px]"
              onClick={(event) => {
                event.stopPropagation();
                onPick(target.blockNo, target.partNo, { showBlocks: true, reveal: true, focus: true });
              }}
            >
              <FileTextIcon aria-hidden="true" />
              查看内容块
            </Button>
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <InfoIcon className="size-3.5 shrink-0" aria-hidden="true" />
            {problem}
          </span>
        )}
        {asset && issue.block_no !== null && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 gap-1 px-2 text-[12px]"
            onClick={(event) => {
              event.stopPropagation();
              onOpenAsset(issue.block_no!);
            }}
          >
            <ExternalLinkIcon aria-hidden="true" />
            查看{ASSET_TYPE_LABELS[asset.asset_type]}资产
          </Button>
        )}
      </div>
    </article>
  );
}
