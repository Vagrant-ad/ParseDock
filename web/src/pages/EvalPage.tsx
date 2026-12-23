import { useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  Content,
  ErrorBlock,
  EvalStatusTag,
  InlineError,
  LoadingBlock,
  PageIntro,
  Tag,
} from "../components/Common";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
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
  saveText,
} from "../utils/format";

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
        <div className="card">
          <LoadingBlock text="正在加载评测配置…" />
        </div>
      </Content>
    );
  }

  if (initError && !options) {
    return (
      <Content>
        <PageIntro title="回归评测" subtitle="锁定样本、指标和运行环境，比较解析器版本。" />
        <div className="card">
          <ErrorBlock error={initError} onRetry={reloadInit} />
        </div>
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
          <button type="button" className="primary" onClick={openNewPlan} disabled={!options}>
            <span aria-hidden="true">＋</span>
            新建方案
          </button>
        }
      />

      {plans && plans.length === 0 && (
        <div className="card">
          <div className="empty muted">
            <p>还没有评测方案。新建方案后锁定样本、指标、脚本与策略，再运行评测。</p>
            <button type="button" className="primary" onClick={openNewPlan} disabled={!options}>
              新建方案
            </button>
          </div>
        </div>
      )}

      {selectedPlan && (
        <>
          <div className="card">
            <div className="flex between">
              <h2>评测条件</h2>
              <select aria-label="切换方案" value={selectedPlanId} onChange={(event) => switchPlan(event.target.value)}>
                {(plans || []).map((plan) => (
                  <option key={plan.plan_id} value={plan.plan_id}>
                    方案 #{plan.plan_id} · {plan.dataset_ver}
                  </option>
                ))}
              </select>
            </div>
            <div className="entry flex between">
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
            <div className="entry flex between">
              <div>
                <b>运行环境</b>
                <br />
                <small>{formatEvidence(selectedPlan.environment)}</small>
              </div>
            </div>
            <div className="evalRunBar">
              <span>待测解析器</span>
              <select
                aria-label="待测解析器"
                value={parserVer}
                onChange={(event) => setParserVer(event.target.value)}
                disabled={startPending}
              >
                {(options?.parser_ver || []).length === 0 && <option value="">暂无可用版本</option>}
                {(options?.parser_ver || []).map((version) => (
                  <option key={version} value={version}>
                    {version}
                  </option>
                ))}
              </select>
              <span>基线</span>
              <select
                aria-label="基线"
                value={baselineId}
                onChange={(event) => setBaselineId(event.target.value)}
                disabled={startPending}
              >
                <option value="">首次运行（无基线）</option>
                {doneRuns.map((run) => (
                  <option key={run.run_id} value={run.run_id}>
                    #{run.run_id} · 解析器 {run.parser_ver}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="primary"
                disabled={startPending || !parserVer}
                onClick={() => void handleStart()}
              >
                {startPending ? "提交中…" : runs && runs.length > 0 ? "按条件复跑" : "开始评测"}
              </button>
              <small className="muted">方案保存后条件不可修改；复跑沿用已锁定条件。</small>
            </div>
            {startError !== null && <InlineError error={startError} />}
          </div>

          <div className="card">
            {runsLoading && !runs ? (
              <LoadingBlock text="正在加载评测记录…" />
            ) : runsError && !runs ? (
              <ErrorBlock error={runsError} onRetry={() => setRunsTick((tick) => tick + 1)} />
            ) : !runs || runs.length === 0 ? (
              <p className="empty muted">方案已锁定，运行后在这里查看指标。</p>
            ) : (
              <>
                <div className="flex between">
                  <h2>版本对照</h2>
                  <div className="flex">
                    <select
                      aria-label="当前运行"
                      className="compactSelect"
                      value={selectedRunId}
                      onChange={(event) => setSelectedRunId(event.target.value)}
                    >
                      {runs.map((run) => (
                        <option key={run.run_id} value={run.run_id}>
                          #{run.run_id} · 解析器 {run.parser_ver} · {EVAL_STATUS_LABELS[run.status]}
                        </option>
                      ))}
                    </select>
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
          </div>
        </>
      )}

      <Dialog
        open={newPlanOpen}
        title="新建评测方案"
        onClose={() => {
          if (!planPending) setNewPlanOpen(false);
        }}
        footer={
          <div className="flex">
            <button type="button" className="line" disabled={planPending} onClick={() => setNewPlanOpen(false)}>
              取消
            </button>
            <button type="button" className="primary end" disabled={planPending} onClick={() => void handleCreatePlan()}>
              {planPending ? "保存中…" : "保存并锁定"}
            </button>
          </div>
        }
      >
        {planFormError && (
          <div className="note fail" role="alert">
            {planFormError}
          </div>
        )}
        {planError !== null && <InlineError error={planError} />}
        <label>
          样本集
          <select
            value={planForm.dataset_ver}
            onChange={(event) => setPlanForm((prev) => ({ ...prev, dataset_ver: event.target.value }))}
            disabled={planPending}
          >
            {(options?.dataset_ver || []).length === 0 && <option value="">暂无可用样本集</option>}
            {(options?.dataset_ver || []).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label>
          指标口径
          <select
            value={planForm.metric_ver}
            onChange={(event) => setPlanForm((prev) => ({ ...prev, metric_ver: event.target.value }))}
            disabled={planPending}
          >
            {(options?.metric_ver || []).length === 0 && <option value="">暂无可用指标口径</option>}
            {(options?.metric_ver || []).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label>
          脚本版本
          <select
            value={planForm.script_ver}
            onChange={(event) => setPlanForm((prev) => ({ ...prev, script_ver: event.target.value }))}
            disabled={planPending}
          >
            {(options?.script_ver || []).length === 0 && <option value="">暂无可用脚本版本</option>}
            {(options?.script_ver || []).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label>
          策略版本
          <select
            value={planForm.policy_id}
            onChange={(event) => setPlanForm((prev) => ({ ...prev, policy_id: event.target.value }))}
            disabled={planPending}
          >
            {(options?.policy_id || []).length === 0 && <option value="">暂无可用策略</option>}
            {(options?.policy_id || []).map((value) => (
              <option key={value} value={value}>
                策略 v{value}
              </option>
            ))}
          </select>
        </label>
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
  const baselineRun = evaluation.baseline_id
    ? runs.find((run) => run.run_id === evaluation.baseline_id)
    : undefined;
  const active = isEvalActive(evaluation.status);

  return (
    <>
      <div className="entry flex between">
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
        <button type="button" className="line" onClick={onExport}>
          导出评测记录
        </button>
      </div>

      {evaluation.status === "FAILED" && (
        <div className="note fail" role="alert">
          <b>评测失败</b>
          <p>{evaluation.failure_reason || "未提供失败原因。"}</p>
        </div>
      )}
      {active && (
        <div className="note info" role="status">
          评测运行中，每 2 秒刷新一次，结束后停止轮询。
        </div>
      )}
      {active && evaluation.metrics.length === 0 && (
        <p className="empty muted">评测尚未完成，完成后在这里显示指标与样例。</p>
      )}

      {evaluation.metrics.length > 0 && (
        <>
          <div className="note info">
            {evaluation.baseline_id
              ? `当前解析器 ${evaluation.parser_ver} 与基线 #${evaluation.baseline_id} 的指标对照；差值按指标单元展示。`
              : "首次运行，暂无基线对照。"}
          </div>
          <div className="wrap">
            <table>
              <thead>
                <tr>
                  <th>指标</th>
                  <th>当前值</th>
                  <th>较基线</th>
                  <th>样本数</th>
                  <th>计算说明</th>
                </tr>
              </thead>
              <tbody>
                {evaluation.metrics.map((metric) => (
                  <tr key={metric.metric_code}>
                    <td>{metric.metric_code}</td>
                    <td>
                      <b>{formatMetricValue(metric.metric_value, metric.unit_code)}</b>
                      {metric.metric_value === null && <small className="muted"> 缺测</small>}
                    </td>
                    <td>
                      {evaluation.baseline_id
                        ? metric.delta === null
                          ? "—"
                          : formatMetricDelta(metric.delta, metric.unit_code)
                        : "—"}
                    </td>
                    <td>{metric.sample_count}</td>
                    <td>
                      <small title={formatJson(metric.evidence)}>{formatEvidence(metric.evidence)}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {evaluation.cases.length > 0 && (
        <>
          <h3 style={{ marginTop: 20 }}>样例与失败定位</h3>
          <div className="wrap">
            <table>
              <thead>
                <tr>
                  <th>样例</th>
                  <th>请求号 / 版本</th>
                  <th>判定</th>
                  <th>明细</th>
                  <th>定位</th>
                </tr>
              </thead>
              <tbody>
                {evaluation.cases.map((item) => {
                  const verdict = VERDICT_META[item.verdict];
                  return (
                    <tr key={item.case_code}>
                      <td>{item.case_code}</td>
                      <td>
                        {item.request_no}
                        <br />
                        <small className="muted">{item.rev_no !== null ? `v${item.rev_no}` : "未发布版本"}</small>
                      </td>
                      <td>
                        <Tag tone={verdict.tone}>{verdict.label}</Tag>
                      </td>
                      <td>
                        {item.detail ? (
                          <details className="caseDetail">
                            <summary>{formatEvidence(item.detail).slice(0, 80)}</summary>
                            <pre>{formatJson(item.detail)}</pre>
                          </details>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="link"
                          onClick={() => navigate(`/trace/${encodeURIComponent(item.request_no)}`)}
                        >
                          查看步骤
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {!active && evaluation.status === "DONE" && evaluation.cases.length === 0 && (
        <p className="muted" style={{ marginTop: 16 }}>
          本次评测没有返回样例记录。
        </p>
      )}
    </>
  );
}