import { ArchiveIcon, DownloadIcon, EyeIcon, MoreHorizontalIcon, PlayIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, describeError, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  LoadingBlock,
  PageIntro,
  Pagination,
  Tag,
} from "../components/Common";
import { Dialog } from "../components/Dialog";
import { EmptyState } from "../components/EmptyState";
import { FileTypeIcon } from "../components/FileTypeIcon";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { buildQuery, useRouter, useSearchParams } from "../router";
import type { FileInfo, Page } from "../types/api";
import {
  ROUTE_LABELS,
  formatBytes,
  formatCategory,
  saveBlob,
} from "../utils/format";

const PAGE_SIZE = 100;

export function DocsPage() {
  const { navigate } = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [archived, setArchived] = useState(() => searchParams.get("tab") === "archived");
  const [page, setPage] = useState(() => {
    const raw = Number(searchParams.get("page"));
    return Number.isInteger(raw) && raw >= 1 ? raw : 1;
  });
  const [query, setQuery] = useState(() => searchParams.get("q") || "");
  const [formatFilter, setFormatFilter] = useState(() => searchParams.get("format") || "");
  const [data, setData] = useState<Page<FileInfo> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [detail, setDetail] = useState<FileInfo | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<FileInfo | null>(null);
  const [archivePending, setArchivePending] = useState(false);
  const [archiveError, setArchiveError] = useState<unknown>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .listFiles({ archived, page, size: PAGE_SIZE }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [archived, page, reloadTick]);

  useEffect(() => {
    const nextSearch = buildQuery({
      tab: archived ? "archived" : undefined,
      q: query.trim() || undefined,
      format: formatFilter || undefined,
      page: page > 1 ? page : undefined,
    });
    if (window.location.search !== nextSearch) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${nextSearch}`);
    }
  }, [archived, query, formatFilter, page]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const switchTab = (next: boolean) => {
    setArchived(next);
    setPage(1);
    setQuery("");
    setFormatFilter("");
    setData(null);
    setLoading(true);
    setError(null);
  };

  const formatCounts = useMemo(() => {
    const map = new Map<string, number>();
    data?.items.forEach((item) => {
      map.set(item.format_code, (map.get(item.format_code) ?? 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [data]);

  const formatOptions = useMemo(() => formatCounts.map(([code]) => code).sort(), [formatCounts]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return (data?.items || []).filter((item) => {
      if (formatFilter && item.format_code !== formatFilter) return false;
      if (keyword && !item.file_name.toLowerCase().includes(keyword) && !item.file_id.includes(keyword)) return false;
      return true;
    });
  }, [data, query, formatFilter]);

  const hasFilters = Boolean(query.trim() || formatFilter);

  const handleDownload = async (file: FileInfo) => {
    setDownloadingId(file.file_id);
    try {
      const blob = await api.downloadOriginal(file.file_id);
      saveBlob(blob, file.file_name);
      toast("原件已开始下载。", "ok");
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleArchive = async () => {
    if (!archiveTarget) return;
    setArchivePending(true);
    setArchiveError(null);
    try {
      const targetState = !archived;
      await api.archiveFile(archiveTarget.file_id, targetState);
      toast(targetState ? "文档已归档。" : "文档已恢复。", "ok");
      setArchiveTarget(null);
      setDetail(null);
      reload();
    } catch (err) {
      setArchiveError(err);
    } finally {
      setArchivePending(false);
    }
  };

  const renderTable = () => {
    if (loading && !data) return <LoadingBlock text="正在加载文档库…" />;
    if (error) return <ErrorBlock error={error} onRetry={reload} />;
    if (!data) return null;

    if (data.items.length === 0) {
      return (
        <EmptyState
          variant="docs"
          title={archived ? "归档区暂无文档" : "文档库还没有原件"}
          description={
            archived
              ? "归档后的历史原件会保留在此处，可随时恢复使用。"
              : "支持 PDF、Word、PPT、Excel/CSV、Markdown、HTML 与图片，上传后即可自动预检并解析。"
          }
          action={
            !archived ? (
              <Button type="button" onClick={() => navigate("/new")}>
                <PlusIcon />
                新建解析
              </Button>
            ) : undefined
          }
        />
      );
    }

    if (filtered.length === 0) {
      return (
        <EmptyState
          variant="search"
          title="没有符合筛选条件的文档"
          description="尝试更换关键词或清除格式筛选查看全部文档。"
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setQuery("");
                setFormatFilter("");
              }}
            >
              重置筛选
            </Button>
          }
        />
      );
    }

    return (
      <div>
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[42%]">文档名称</TableHead>
              <TableHead className="w-[10%]">格式</TableHead>
              <TableHead className="w-[11%]">大小</TableHead>
              <TableHead className="w-[15%]">定位方式</TableHead>
              <TableHead className="w-[22%]">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((file) => {
              return (
                <TableRow key={file.file_id}>
                  <TableCell>
                    <button
                      type="button"
                      className="file group max-w-full border-0 bg-transparent p-0 text-left"
                      onClick={() => setDetail(file)}
                      title={`查看《${file.file_name}》详情`}
                    >
                      <FileTypeIcon filename={file.file_name} formatCode={file.format_code} size="md" />
                      <b className="group-hover:text-primary transition-colors">{file.file_name}</b>
                    </button>
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex items-center rounded-[5px] bg-secondary/75 px-1.5 py-0.5 font-mono text-[11.5px] font-medium text-secondary-foreground">
                      {file.format_code}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{formatBytes(file.size_bytes)}</TableCell>
                  <TableCell className="text-muted-foreground">{formatCategory(file.format_code)}</TableCell>
                  <TableCell>
                    <div className="rowActions flex-nowrap">
                      {!archived && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          className="h-7 gap-1 rounded-[6px] bg-accent px-2.5 text-[12.5px] font-medium text-primary hover:bg-primary hover:text-primary-foreground"
                          onClick={() => navigate(`/new?file=${file.file_id}`)}
                        >
                          <PlayIcon className="size-3" aria-hidden="true" />
                          发起解析
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="h-7 gap-1 px-2 text-[12.5px] text-muted-foreground hover:text-foreground"
                        loading={downloadingId === file.file_id}
                        onClick={() => void handleDownload(file)}
                      >
                        <DownloadIcon className="size-3.5" aria-hidden="true" />
                        下载
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="size-7 text-muted-foreground hover:text-foreground"
                            aria-label={`文档《${file.file_name}》更多操作`}
                          >
                            <MoreHorizontalIcon aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-[148px]">
                          <DropdownMenuItem onSelect={() => setDetail(file)}>
                            <EyeIcon className="size-3.5" aria-hidden="true" />
                            查看详情
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => {
                              setArchiveError(null);
                              setArchiveTarget(file);
                            }}
                          >
                            {archived ? (
                              <>
                                <RotateCcwIcon className="size-3.5" aria-hidden="true" />
                                恢复文档
                              </>
                            ) : (
                              <>
                                <ArchiveIcon className="size-3.5" aria-hidden="true" />
                                归档文档
                              </>
                            )}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="listFoot">
          <small className="muted">
            当前显示 {filtered.length} 条{hasFilters ? `（已筛选，共 ${data.total} 条）` : `，共 ${data.total} 条`}
          </small>
        </div>
        <Pagination page={page} total={data.total} size={PAGE_SIZE} onChange={setPage} />
      </div>
    );
  };

  return (
    <Content>
      <PageIntro
        title="文档库"
        subtitle="管理已上传原件，查看预检信息，发起解析或归档。"
        actions={
          !archived ? (
            <Button type="button" onClick={() => navigate("/new")}>
              <PlusIcon />
              新建解析
            </Button>
          ) : undefined
        }
      />
      <Card className="gap-0 overflow-hidden p-0">
        <Tabs value={archived ? "archived" : "active"} onValueChange={(value) => switchTab(value === "archived")} className="gap-0">
          <TabsList variant="line" className="h-auto w-full justify-start gap-4 border-b border-border bg-transparent px-[18px] pt-1">
            <TabsTrigger value="active" className="h-auto flex-none px-1 py-3.5">
              使用中
            </TabsTrigger>
            <TabsTrigger value="archived" className="h-auto flex-none px-1 py-3.5">
              已归档
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="tools border-b-0">
          <Input
            aria-label="按文件名筛选"
            placeholder="按文件名筛选"
            className="w-64"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select value={formatFilter || "ALL"} onValueChange={(value) => setFormatFilter(value === "ALL" ? "" : value)}>
            <SelectTrigger aria-label="按格式过滤" className="w-[140px]">
              <SelectValue placeholder="全部格式" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部格式</SelectItem>
              {formatOptions.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            disabled={!hasFilters}
            onClick={() => {
              setQuery("");
              setFormatFilter("");
            }}
          >
            重置
          </Button>
          <small className="end muted tabular-nums">共 {data ? data.total : "—"} 条</small>
        </div>
        {data && formatCounts.length > 1 && (
          <div
            className="flex flex-wrap items-center gap-1.5 border-t border-border/70 bg-table-header/60 px-[18px] py-2"
            role="group"
            aria-label="按格式快捷筛选"
          >
            <button
              type="button"
              onClick={() => setFormatFilter("")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] transition-colors",
                !formatFilter
                  ? "border-primary/35 bg-accent font-medium text-primary"
                  : "border-transparent bg-card text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              <span>全部</span>
              <span className="tabular-nums opacity-75">{data.items.length}</span>
            </button>
            {formatCounts.map(([code, count]) => {
              const active = formatFilter === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setFormatFilter(active ? "" : code)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] transition-colors",
                    active
                      ? "border-primary/35 bg-accent font-medium text-primary"
                      : "border-transparent bg-card text-muted-foreground hover:border-border hover:text-foreground",
                  )}
                >
                  <span className="font-mono text-[11.5px]">{code}</span>
                  <span className="tabular-nums opacity-75">{count}</span>
                </button>
              );
            })}
          </div>
        )}
        {renderTable()}
      </Card>

      <Dialog
        open={detail !== null}
        title="文档详情"
        onClose={() => setDetail(null)}
        footer={
          detail ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button type="button" variant="outline" onClick={() => void handleDownload(detail)}>
                <DownloadIcon />
                下载原件
              </Button>
              {!archived && (
                <Button
                  type="button"
                  className="ml-auto"
                  onClick={() => {
                    const targetId = detail.file_id;
                    setDetail(null);
                    navigate(`/new?file=${targetId}`);
                  }}
                >
                  发起解析
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {detail && (
          <>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>文件名</b>
                <br />
                <small>{detail.file_name}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>格式</b>
                <br />
                <small>{detail.format_code}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>大小</b>
                <br />
                <small>{formatBytes(detail.size_bytes)}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>推荐解析路线</b>
                <br />
                <small>{ROUTE_LABELS[detail.route_code] || detail.route_code}</small>
              </div>
              <Tag tone="info">{detail.route_code}</Tag>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>定位方式</b>
                <br />
                <small>{formatCategory(detail.format_code)}</small>
              </div>
            </div>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={archiveTarget !== null}
        title={archived ? "恢复文档" : "归档文档"}
        message={
          archived ? (
            <>恢复《{archiveTarget?.file_name}》后，可重新发起解析或查看原件。</>
          ) : (
            <>归档《{archiveTarget?.file_name}》后，该文档将从使用中列表移出；存在运行中任务时需等待完成后再归档。</>
          )
        }
        confirmLabel={archived ? "确认恢复" : "确认归档"}
        pending={archivePending}
        error={archiveError}
        onCancel={() => {
          if (!archivePending) {
            setArchiveTarget(null);
            setArchiveError(null);
          }
        }}
        onConfirm={() => void handleArchive()}
      />
    </Content>
  );
}