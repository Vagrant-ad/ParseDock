import { PlusIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  LoadingBlock,
  PageIntro,
  Pagination,
  RunStatusTag,
} from "../components/Common";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useRouter } from "../router";
import type { FileInfo, Page, Revision, Run, RunStatus } from "../types/api";
import {
  errorCodeDescription,
  fileExtension,
  formatBytes,
  formatDateTime,
} from "../utils/format";

const PAGE_SIZE = 100;

const STATUS_OPTIONS: Array<{ value: "" | RunStatus; label: string }> = [
  { value: "", label: "全部状态" },
  { value: "QUEUED", label: "排队中" },
  { value: "RUNNING", label: "处理中" },
  { value: "DONE", label: "已完成" },
  { value: "WARNED", label: "完成有预警" },
  { value: "FAILED", label: "失败" },
];

function isActiveStatus(status: RunStatus): boolean {
  return status === "QUEUED" || status === "RUNNING";
}

function isTerminalSuccess(status: RunStatus): boolean {
  return status === "DONE" || status === "WARNED";
}

export function TasksPage() {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("" as "" | RunStatus);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [data, setData] = useState<Page<Run> | null>(null);
  const [fileMap, setFileMap] = useState<Record<string, FileInfo>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [historyTask, setHistoryTask] = useState<Run | null>(null);
  const [historyRuns, setHistoryRuns] = useState<Run[]>([]);
  const [historyRevisions, setHistoryRevisions] = useState<Record<string, Revision[]>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<unknown>(null);

  const [archiveTarget, setArchiveTarget] = useState<Run | null>(null);
  const [archivePending, setArchivePending] = useState(false);
  const [archiveError, setArchiveError] = useState<unknown>(null);

  const historyRequestRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedQuery(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const taskQuery = useMemo<{
    archived: boolean;
    page: number;
    size: number;
    status?: RunStatus;
    request_no?: string;
  }>(
    () => ({
      archived,
      page,
      size: PAGE_SIZE,
      status: statusFilter || undefined,
      request_no: appliedQuery || undefined,
    }),
    [archived, page, statusFilter, appliedQuery],
  );

  const load = useCallback(
    async (signal: AbortSignal, silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
        setData(null);
      }
      try {
        const tasksPromise = api.listTasks(taskQuery, signal);
        const filesPromise = Promise.all([
          api.listFiles({ archived: false, page: 1, size: 100 }, signal).catch(() => ({ items: [] as FileInfo[], total: 0 })),
          api.listFiles({ archived: true, page: 1, size: 100 }, signal).catch(() => ({ items: [] as FileInfo[], total: 0 })),
        ]);
        const [tasks, filePages] = await Promise.all([tasksPromise, filesPromise]);
        if (signal.aborted) return;
        setData(tasks);
        const map: Record<string, FileInfo> = {};
        for (const filePage of filePages) {
          for (const file of filePage.items) map[file.file_id] = file;
        }
        setFileMap(map);
      } catch (err) {
        if (signal.aborted || isAbortError(err)) return;
        if (!silent) setError(err);
      } finally {
        if (!signal.aborted && !silent) setLoading(false);
      }
    },
    [taskQuery],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, reloadTick]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const hasActive = Boolean(data?.items.some((run) => isActiveStatus(run.status)));

  useEffect(() => {
    if (!hasActive) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      api
        .listTasks(taskQuery, controller.signal)
        .then((result) => {
          if (!cancelled) setData(result);
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [hasActive, taskQuery]);

  const switchTab = (next: boolean) => {
    setArchived(next);
    setPage(1);
    setQuery("");
    setAppliedQuery("");
    setStatusFilter("");
    setData(null);
    setLoading(true);
    setError(null);
  };

  const resetFilters = () => {
    setQuery("");
    setAppliedQuery("");
    setStatusFilter("");
    setPage(1);
  };

  const fileInfo = (run: Run): FileInfo | undefined => fileMap[run.file_id];

  const hasFilters = Boolean(query.trim() || statusFilter);

  const openProgress = (run: Run) => {
    navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}`);
  };

  const openResult = (run: Run, revNo?: number | null) => {
    const revision = revNo ?? run.rev_no;
    if (revision === null || revision === undefined) {
      openProgress(run);
      return;
    }
    navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${revision}`);
  };

  const openHistory = async (run: Run) => {
    const requestId = ++historyRequestRef.current;
    setHistoryTask(run);
    setHistoryRuns([]);
    setHistoryRevisions({});
    setHistoryError(null);
    setHistoryLoading(true);
    try {
      const pageData = await api.listTaskRuns(run.task_id, { page: 1, size: 100 });
      if (requestId !== historyRequestRef.current) return;
      setHistoryRuns(pageData.items);
      const revisionPairs = await Promise.all(
        pageData.items.map(async (item) => {
          if (item.rev_no === null && !isTerminalSuccess(item.status)) return [item.request_no, []] as const;
          try {
            const result = await api.listRevisions(item.request_no, { page: 1, size: 100 });
            return [item.request_no, result.items] as const;
          } catch {
            return [item.request_no, []] as const;
          }
        }),
      );
      if (requestId !== historyRequestRef.current) return;
      setHistoryRevisions(Object.fromEntries(revisionPairs));
    } catch (err) {
      if (requestId !== historyRequestRef.current) return;
      if (!isAbortError(err)) setHistoryError(err);
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  };

  const rerunDisabledReason = (run: Run): string | undefined => {
    if (run.archived || archived) return "请先恢复归档记录";
    if (isActiveStatus(run.status)) return "任务运行中，完成后可重新解析";
    return undefined;
  };

  const askRerun = (run: Run) => {
    const blocked = rerunDisabledReason(run);
    if (blocked) {
      toast(`${blocked}，暂不能重新解析。`, "warn");
      return;
    }
    const params = new URLSearchParams({ file: run.file_id, task: run.task_id });
    navigate(`/new?${params.toString()}`);
  };

  const askArchive = (run: Run) => {
    if (!archived && isActiveStatus(run.status)) {
      toast("存在运行中任务，请等待完成后再归档。", "warn");
      return;
    }
    setArchiveError(null);
    setArchiveTarget(run);
  };

  const handleArchive = async () => {
    if (!archiveTarget) return;
    setArchivePending(true);
    setArchiveError(null);
    try {
      const nextState = !archived;
      await api.archiveTask(archiveTarget.task_id, nextState);
      toast(nextState ? "任务已归档。" : "任务已恢复。", "ok");
      setArchiveTarget(null);
      if (historyTask?.task_id === archiveTarget.task_id) setHistoryTask(null);
      reload();
    } catch (err) {
      setArchiveError(err);
    } finally {
      setArchivePending(false);
    }
  };

  const renderTable = () => {
    if (loading && !data) return <LoadingBlock text="正在加载解析任务…" />;
    if (error) return <ErrorBlock error={error} onRetry={reload} />;
    if (!data) return null;

    if (data.items.length === 0) {
      if (hasFilters) {
        return (
          <div className="empty muted">
            <p>没有符合筛选条件的任务。</p>
            <Button type="button" variant="outline" onClick={resetFilters}>
              重置筛选
            </Button>
          </div>
        );
      }
      return (
        <div className="empty muted">
          <p>{archived ? "归档区暂无任务。" : "还没有解析任务。"}</p>
          {!archived && (
            <Button type="button" onClick={() => navigate("/new")}>
              <PlusIcon />
              新建解析
            </Button>
          )}
        </div>
      );
    }

    return (
      <div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>文档名称</TableHead>
              <TableHead>任务号</TableHead>
              <TableHead>请求编号</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>版本 / 进度</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((run) => {
              const file = fileInfo(run);
              const ext = file ? fileExtension(file.file_name) : "DOC";
              const active = isActiveStatus(run.status);
              const canView = isTerminalSuccess(run.status) && run.rev_no !== null;
              return (
                <TableRow key={`${run.task_id}-${run.request_no}`}>
                  <TableCell>
                    <span className="file">
                      <span className={`ext ${ext === "PDF" ? "pdf" : ext === "CSV" ? "csv" : ""}`}>{ext.slice(0, 4)}</span>
                      <span>
                        <b title={file?.file_name}>{file?.file_name || `文档 #${run.file_id}`}</b>
                        {file && (
                          <>
                            <br />
                            <small>{formatBytes(file.size_bytes)}</small>
                          </>
                        )}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>#{run.task_id}</TableCell>
                  <TableCell>{run.request_no}</TableCell>
                  <TableCell>
                    <RunStatusTag status={run.status} />
                    {run.status === "FAILED" && run.error_code && (
                      <>
                        <br />
                        <small className="bad" title={errorCodeDescription(run.error_code)}>
                          {run.error_code}
                        </small>
                      </>
                    )}
                  </TableCell>
                  <TableCell>
                    {active ? (
                      <>
                        <span>{run.progress}%</span>
                        <Progress value={run.progress} className="mt-1.5 h-1 w-[90px]" aria-label="解析进度" />
                      </>
                    ) : run.status === "FAILED" ? (
                      "—"
                    ) : (
                      `v${run.rev_no ?? "—"}`
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="rowActions">
                      {canView ? (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto px-1.5 py-0.5 font-semibold"
                          onClick={() => openResult(run)}
                        >
                          查看结果
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto px-1.5 py-0.5 font-semibold"
                          onClick={() => openProgress(run)}
                        >
                          {run.status === "FAILED" ? "查看原因" : "查看进度"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto px-1.5 py-0.5"
                        onClick={() => void openHistory(run)}
                      >
                        历史
                      </Button>
                      {!archived && (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto px-1.5 py-0.5"
                          disabled={Boolean(rerunDisabledReason(run))}
                          title={rerunDisabledReason(run)}
                          onClick={() => askRerun(run)}
                        >
                          重新解析
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto px-1.5 py-0.5"
                        onClick={() => askArchive(run)}
                      >
                        {archived ? "恢复" : "归档"}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="listFoot">
          <small className="muted">
            当前显示 {data.items.length} 条{hasFilters ? `（按条件筛选，共 ${data.total} 条）` : `，共 ${data.total} 条`}
          </small>
        </div>
        <Pagination page={page} total={data.total} size={PAGE_SIZE} onChange={setPage} />
      </div>
    );
  };

  return (
    <Content>
      <PageIntro
        title="解析任务"
        subtitle="查看任务状态与历史版本，重新解析或归档任务。"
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
            aria-label="按请求编号查询"
            placeholder="输入请求编号"
            className="w-64"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select
            value={statusFilter || "ALL"}
            onValueChange={(value) => {
              setStatusFilter(value === "ALL" ? "" : (value as RunStatus));
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="按状态筛选" className="w-[140px]">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value || "ALL"} value={option.value || "ALL"}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" disabled={!hasFilters} onClick={resetFilters}>
            重置
          </Button>
          <small className="end muted">
            {hasActive ? "自动刷新中 · " : ""}共 {data ? data.total : "—"} 条
          </small>
        </div>
        {renderTable()}
      </Card>

      <Dialog
        open={historyTask !== null}
        title={historyTask ? `运行历史 · 任务 #${historyTask.task_id}` : "运行历史"}
        onClose={() => setHistoryTask(null)}
        wide
        footer={
          historyTask ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button type="button" variant="outline" onClick={() => setHistoryTask(null)}>
                关闭
              </Button>
              {!archived && (
                <Button
                  type="button"
                  className="ml-auto"
                  disabled={Boolean(rerunDisabledReason(historyTask))}
                  title={rerunDisabledReason(historyTask)}
                  onClick={() => askRerun(historyTask)}
                >
                  重新解析
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {historyLoading && <LoadingBlock text="正在加载运行历史…" />}
        {historyError !== null && !historyLoading && (
          <ErrorBlock error={historyError} onRetry={() => historyTask && void openHistory(historyTask)} />
        )}
        {!historyLoading && historyError === null && historyRuns.length === 0 && (
          <p className="empty muted">该任务暂无运行记录。</p>
        )}
        {historyRuns.map((run) => {
          const revisions = historyRevisions[run.request_no] || [];
          return (
            <div className="historyRun" key={run.request_no}>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <b>{run.request_no}</b>
                <RunStatusTag status={run.status} />
              </div>
              <div className="entry flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <small>
                    {run.rev_no !== null ? `当前版本 v${run.rev_no}` : "尚未发布版本"}
                    {run.error_code ? ` · ${run.error_code}` : ""}
                  </small>
                </div>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-1.5 py-0.5"
                  onClick={() => openProgress(run)}
                >
                  任务详情
                </Button>
              </div>
              {revisions.length > 0 ? (
                <div className="versionList">
                  {revisions.map((revision) => (
                    <div className="entry flex flex-wrap items-center justify-between gap-2.5" key={revision.rev_no}>
                      <div>
                        <b>
                          v{revision.rev_no}
                          {run.rev_no === revision.rev_no ? " · 当前" : ""}
                        </b>
                        <br />
                        <small>
                          {formatDateTime(revision.published_at)}
                          {revision.restored_from !== null ? ` · 恢复自 v${revision.restored_from}` : ""}
                        </small>
                      </div>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto px-1.5 py-0.5"
                        onClick={() => openResult(run, revision.rev_no)}
                      >
                        查看
                      </Button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">
                  {run.rev_no !== null ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-1.5 py-0.5"
                      onClick={() => openResult(run)}
                    >
                      查看结果 v{run.rev_no}
                    </Button>
                  ) : (
                    "暂无已发布版本"
                  )}
                </p>
              )}
            </div>
          );
        })}
      </Dialog>

      <ConfirmDialog
        open={archiveTarget !== null}
        title={archived ? "恢复任务" : "归档任务"}
        message={
          archived ? (
            <>恢复后，该任务将回到使用中列表，可继续查看、重新解析或归档。</>
          ) : (
            <>归档后，该任务将从使用中列表移出；原件与历史记录仍会保留。</>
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