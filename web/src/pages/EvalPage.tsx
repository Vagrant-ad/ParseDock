import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, describeError, isAbortError } from "../api/client";
import {
  Content,
  ErrorBlock,
  EvalStatusTag,
  InlineError,
  LoadingBlock,
  Notice,
  PageIntro,
  Tag,
} from "../components/Common";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRouter } from "../router";
import type {
  CaseVerdict,
  EvalOptions,
  EvalRun,
  Evaluation,
  Plan,
  PlanInput,
} from "../types/api";
import {
  EVAL_STATUS_LABELS,
  formatEvidence,
  formatJson,
  formatMetricDelta,
  formatMetricValue,
  metricCodeLabel,
  metricDeltaDirection,
  saveText,
} from "../utils/format";
import { cn } from "@/lib/utils";

const VERDICT_META: Record<CaseVerdict, { label: string; tone: "" | "ok" | "warn" | "fail" | "info" }> = {
  PASS: { label: "通过", tone: "ok" },
  FAIL: { label: "不通过", tone: "fail" },
  ERROR: { label: "执行异常", tone: "warn" },
  PENDING: { label: "待定", tone: "info" },
};

function emptyPlanForm(options: EvalOptions | null): PlanInput {
  return {
    dataset_ver: options?.dataset_ver[0] || "",
    metric_ver: options?.metric_ver[0] || "",
    script_ver: options?.script_ver[0] || "",
    policy_id: options?.policy_id[0] || "",
  };
}

function isEvalActive(status: string): boolean {
  return status === "QUEUED" || status === "RUNNING";
}

export function EvalPage() {
  const { toast } = useToast();
  const [options, setOptions] = useState<EvalOptions | null>(null);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<unknown>(null);
  const [initTick, setInitTick] = useState(0);

  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [runs, setRuns] = useState<EvalRun[] | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState<unknown>(null);
  const [runsTick, setRunsTick] = useState(0);

  const [parserVer, setParserVer] = useState("");
  const [baselineId, setBaselineId] = useState("");
  const [startPending, setStartPending] = useState(false);
  const [startError, setStartError] = useState<unknown>(null);

  const [selectedRunId, setSelectedRunId] = useState("");
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalError, setEvalError] = useState<unknown>(null);
  const [evalTick, setEvalTick] = useState(0);

  const [newPlanOpen, setNewPlanOpen] = useState(false);
  const [planForm, setPlanForm] = useState<PlanInput>(() => emptyPlanForm(null));
  const [planPending, setPlanPending] = useState(false);
  const [planError, setPlanError] = useState<unknown>(null);
  const [planFormError, setPlanFormError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setInitLoading(true);
    setInitError(null);
    Promise.all([
      api.getEvalOptions(controller.signal),
      api.listPlans({ page: 1, size: 100 }, controller.signal),
    ])
      .then(([evalOptions, planPage]) => {
        if (controller.signal.aborted) return;
        setOptions(evalOptions);
        setPlans(planPage.items);
        setParserVer((prev) => (prev && evalOptions.parser_ver.includes(prev) ? prev : evalOptions.parser_ver[evalOptions.parser_ver.length - 1] || ""));
        setSelectedPlanId((prev) => {
          if (prev && planPage.items.some((plan) => plan.plan_id === prev)) return prev;
          return planPage.items[0]?.plan_id || "";
        });
        setInitLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setInitError(err);
        setInitLoading(false);
      });
    return () => controller.abort();
  }, [initTick]);

  const reloadInit = () => setInitTick((tick) => tick + 1);

  useEffect(() => {
    if (!selectedPlanId) {
      setRuns([]);
      setRunsLoading(false);
      setRunsError(null);
      return;
    }
    const controller = new AbortController();
    setRunsLoading(true);
    setRunsError(null);
    api
      .listPlanRuns(selectedPlanId, { page: 1, size: 100 }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setRuns(page.items);
        setRunsLoading(false);
        const doneRuns = page.items.filter((run) => run.status === "DONE");
        setBaselineId((prev) => (prev && doneRuns.some((run) => run.run_id === prev) ? prev : doneRuns[0]?.run_id || ""));
        setSelectedRunId((prev) => {
          if (prev) return prev;
          return page.items.length > 0 ? page.items[page.items.length - 1].run_id : "";
        });
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setRunsError(err);
        setRunsLoading(false);
      });
    return () => controller.abort();
  }, [selectedPlanId, runsTick]);

  useEffect(() => {
    if (!selectedRunId) {
      setEvaluation(null);
      setEvalLoading(false);
      setEvalError(null);
      return;
    }
    const controller = new AbortController();
    setEvaluation(null);
    setEvalLoading(true);
    setEvalError(null);
    api
      .getEvaluation(selectedRunId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setEvaluation(data);
        setEvalLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setEvalError(err);
        setEvalLoading(false);
      });
    return () => controller.abort();
  }, [selectedRunId, evalTick]);

  const evalActive = evaluation ? isEvalActive(evaluation.status) : false;

  useEffect(() => {
    if (!evalActive || !selectedRunId) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      api
        .getEvaluation(selectedRunId, controller.signal)
        .then((data) => {
          if (cancelled) return;
          setEvaluation(data);
          if (!isEvalActive(data.status)) {
            setRuns((prev) => prev?.map((run) => (run.run_id === data.run_id ? { ...run, status: data.status } : run)) || prev);
          }
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [evalActive, selectedRunId]);

  const selectedPlan = plans?.find((plan) => plan.plan_id === selectedPlanId) || null;

  const switchPlan = (planId: string) => {
    if (planId === selectedPlanId) return;
    setSelectedPlanId(planId);
    setRuns(null);
    setSelectedRunId("");
    setBaselineId("");
    setEvaluation(null);
    setEvalError(null);
    setStartError(null);
  };

  const openNewPlan = () => {
    setPlanForm(emptyPlanForm(options));
    setPlanError(null);
    setPlanFormError(null);
    setNewPlanOpen(true);
  };

  const handleCreatePlan = async () => {
    setPlanFormError(null);
    setPlanError(null);
    if (!planForm.dataset_ver || !planForm.metric_ver || !planForm.script_ver || !planForm.policy_id) {
      setPlanFormError("请完整选择样本集、指标口径、脚本版本与策略。");
      return;
    }
    setPlanPending(true);
    try {
      const created = await api.createPlan(planForm);
      toast("评测方案已保存并锁定。", "ok");
      setNewPlanOpen(false);
      setPlans((prev) => [...(prev || []), created]);
      setSelectedPlanId(created.plan_id);
      setRuns(null);
      setSelectedRunId("");
      setBaselineId("");
      setEvaluation(null);
      setStartError(null);
    } catch (err) {
      setPlanError(err);
    } finally {
      setPlanPending(false);
    }
  };

  const handleStart = async () => {
    if (!selectedPlanId) return;
    setStartError(null);
    if (!parserVer) {
      setStartError(new Error("请选择待测解析器版本。"));
      return;
    }
    setStartPending(true);
    try {
      const created = await api.startEvaluation(selectedPlanId, {
        parser_ver: parserVer,
        baseline_id: baselineId || null,
      });
      toast(`评测 #${created.run_id} 已提交。`, "ok");
      setSelectedRunId(created.run_id);
      setRuns((prev) => [...(prev || []).filter((run) => run.run_id !== created.run_id), created]);
      setRunsTick((tick) => tick + 1);
    } catch (err) {
      setStartError(err);
    } finally {
      setStartPending(false);
    }
  };

  const handleExport = () => {
    if (!evaluation) return;
    const payload = { plan: selectedPlan, evaluation, runs: runs || [] };
    saveText(`evaluation-${evaluation.plan_id}-${evaluation.run_id}.json`, formatJson(payload));
    toast("评测记录已导出。", "ok");
  };

  if (initLoading && !options) {
    return (
      <Content>
        <PageIntro title="回归评测" subtitle="锁定样本、指标和运行环境，比较解析器版本。" />
        <Card>
          <LoadingBlock text="正在加载评测配置…" />
        </Card>
      </Content>
    );
  }

  if (initError && !options) {
    return (
      <Content>
        <PageIntro title="回归评测" subtitle="锁定样本、指标和运行环境，比较解析器版本。" />
        <Card>
          <ErrorBlock error={initError} onRetry={reloadInit} />
        </Card>
      </Content>
    );
  }

  const doneRuns = (runs || []).filter((run) => run.status === "DONE");

  return (
    <Content>
      <PageIntro
        title="回归评测"
        subtitle="锁定样本、指标和运行环境，比较解析器版本。"
        actions={
          <Button type="button" onClick={openNewPlan} disabled={!options}>
            <PlusIcon aria-hidden="true" />
            新建方案
          </Button>
        }
      />

      {plans && plans.length === 0 && (
        <Card>
          <div className="empty muted">
            <p>还没有评测方案。新建方案后锁定样本、指标、脚本与策略，再运行评测。</p>
            <Button type="button" onClick={openNewPlan} disabled={!options}>
              新建方案
            </Button>
          </div>
        </Card>
      )}

      {selectedPlan && (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2>评测条件</h2>
              <Select value={selectedPlanId} onValueChange={(value) => switchPlan(value)}>
                <SelectTrigger aria-label="切换方案" className="w-[260px] max-w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(plans || []).map((plan) => (
                    <SelectItem key={plan.plan_id} value={plan.plan_id}>
                      方案 #{plan.plan_id} · {plan.dataset_ver}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>
                  {selectedPlan.metric_ver}　<Tag tone="info">已锁定</Tag>
                </b>
                <br />
                <small>
                  样本集 {selectedPlan.dataset_ver}　/　评测脚本 {selectedPlan.script_ver}　/　策略 v{selectedPlan.policy_id}
                </small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0">
                <b>运行环境</b>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {Object.entries(selectedPlan.environment || {}).length > 0 ? (
                    Object.entries(selectedPlan.environment).map(([key, value]) => (
                      <span
                        key={key}
                        className="rounded-md border border-border bg-table-header px-2 py-0.5 font-mono text-xs text-foreground"
                      >
                        <span className="text-muted-foreground">{key}:</span>{" "}
                        {typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}
                      </span>
                    ))
                  ) : (
                    <small className="muted">—</small>
                  )}
                </div>
              </div>
            </div>
            <div className="evalRunBar">
              <span>待测解析器</span>
              <Select
                value={parserVer || "NONE"}
                disabled={startPending}
                onValueChange={(value) => {
                  if (value !== "NONE") setParserVer(value);
                }}
              >
                <SelectTrigger aria-label="待测解析器" className="w-[210px] max-w-full">
                  <SelectValue placeholder="暂无可用版本" />
                </SelectTrigger>
                <SelectContent>
                  {(options?.parser_ver || []).length === 0 && (
                    <SelectItem value="NONE" disabled>
                      暂无可用版本
                    </SelectItem>
                  )}
                  {(options?.parser_ver || []).map((version) => (
                    <SelectItem key={version} value={version}>
                      {version}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span>基线</span>
              <Select
                value={baselineId || "NONE"}
                disabled={startPending}
                onValueChange={(value) => setBaselineId(value === "NONE" ? "" : value)}
              >
                <SelectTrigger aria-label="基线" className="w-[260px] max-w-full">
                  <SelectValue placeholder="首次运行（无基线）" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NONE">首次运行（无基线）</SelectItem>
                  {doneRuns.map((run) => (
                    <SelectItem key={run.run_id} value={run.run_id}>
                      #{run.run_id} · 解析器 {run.parser_ver}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                loading={startPending}
                disabled={startPending || !parserVer}
                onClick={() => void handleStart()}
              >
                {runs && runs.length > 0 ? "按条件复跑" : "开始评测"}
              </Button>
              <small className="muted">方案保存后条件不可修改；复跑沿用已锁定条件。</small>
            </div>
            {startError !== null && <InlineError error={startError} />}
          </Card>

          <Card className="mt-[18px]">
            {runsLoading && !runs ? (
              <LoadingBlock text="正在加载评测记录…" />
            ) : runsError && !runs ? (
              <ErrorBlock error={runsError} onRetry={() => setRunsTick((tick) => tick + 1)} />
            ) : !runs || runs.length === 0 ? (
              <p className="empty muted">方案已锁定，运行后在这里查看指标。</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <h2>版本对照</h2>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Select
                      value={selectedRunId || "NONE"}
                      onValueChange={(value) => {
                        if (value !== "NONE") setSelectedRunId(value);
                      }}
                    >
                      <SelectTrigger aria-label="当前运行" size="sm" className="w-[320px] max-w-full">
                        <SelectValue placeholder="请选择运行" />
                      </SelectTrigger>
                      <SelectContent>
                        {!selectedRunId && (
                          <SelectItem value="NONE" disabled>
                            请选择运行
                          </SelectItem>
                        )}
                        {runs.map((run) => (
                          <SelectItem key={run.run_id} value={run.run_id}>
                            #{run.run_id} · 解析器 {run.parser_ver} · {EVAL_STATUS_LABELS[run.status]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {evaluation && <EvalStatusTag status={evaluation.status} />}
                  </div>
                </div>

                {evalLoading && !evaluation && <LoadingBlock text="正在加载评测结果…" />}
                {evalError !== null && !evalLoading && (
                  <ErrorBlock error={evalError} onRetry={() => setEvalTick((tick) => tick + 1)} />
                )}
                {evaluation && (
                  <EvaluationView evaluation={evaluation} runs={runs} onExport={handleExport} />
                )}
              </>
            )}
          </Card>
        </>
      )}

      <Dialog
        open={newPlanOpen}
        title="新建评测方案"
        onClose={() => {
          if (!planPending) setNewPlanOpen(false);
        }}
        footer={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="outline" disabled={planPending} onClick={() => setNewPlanOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              className="ml-auto"
              loading={planPending}
              disabled={planPending}
              onClick={() => void handleCreatePlan()}
            >
              保存并锁定
            </Button>
          </div>
        }
      >
        {planFormError && (
          <Notice tone="fail" role="alert" className="my-3">
            {planFormError}
          </Notice>
        )}
        {planError !== null && <InlineError error={planError} />}
        <Label className="my-4 flex flex-col items-stretch gap-1.5">
          样本集
          <Select
            value={planForm.dataset_ver || "NONE"}
            disabled={planPending}
            onValueChange={(value) =>
              setPlanForm((prev) => ({ ...prev, dataset_ver: value === "NONE" ? "" : value }))
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="暂无可用样本集" />
            </SelectTrigger>
            <SelectContent>
              {(options?.dataset_ver || []).length === 0 && (
                <SelectItem value="NONE" disabled>
                  暂无可用样本集
                </SelectItem>
              )}
              {(options?.dataset_ver || []).map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Label>
        <Label className="my-4 flex flex-col items-stretch gap-1.5">
          指标口径
          <Select
            value={planForm.metric_ver || "NONE"}
            disabled={planPending}
            onValueChange={(value) =>
              setPlanForm((prev) => ({ ...prev, metric_ver: value === "NONE" ? "" : value }))
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="暂无可用指标口径" />
            </SelectTrigger>
            <SelectContent>
              {(options?.metric_ver || []).length === 0 && (
                <SelectItem value="NONE" disabled>
                  暂无可用指标口径
                </SelectItem>
              )}
              {(options?.metric_ver || []).map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Label>
        <Label className="my-4 flex flex-col items-stretch gap-1.5">
          脚本版本
          <Select
            value={planForm.script_ver || "NONE"}
            disabled={planPending}
            onValueChange={(value) =>
              setPlanForm((prev) => ({ ...prev, script_ver: value === "NONE" ? "" : value }))
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="暂无可用脚本版本" />
            </SelectTrigger>
            <SelectContent>
              {(options?.script_ver || []).length === 0 && (
                <SelectItem value="NONE" disabled>
                  暂无可用脚本版本
                </SelectItem>
              )}
              {(options?.script_ver || []).map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Label>
        <Label className="my-4 flex flex-col items-stretch gap-1.5">
          策略版本
          <Select
            value={planForm.policy_id || "NONE"}
            disabled={planPending}
            onValueChange={(value) =>
              setPlanForm((prev) => ({ ...prev, policy_id: value === "NONE" ? "" : value }))
            }
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="暂无可用策略" />
            </SelectTrigger>
            <SelectContent>
              {(options?.policy_id || []).length === 0 && (
                <SelectItem value="NONE" disabled>
                  暂无可用策略
                </SelectItem>
              )}
              {(options?.policy_id || []).map((value) => (
                <SelectItem key={value} value={value}>
                  策略 v{value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Label>
        <p className="muted">保存后锁定样本、指标、脚本、策略与本机环境。修改条件需新建方案。</p>
      </Dialog>
    </Content>
  );
}

function EvaluationView({
  evaluation,
  runs,
  onExport,
}: {
  evaluation: Evaluation;
  runs: EvalRun[];
  onExport: () => void;
}) {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const [openingCase, setOpeningCase] = useState<string | null>(null);
  const baselineRun = evaluation.baseline_id
    ? runs.find((run) => run.run_id === evaluation.baseline_id)
    : undefined;
  const active = isEvalActive(evaluation.status);

  const openCaseResult = async (requestNo: string, revNo: number) => {
    setOpeningCase(requestNo);
    try {
      const run = await api.getRun(requestNo, undefined, { skipForbiddenEvent: true });
      navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(requestNo)}/revisions/${revNo}`);
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setOpeningCase(null);
    }
  };

  return (
    <>
      <div className="entry flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <b>
            评测 #{evaluation.run_id} · 解析器 {evaluation.parser_ver}
          </b>
          <br />
          <small>
            {evaluation.baseline_id
              ? `基线 #${evaluation.baseline_id}${baselineRun ? ` · 解析器 ${baselineRun.parser_ver}` : ""}`
              : "首次运行，暂无基线"}
          </small>
        </div>
        <Button type="button" variant="outline" onClick={onExport}>
          导出评测记录
        </Button>
      </div>

      {evaluation.status === "FAILED" && (
        <Notice tone="fail" role="alert">
          <b>评测失败</b>
          <p>{evaluation.failure_reason || "未提供失败原因。"}</p>
        </Notice>
      )}
      {active && (
        <Notice tone="info" role="status">
          评测运行中，每 2 秒刷新一次，结束后停止轮询。
        </Notice>
      )}
      {active && evaluation.metrics.length === 0 && (
        <p className="empty muted">评测尚未完成，完成后在这里显示指标与样例。</p>
      )}

      {evaluation.metrics.length > 0 && (
        <>
          <Notice tone="info">
            {evaluation.baseline_id
              ? `当前解析器 ${evaluation.parser_ver} 与基线 #${evaluation.baseline_id} 的指标对照；差值按指标单元展示。`
              : "首次运行，暂无基线对照。"}
          </Notice>
          <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>指标</TableHead>
                  <TableHead>当前值</TableHead>
                  <TableHead>较基线</TableHead>
                  <TableHead>样本数</TableHead>
                  <TableHead>计算说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {evaluation.metrics.map((metric) => {
                  const label = metricCodeLabel(metric.metric_code);
                  const dir = evaluation.baseline_id
                    ? metricDeltaDirection(metric.metric_code, metric.delta, metric.unit_code)
                    : "neutral";
                  return (
                    <TableRow key={metric.metric_code}>
                      <TableCell>
                        <div className="font-medium text-foreground">{label}</div>
                        {label !== metric.metric_code && (
                          <small className="font-mono text-[11px] text-muted-foreground">{metric.metric_code}</small>
                        )}
                      </TableCell>
                      <TableCell>
                        <b>{formatMetricValue(metric.metric_value, metric.unit_code)}</b>
                        {metric.metric_value === null && <small className="muted"> 缺测</small>}
                      </TableCell>
                      <TableCell>
                        {evaluation.baseline_id && metric.delta !== null ? (
                          <span
                            className={cn(
                              "font-medium",
                              dir === "better" && "text-success",
                              dir === "worse" && "text-destructive",
                            )}
                          >
                            {formatMetricDelta(metric.delta, metric.unit_code)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell>{metric.sample_count}</TableCell>
                      <TableCell>
                        <small title={formatJson(metric.evidence)}>{formatEvidence(metric.evidence)}</small>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      {evaluation.cases.length > 0 && (
        <>
          <h3 className="mt-5">样例与失败定位</h3>
          <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>样例</TableHead>
                  <TableHead>请求号 / 版本</TableHead>
                  <TableHead>判定</TableHead>
                  <TableHead>明细</TableHead>
                  <TableHead>定位</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {evaluation.cases.map((item) => {
                  const verdict = VERDICT_META[item.verdict];
                  return (
                    <TableRow key={item.case_code}>
                      <TableCell>{item.case_code}</TableCell>
                      <TableCell>
                        {item.request_no}
                        <br />
                        <small className="muted">{item.rev_no !== null ? `v${item.rev_no}` : "未发布版本"}</small>
                      </TableCell>
                      <TableCell>
                        <Tag tone={verdict.tone}>{verdict.label}</Tag>
                      </TableCell>
                      <TableCell>
                        {item.detail ? (
                          <details className="caseDetail">
                            <summary>{formatEvidence(item.detail).slice(0, 80)}</summary>
                            <pre>{formatJson(item.detail)}</pre>
                          </details>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="rowActions">
                          {item.rev_no !== null && (
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              className="h-auto px-1.5 py-0.5 font-semibold"
                              loading={openingCase === item.request_no}
                              onClick={() => void openCaseResult(item.request_no, item.rev_no!)}
                            >
                              查看结果
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="h-auto px-1.5 py-0.5"
                            onClick={() => navigate(`/trace/${encodeURIComponent(item.request_no)}`)}
                          >
                            查看步骤
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
      {!active && evaluation.status === "DONE" && evaluation.cases.length === 0 && (
        <p className="muted mt-4">本次评测没有返回样例记录。</p>
      )}
    </>
  );
}