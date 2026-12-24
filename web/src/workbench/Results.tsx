import { useEffect, useId, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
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
import { EmptyState } from "@/components/EmptyState";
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
  assetPreviewPlan,
  BLOCK_TYPE_LABELS,
  BLOCK_TYPE_OPTIONS,
  decodeUtf8,
  delimiterForAsset,
  filterBlocks,
  filterIssues,
  isAbortError,
  issueProblem,
  issueSelection,
  ISSUE_FILTER_OPTIONS,
  issuesByBlock,
  outlineInfo,
  parseDelimitedText,
  SEVERITY_FILTER_OPTIONS,
  sortedAnchors,
  sortedBlocks,
  sourceLabel,
  type BlockTypeFilter,
  type IssueFilter,
  type SeverityFilter,
} from "./model";
import { parseXml } from "./ooxmlZip";
import { renderOmmlText } from "./originalDoc";
import type { Asset, Block, Client, IR, QualityIssue, SelectOptions, Selection, WorkbenchTab } from "./types";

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

const BLOCK_ACCENT_BAR: Partial<Record<Block["type"], string>> = {
  heading: "border-l-[3px] border-l-primary/55",
  table: "border-l-[3px] border-l-emerald-500/65",
  formula: "border-l-[3px] border-l-indigo-500/65",
  image: "border-l-[3px] border-l-violet-500/65",
  code: "border-l-[3px] border-l-teal-600/60",
};

const BLOCK_BADGE_TONE: Partial<Record<Block["type"], string>> = {
  heading: "bg-accent/80 text-primary",
  table: "bg-emerald-50 text-emerald-700",
  formula: "bg-indigo-50 text-indigo-700",
  image: "bg-violet-50 text-violet-700",
  code: "bg-teal-50 text-teal-700",
};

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
  const reduceMotion = useReducedMotion();
  const { assets, quality } = result;
  const warnCount = quality.issues.filter((issue) => issue.severity === "WARN").length;
  const resultTabs = [
    { value: "blocks" as const, label: `内容块 ${result.blocks.length}`, warn: false },
    { value: "assets" as const, label: `资产 ${assets.length}`, warn: false },
    { value: "quality" as const, label: `质量 ${quality.issues.length}`, warn: warnCount > 0 },
  ];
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
          {resultTabs.map((item) => {
            const active = tab === item.value;
            return (
              <TabsTrigger
                key={item.value}
                value={item.value}
                className="relative h-full flex-none gap-1.5 px-1 py-2 text-[13.5px] after:hidden"
              >
                <span>{item.label}</span>
                {item.warn && <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />}
                {active && (
                  <motion.span
                    layoutId="wb-results-tab-indicator"
                    aria-hidden="true"
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 520, damping: 38 }
                    }
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-primary"
                  />
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="blocks" forceMount className={cn(SCROLL_PANEL, tab !== "blocks" && "hidden")}>
          <BlocksPanel
            idPrefix={id}
            client={client}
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
  client,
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
  client: Client;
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
  const typeCounts = useMemo(() => {
    const counts = new Map<BlockTypeFilter, number>([["ALL", blocks.length]]);
    for (const block of blocks) {
      counts.set(block.type, (counts.get(block.type) ?? 0) + 1);
    }
    return counts;
  }, [blocks]);
  const issueCounts = useMemo(() => {
    let anyCount = 0;
    let warnBlocks = 0;
    let infoBlocks = 0;
    for (const block of blocks) {
      const list = issueMap.get(block.block_no) ?? [];
      if (list.length) anyCount += 1;
      if (list.some((item) => item.severity === "WARN")) warnBlocks += 1;
      if (list.some((item) => item.severity === "INFO")) infoBlocks += 1;
    }
    return new Map<IssueFilter, number>([
      ["ALL", blocks.length],
      ["ANY", anyCount],
      ["WARN", warnBlocks],
      ["INFO", infoBlocks],
    ]);
  }, [blocks, issueMap]);
  const filtered = useMemo(
    () => filterBlocks(result, blocks, { query, type: typeFilter, issue: issueFilter }),
    [result, blocks, query, typeFilter, issueFilter],
  );
  const filtersActive = query.trim() !== "" || typeFilter !== "ALL" || issueFilter !== "ALL";
  const lastHandledRevealNonce = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!reveal || !visible) return;
    // 只处理新的显式定位请求；避免切换类型/疑点筛选时被历史 reveal 重置回全部
    if (lastHandledRevealNonce.current === reveal.nonce) return;
    const element = document.getElementById(`${idPrefix}-block-${reveal.blockNo}`);
    if (!element) {
      if (filtersActive) {
        setQuery("");
        setTypeFilter("ALL");
        setIssueFilter("ALL");
        return;
      }
      lastHandledRevealNonce.current = reveal.nonce;
      return;
    }
    lastHandledRevealNonce.current = reveal.nonce;
    element.scrollIntoView({ block: "start", behavior: reduceMotion ? "auto" : "smooth" });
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
          <SelectContent position="popper" align="start" className="min-w-[136px]">
            {BLOCK_TYPE_OPTIONS.map((option) => {
              const count = typeCounts.get(option.value) ?? 0;
              return (
                <SelectItem key={option.value} value={option.value} className="text-[12.5px]">
                  <span className="flex w-full items-center justify-between gap-3">
                    <span>{option.label}</span>
                    {option.value !== "ALL" && (
                      <span className={cn("tabular-nums text-[11px]", count === 0 ? "text-muted-foreground/60" : "text-muted-foreground")}>
                        {count}
                      </span>
                    )}
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
        <Select value={issueFilter} onValueChange={(value) => setIssueFilter(value as IssueFilter)}>
          <SelectTrigger size="sm" className="h-7 w-[100px] shrink-0 px-2 text-[12px]" aria-label="筛选质量疑点状态">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start" className="min-w-[148px]">
            {ISSUE_FILTER_OPTIONS.map((option) => {
              const count = issueCounts.get(option.value) ?? 0;
              return (
                <SelectItem key={option.value} value={option.value} className="text-[12.5px]">
                  <span className="flex w-full items-center justify-between gap-3">
                    <span>{option.label}</span>
                    {option.value !== "ALL" && (
                      <span className={cn("tabular-nums text-[11px]", count === 0 ? "text-muted-foreground/60" : "text-muted-foreground")}>
                        {count}
                      </span>
                    )}
                  </span>
                </SelectItem>
              );
            })}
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
            <span>
              {!query.trim() && typeFilter !== "ALL" && issueFilter === "ALL"
                ? `当前文件不包含「${BLOCK_TYPE_LABELS[typeFilter]}」类型的内容块。`
                : !query.trim() && typeFilter === "ALL" && issueFilter !== "ALL"
                  ? `当前文件没有「${ISSUE_FILTER_OPTIONS.find((item) => item.value === issueFilter)?.label ?? "所选"}」对应的内容块。`
                  : "没有符合当前搜索或筛选条件的内容块。"}
            </span>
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
              const hasWarn = issues.some((item) => item.severity === "WARN");
              const anchors = sortedAnchors(block);
              const accentClass = hasWarn
                ? "border-l-[3px] border-l-amber-500/80"
                : BLOCK_ACCENT_BAR[block.type];
              return (
                <article
                  key={block.block_no}
                  id={`${idPrefix}-block-${block.block_no}`}
                  tabIndex={-1}
                  data-selected={selected ? "true" : undefined}
                  className={cn(
                    "group scroll-mt-[52px] rounded-[8px] border border-border bg-card outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                    selected
                      ? "border-primary/45 bg-accent/45 shadow-[inset_3px_0_0_var(--primary)]"
                      : cn("hover:border-border hover:bg-table-header/70", accentClass),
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
                          : cn(
                              BLOCK_BADGE_TONE[block.type] ?? "bg-table-header text-muted-foreground",
                              "hover:bg-accent hover:text-primary",
                            ),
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
                    <BlockBody
                      client={client}
                      requestNo={result.request_no}
                      revNo={result.rev_no}
                      block={block}
                      asset={asset}
                      onOpenAsset={onOpenAsset}
                    />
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

type InlinePreviewState =
  | { kind: "loading" }
  | { kind: "image"; url: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "formula-text"; text: string }
  | { kind: "none" };

const INLINE_TABLE_MAX_ROWS = 5;
const INLINE_TABLE_MAX_COLS = 6;

function InlineAssetPreview({
  client,
  requestNo,
  revNo,
  asset,
  blockType,
}: {
  client: Client;
  requestNo: string;
  revNo: number;
  asset: Asset;
  blockType: Block["type"];
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const [preview, setPreview] = useState<InlinePreviewState>();

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "260px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [asset.block_no, requestNo, revNo]);

  useEffect(() => {
    if (!nearViewport) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    setPreview({ kind: "loading" });

    client
      .downloadAsset(requestNo, revNo, asset.block_no, signal)
      .then(async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (signal.aborted) return;
        if (!bytes.length) {
          setPreview({ kind: "none" });
          return;
        }
        const plan = assetPreviewPlan(asset, blob.type);
        if (plan.mode === "image") {
          url = URL.createObjectURL(new Blob([bytes], { type: plan.mime }));
          if (signal.aborted) {
            URL.revokeObjectURL(url);
            url = undefined;
            return;
          }
          setPreview({ kind: "image", url });
          return;
        }
        const text = decodeUtf8(bytes);
        if (!text) {
          setPreview({ kind: "none" });
          return;
        }
        const delimiter = delimiterForAsset(asset);
        if (delimiter) {
          const rows = parseDelimitedText(text, delimiter);
          setPreview(rows.length ? { kind: "table", rows } : { kind: "none" });
          return;
        }
        if (blockType === "formula") {
          const trimmed = text.trim();
          const mime = (asset.mime_type || "").toLowerCase();
          if (mime.includes("xml") || trimmed.startsWith("<")) {
            const expr = renderOmmlText(parseXml(trimmed)).trim();
            setPreview(expr ? { kind: "formula-text", text: expr } : { kind: "none" });
            return;
          }
          setPreview(trimmed ? { kind: "formula-text", text: trimmed } : { kind: "none" });
          return;
        }
        setPreview({ kind: "none" });
      })
      .catch((error) => {
        if (signal.aborted || isAbortError(error)) return;
        setPreview({ kind: "none" });
      });

    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [nearViewport, client, requestNo, revNo, asset, blockType]);

  return (
    <div ref={hostRef} className="mt-2">
      {!preview || preview.kind === "loading" ? (
        <div className="h-[54px] animate-pulse rounded-[5px] border border-border/60 bg-background/70" />
      ) : preview.kind === "image" ? (
        <div className="flex items-center justify-center rounded-[5px] border border-border/70 bg-white p-2">
          <img
            src={preview.url}
            alt={assetDisplayName(asset)}
            draggable={false}
            className={cn(
              "h-auto max-w-full rounded-[3px] object-contain",
              blockType === "formula" ? "max-h-[104px]" : "max-h-[176px]",
            )}
          />
        </div>
      ) : preview.kind === "formula-text" ? (
        <div className="overflow-x-auto rounded-[5px] border border-border/70 bg-white px-3 py-2 text-center font-serif text-[14.5px] italic leading-relaxed text-foreground">
          {preview.text}
        </div>
      ) : preview.kind === "table" ? (
        <div className="overflow-hidden rounded-[5px] border border-border/70 bg-card">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <tbody>
                {preview.rows.slice(0, INLINE_TABLE_MAX_ROWS).map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={cn(
                      "border-b border-border/60 last:border-b-0",
                      rIdx === 0 && "bg-table-header font-medium text-muted-foreground",
                    )}
                  >
                    {row.slice(0, INLINE_TABLE_MAX_COLS).map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className="max-w-[160px] truncate border-r border-border/50 px-2 py-1 last:border-r-0"
                        title={cell}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(preview.rows.length > INLINE_TABLE_MAX_ROWS ||
            (preview.rows[0]?.length ?? 0) > INLINE_TABLE_MAX_COLS) && (
            <div className="border-t border-border/60 bg-table-header/60 px-2 py-1 text-[11px] text-muted-foreground tabular-nums">
              已预览前 {Math.min(preview.rows.length, INLINE_TABLE_MAX_ROWS)} 行 · 共 {preview.rows.length} 行 ×{" "}
              {Math.max(...preview.rows.map((r) => r.length), 1)} 列
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function BlockBody({
  client,
  requestNo,
  revNo,
  block,
  asset,
  onOpenAsset,
}: {
  client: Client;
  requestNo: string;
  revNo: number;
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
      <div className="rounded-[6px] border border-border bg-table-header px-2.5 py-2">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">{bodyText}</span>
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
        {asset && (
          <InlineAssetPreview
            client={client}
            requestNo={requestNo}
            revNo={revNo}
            asset={asset}
            blockType="formula"
          />
        )}
      </div>
    );
  }
  // 表格、图片：内联预览并支持一键跳转资产详情
  if (!asset) {
    return (
      <div className="rounded-[6px] border border-warning/30 bg-warning-bg px-3 py-2 text-[12.5px] text-warning">
        对应资产缺失，无法预览：{block.text || `内容块 #${block.block_no}`}
      </div>
    );
  }
  return (
    <div className="rounded-[6px] border border-border bg-table-header px-2.5 py-2">
      <div className="flex items-center gap-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-[5px] bg-accent text-primary">
          <BlockTypeIcon type={block.type} className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-foreground">{assetDisplayName(asset)}</p>
          <p className="truncate text-[11px] text-muted-foreground">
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
      <InlineAssetPreview
        client={client}
        requestNo={requestNo}
        revNo={revNo}
        asset={asset}
        blockType={block.type}
      />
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
          <EmptyState
            compact
            variant="quality-clean"
            title="全部校验项均已通过"
            description="当前版本未发现质量疑点，结构、来源锚点与资产完整性检查均达标。"
            className="rounded-[10px] border border-emerald-500/20 bg-emerald-50/35"
          />
        ) : !filtered.length ? (
          <EmptyState
            compact
            variant="search"
            title="没有匹配的质量疑点"
            description="可以清除搜索词或严重程度筛选，查看全部质量条目。"
            className="rounded-[10px] border border-border bg-card"
            action={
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
            }
          />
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
