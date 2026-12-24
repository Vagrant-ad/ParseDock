import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError, api, describeError, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  LoadingBlock,
  Notice,
  PageIntro,
  RunStatusTag,
  Tag,
} from "../components/Common";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRouter } from "../router";
import type { Diff, FileInfo, Page, Revision, Run, Step } from "../types/api";
import {
  RUN_STATUS_LABELS,
  errorCodeDescription,
  formatDateTime,
  formatDurationMs,
  formatValue,
  valuesEqual,
} from "../utils/format";

type RestoreTarget = { kind: "step"; step: Step } | { kind: "revision"; rev: Revision };

const OUTCOME_META: Record<Step["outcome"], { label: string; tone: "" | "ok" | "warn" | "fail" }> = {
  OK: { label: "成功", tone: "ok" },
  FAILED: { label: "失败", tone: "fail" },
  BLOCKED: { label: "已阻断", tone: "warn" },
};

const CALL_KIND_LABELS: Record<string, string> = {
  OCR_LOCAL: "本地 OCR",
  LLM_LOCAL: "本地大模型",
  EXTERNAL: "外部调用",
};

export function TracePage({ requestNo }: { requestNo?: string }) {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const [lookupValue, setLookupValue] = useState(requestNo || "");
  const [options, setOptions] = useState<Run[]>([]);
  const [fileMap, setFileMap] = useState<Record<string, FileInfo>>({});
  const autoNavigatedRef = useRef(false);

  const [run, setRun] = useState<Run | null>(null);
  const [steps, setSteps] = useState<Page<Step> | null>(null);
  const [revisions, setRevisions] = useState<Page<Revision> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [replayLoadingStep, setReplayLoadingStep] = useState<number | null>(null);
  const [replayDiff, setReplayDiff] = useState<Diff | null>(null);
  const [replayStep, setReplayStep] = useState<Step | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null);
  const [restorePending, setRestorePending] = useState(false);
  const [restoreError, setRestoreError] = useState<unknown>(null);
  const [stepFilter, setStepFilter] = useState<"ALL" | "ABNORMAL" | "CALLS">("ALL");

  useEffect(() => {
    setLookupValue(requestNo || "");
  }, [requestNo]);

  useEffect(() => {
    const controller = new AbortController();
    const loadOptions = async () => {
      try {
        const filePromise = Promise.all([
          api.listFiles({ archived: false, page: 1, size: 100 }, controller.signal).catch(() => ({ items: [] as FileInfo[], total: 0 })),
          api.listFiles({ archived: true, page: 1, size: 100 }, controller.signal).catch(() => ({ items: [] as FileInfo[], total: 0 })),
        ]);
        const [activeTasks, archivedTasks, filePages] = await Promise.all([
          api.listTasks({ archived: false, page: 1, size: 100 }, controller.signal),
          api.listTasks({ archived: true, page: 1, size: 100 }, controller.signal).catch(() => ({ items: [] as Run[], total: 0 })),
          filePromise,
        ]);
        if (controller.signal.aborted) return;
        const merged: Run[] = [];
        const seen = new Set<string>();
        for (const item of [...activeTasks.items, ...archivedTasks.items]) {
          if (seen.has(item.request_no)) continue;
          seen.add(item.request_no);
          merged.push(item);
        }
        setOptions(merged);
        const map: Record<string, FileInfo> = {};
        for (const filePage of filePages) {
          for (const file of filePage.items) map[file.file_id] = file;
        }
        setFileMap(map);
      } catch (err) {
        if (!isAbortError(err)) setOptions([]);
      }
    };
    void loadOptions();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (requestNo || autoNavigatedRef.current || options.length === 0) return;
    autoNavigatedRef.current = true;
    navigate(`/trace/${encodeURIComponent(options[0].request_no)}`, { replace: true });
  }, [requestNo, options, navigate]);

  useEffect(() => {
    if (!requestNo) {
      setRun(null);
      setSteps(null);
      setRevisions(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setRun(null);
    setSteps(null);
    setRevisions(null);
    Promise.all([
      api.getRun(requestNo, controller.signal, { skipForbiddenEvent: true }),
      api.listSteps(requestNo, { page: 1, size: 100 }, controller.signal),
      api.listRevisions(requestNo, { page: 1, size: 100 }, controller.signal),
    ])
      .then(([runData, stepData, revisionData]) => {
        if (controller.signal.aborted) return;
        setRun(runData);
        setSteps(stepData);
        setRevisions(revisionData);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [requestNo, reloadTick]);

  const active = run ? run.status === "QUEUED" || run.status === "RUNNING" : false;

  const refreshAll = useCallback(
    async (signal: AbortSignal, silent = true) => {
      if (!requestNo) return;
      try {
        const [runData, stepData, revisionData] = await Promise.all([
          api.getRun(requestNo, signal, { skipForbiddenEvent: true }),
          api.listSteps(requestNo, { page: 1, size: 100 }, signal),
          api.listRevisions(requestNo, { page: 1, size: 100 }, signal),
        ]);
        if (signal.aborted) return;
        setRun(runData);
        setSteps(stepData);
        setRevisions(revisionData);
        if (!silent) setError(null);
      } catch (err) {
        if (!silent && !isAbortError(err)) setError(err);
      }
    },
    [requestNo],
  );

  useEffect(() => {
    if (!active || !requestNo) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (cancelled) return;
      void refreshAll(controller.signal);
    }, 1000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, requestNo, refreshAll]);

  const reload = () => setReloadTick((tick) => tick + 1);

  const fileNameFor = (fileId: string) => fileMap[fileId]?.file_name || `文档 #${fileId}`;

  const handleLookup = (event: FormEvent) => {
    event.preventDefault();
    const value = lookupValue.trim();
    if (!value) {
      toast("请输入请求编号。", "warn");
      return;
    }
    navigate(`/trace/${encodeURIComponent(value)}`);
  };

  const openReplay = async (step: Step) => {
    if (!requestNo) return;
    setReplayLoadingStep(step.step_no);
    try {
      const diff = await api.replayStep(requestNo, step.step_no);
      setReplayStep(step);
      setReplayDiff(diff);
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setReplayLoadingStep(null);
    }
  };

  const stepRestoreDisabled = (step: Step): { disabled: boolean; title?: string } => {
    if (!run || run.rev_no === null) return { disabled: true, title: "当前没有可用版本" };
    if (!step.can_restore) return { disabled: true, title: "该步骤不支持恢复" };
    if (valuesEqual(step.before_value, step.after_value)) return { disabled: true, title: "该步骤无变化，无需恢复" };
    return { disabled: false };
  };

  const openRestoreStep = (step: Step) => {
    const info = stepRestoreDisabled(step);
    if (info.disabled) {
      toast(info.title || "当前不可恢复。", "warn");
      return;
    }
    setRestoreError(null);
    setReplayDiff(null);
    setRestoreTarget({ kind: "step", step });
  };

  const openRestoreRevision = (rev: Revision) => {
    if (!run || run.rev_no === null) return;
    if (rev.rev_no === run.rev_no) {
      toast("与当前版本相同，无需恢复。", "warn");
      return;
    }
    setRestoreError(null);
    setRestoreTarget({ kind: "revision", rev });
  };

  const handleRestore = async () => {
    if (!run || run.rev_no === null || !restoreTarget || !requestNo) return;
    setRestorePending(true);
    setRestoreError(null);
    try {
      const payload =
        restoreTarget.kind === "step"
          ? { expected_rev: run.rev_no, step_no: restoreTarget.step.step_no }
          : { expected_rev: run.rev_no, source_rev: restoreTarget.rev.rev_no };
      const updated = await api.restoreRun(requestNo, payload);
      setRun(updated);
      setRestoreTarget(null);
      toast(`已发布新版本 v${updated.rev_no ?? ""}。`, "ok");
      setReloadTick((tick) => tick + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setRestoreTarget(null);
        setRestoreError(null);
        toast("版本已变化，已重新加载，请重新核对。", "warn");
        setReloadTick((tick) => tick + 1);
      } else {
        setRestoreError(err);
      }
    } finally {
      setRestorePending(false);
    }
  };

  const optionRuns = useMemo(() => {
    if (!requestNo || options.some((item) => item.request_no === requestNo)) return options;
    return run ? [run, ...options] : options;
  }, [options, requestNo, run]);

  const restoreMessage = (() => {
    if (!run || run.rev_no === null || !restoreTarget) return "";
    if (restoreTarget.kind === "step") {
      return `将以当前版本 v${run.rev_no} 为基准，恢复到步骤 ${restoreTarget.step.step_no}（${restoreTarget.step.step_code}）之前的状态。重新校验后发布 v${run.rev_no + 1}，原件与旧版均保留。`;
    }
    return `将把版本 v${restoreTarget.rev.rev_no} 的内容恢复为新版本。重新校验后发布 v${run.rev_no + 1}，原件与旧版均保留。`;
  })();

  return (
    <Content>
      <PageIntro title="运行追溯" subtitle="按请求查看处理步骤、变更依据和历史快照。" />

      <Card className="flex-row flex-wrap items-center gap-2.5">
        <form className="flex flex-wrap items-center gap-2.5" onSubmit={handleLookup}>
          <Input
            aria-label="请求编号"
            placeholder="输入请求编号"
            className="w-64"
            value={lookupValue}
            onChange={(event) => setLookupValue(event.target.value)}
          />
          <Button type="submit">查询</Button>
        </form>
        <Select
          value={requestNo || "NONE"}
          onValueChange={(value) => {
            if (value !== "NONE") navigate(`/trace/${encodeURIComponent(value)}`);
          }}
        >
          <SelectTrigger aria-label="切换请求" className="w-[310px] max-w-full">
            <SelectValue placeholder="选择可访问的请求" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="NONE" disabled>
              选择可访问的请求
            </SelectItem>
            {optionRuns.map((item) => (
              <SelectItem key={item.request_no} value={item.request_no}>
                {item.request_no} · {RUN_STATUS_LABELS[item.status]} · {fileNameFor(item.file_id)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Card>

      {!requestNo && (
        <Card className="mt-[18px]">
          <p className="empty muted">输入请求编号，或从上方选择可访问的请求，开始查看加工记录。</p>
        </Card>
      )}

      {requestNo && loading && !run && (
        <Card className="mt-[18px]">
          <LoadingBlock text="正在加载运行追溯…" />
        </Card>
      )}

      {requestNo && error !== null && !loading && (
        <Card className="mt-[18px]">
          <ErrorBlock error={error} onRetry={reload} />
          <p className="muted mt-3">请核对请求编号，或确认当前账户是否有权访问该请求。</p>
        </Card>
      )}

      {requestNo && run && (
        <div className="mt-[18px] grid grid-cols-[minmax(0,1.45fr)_minmax(260px,1fr)] items-start gap-5 max-[1140px]:grid-cols-1">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2>加工记录</h2>
              <div className="flex flex-wrap items-center gap-2">
                {steps && steps.items.length > 0 && (
                  <div className="flex items-center gap-1" role="group" aria-label="筛选步骤">
                    {(
                      [
                        { key: "ALL", label: `全部 ${steps.items.length}` },
                        {
                          key: "ABNORMAL",
                          label: `异常/阻断 ${steps.items.filter((s) => s.outcome !== "OK").length}`,
                        },
                        {
                          key: "CALLS",
                          label: `模型/OCR ${steps.items.filter((s) => s.call_kind !== null).length}`,
                        },
                      ] as const
                    ).map((item) => (
                      <Button
                        key={item.key}
                        type="button"
                        variant={stepFilter === item.key ? "default" : "outline"}
                        size="xs"
                        className="h-7 px-2 text-xs"
                        aria-pressed={stepFilter === item.key}
                        onClick={() => setStepFilter(item.key)}
                      >
                        {item.label}
                      </Button>
                    ))}
                  </div>
                )}
                <RunStatusTag status={run.status} />
              </div>
            </div>
            {run.status === "FAILED" && (
              <Notice tone="fail">
                <b>终止原因　{run.error_code || "FAILED"}</b>
                <p>{errorCodeDescription(run.error_code)}</p>
              </Notice>
            )}
            <hr />
            {steps && steps.items.length > 0 ? (() => {
              const visibleSteps = steps.items.filter((step) => {
                if (stepFilter === "ABNORMAL") return step.outcome !== "OK";
                if (stepFilter === "CALLS") return step.call_kind !== null;
                return true;
              });
              if (visibleSteps.length === 0) {
                return (
                  <div className="empty muted">
                    <p>当前筛选条件下没有匹配的步骤。</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => setStepFilter("ALL")}>
                      查看全部步骤
                    </Button>
                  </div>
                );
              }
              return (
                <>
                  {visibleSteps.map((step) => {
                    const outcome = OUTCOME_META[step.outcome];
                    const restoreInfo = stepRestoreDisabled(step);
                    const duration = formatDurationMs(step.started_at, step.ended_at);
                    const hasValues = step.before_value !== null || step.after_value !== null;
                    return (
                      <div className="trail" key={`${step.step_no}-${step.attempt}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2.5">
                          <b>
                            {step.step_no}　{step.step_code}
                          </b>
                          <div className="flex flex-wrap items-center gap-2">
                            {duration && <Tag>{duration}</Tag>}
                            {step.call_kind && <Tag>{CALL_KIND_LABELS[step.call_kind] || step.call_kind}</Tag>}
                            <Tag tone={outcome.tone}>{outcome.label}</Tag>
                          </div>
                        </div>
                        <small className="muted">
                          第 {step.attempt} 次执行
                          {step.started_at ? ` · ${formatDateTime(step.started_at)}` : ""}
                          {step.ended_at ? ` → ${formatDateTime(step.ended_at)}` : ""}
                        </small>
                        <p className="muted">{step.reason || "—"}</p>
                        {hasValues && (
                          <div className="stepValues">
                            <div>
                              <small>原值</small>
                              <pre>{formatValue(step.before_value)}</pre>
                            </div>
                            <div>
                              <small>新值</small>
                              <pre>{formatValue(step.after_value)}</pre>
                            </div>
                          </div>
                        )}
                        <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            loading={replayLoadingStep === step.step_no}
                            onClick={() => void openReplay(step)}
                          >
                            回放步骤
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={restoreInfo.disabled}
                            title={restoreInfo.title}
                            onClick={() => openRestoreStep(step)}
                          >
                            恢复至步骤前
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                  {steps.total > steps.items.length && (
                    <small className="muted">共 {steps.total} 条步骤，当前仅显示前 {steps.items.length} 条。</small>
                  )}
                </>
              );
            })() : (
              <p className="empty muted">
                {run.status === "QUEUED" ? "等待调度，暂无加工记录。" : "暂无加工记录。"}
              </p>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2>运行信息</h2>
              {run.rev_no !== null && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    navigate(
                      `/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}`,
                    )
                  }
                >
                  打开当前结果
                </Button>
              )}
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>文档</b>
                <br />
                <small>{fileNameFor(run.file_id)}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>请求号</b>
                <br />
                <small>{run.request_no}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>任务号</b>
                <br />
                <small>#{run.task_id}</small>
              </div>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto px-1.5 py-0.5"
                onClick={() => navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}`)}
              >
                查看任务
              </Button>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>状态</b>
                <br />
                <small>
                  {run.status === "FAILED" && run.error_code ? `失败 · ${run.error_code}` : `${run.progress}%`}
                </small>
              </div>
            </div>
            <h3>历史版本</h3>
            {revisions && revisions.items.length > 0 ? (
              revisions.items.map((revision) => (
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
                  <div className="rowActions">
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-1.5 py-0.5"
                      onClick={() =>
                        navigate(
                          `/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${revision.rev_no}`,
                        )
                      }
                    >
                      查看
                    </Button>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-1.5 py-0.5"
                      disabled={run.rev_no === null || revision.rev_no === run.rev_no}
                      title={revision.rev_no === run.rev_no ? "与当前版本相同" : undefined}
                      onClick={() => openRestoreRevision(revision)}
                    >
                      恢复
                    </Button>
                  </div>
                </div>
              ))
            ) : (
              <>
                <p className="muted">无可用快照</p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}`)}
                >
                  查看任务
                </Button>
              </>
            )}
            <small className="muted">无变更或无快照时不可恢复。恢复会重新校验并发布新版本，原件与旧版均保留。</small>
          </Card>
        </div>
      )}

      <Dialog
        open={replayDiff !== null}
        title="步骤回放 · 只读"
        onClose={() => {
          setReplayDiff(null);
          setReplayStep(null);
        }}
        wide
        footer={
          replayStep ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setReplayDiff(null);
                  setReplayStep(null);
                }}
              >
                关闭
              </Button>
              <Button
                type="button"
                className="ml-auto"
                disabled={stepRestoreDisabled(replayStep).disabled}
                title={stepRestoreDisabled(replayStep).title}
                onClick={() => openRestoreStep(replayStep)}
              >
                恢复至步骤前
              </Button>
            </div>
          ) : undefined
        }
      >
        {replayDiff && (
          <>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>
                  步骤 {replayDiff.step_no}
                  {replayStep ? ` · ${replayStep.step_code}` : ""}
                </b>
                <br />
                <small>输入快照与按当前规则复算的结果对照</small>
              </div>
              <Tag tone={replayDiff.changed ? "warn" : "ok"}>{replayDiff.changed ? "有差异" : "一致"}</Tag>
            </div>
            <div className="diffGrid">
              <div>
                <small>原始输出</small>
                <pre>{formatValue(replayDiff.original)}</pre>
              </div>
              <div>
                <small>复算结果</small>
                <pre>{formatValue(replayDiff.replayed)}</pre>
              </div>
            </div>
            <Notice tone="info">回放未修改当前结果。</Notice>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={restoreTarget !== null}
        title="确认恢复"
        message={restoreMessage}
        confirmLabel="确认恢复"
        pending={restorePending}
        error={restoreError}
        onCancel={() => {
          if (!restorePending) {
            setRestoreTarget(null);
            setRestoreError(null);
          }
        }}
        onConfirm={() => void handleRestore()}
      />
    </Content>
  );
}