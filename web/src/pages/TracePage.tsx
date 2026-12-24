import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClockIcon,
  CpuIcon,
  ExternalLinkIcon,
  HistoryIcon,
  PlayCircleIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XCircleIcon,
} from "lucide-react";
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
import { EmptyState } from "../components/EmptyState";
import { FileTypeIcon } from "../components/FileTypeIcon";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useRouter } from "../router";
import type { Diff, FileInfo, Page, Revision, Run, Step } from "../types/api";
import {
  ROUTE_LABELS,
  RUN_STATUS_LABELS,
  errorCodeDescription,
  formatBytes,
  formatDateTime,
  formatDurationMs,
  formatValue,
  valuesEqual,
} from "../utils/format";

type RestoreTarget = { kind: "step"; step: Step } | { kind: "revision"; rev: Revision };

interface StepMeta {
  title: string;
  phase: string;
  phaseTone: string;
}

const STEP_META: Record<string, StepMeta> = {
  PROBE: { title: "文件探测与格式识别", phase: "接入探测", phaseTone: "bg-sky-50 text-sky-700 border-sky-200/80" },
  ROUTE: { title: "解析策略与批次编排", phase: "路线编排", phaseTone: "bg-blue-50 text-blue-700 border-blue-200/80" },
  PARSE: { title: "文档版面与内容解析", phase: "核心解析", phaseTone: "bg-indigo-50 text-indigo-700 border-indigo-200/80" },
  ASSEMBLE: { title: "统一中间表示（IR）组装", phase: "结构组装", phaseTone: "bg-indigo-50 text-indigo-700 border-indigo-200/80" },
  VALIDATE: { title: "契约与锚点完整性校验", phase: "质量校验", phaseTone: "bg-teal-50 text-teal-700 border-teal-200/80" },
  ASSESS: { title: "解析质量自评与预警", phase: "质量校验", phaseTone: "bg-teal-50 text-teal-700 border-teal-200/80" },
  DIAGNOSE: { title: "异常定位与修复诊断", phase: "异常分支", phaseTone: "bg-amber-50 text-amber-700 border-amber-200/80" },
  MODEL: { title: "大模型异常分支裁决", phase: "AI 决策", phaseTone: "bg-violet-50 text-violet-700 border-violet-200/80" },
  DECIDE: { title: "修复动作合并决策", phase: "异常分支", phaseTone: "bg-amber-50 text-amber-700 border-amber-200/80" },
  RETRY: { title: "受控局部重试解析", phase: "异常修复", phaseTone: "bg-amber-50 text-amber-700 border-amber-200/80" },
  MERGE: { title: "修复片段合并重组", phase: "异常修复", phaseTone: "bg-amber-50 text-amber-700 border-amber-200/80" },
  SELECT: { title: "多轮候选结果择优", phase: "异常修复", phaseTone: "bg-emerald-50 text-emerald-700 border-emerald-200/80" },
  FALLBACK: { title: "候选降级回退保护", phase: "异常分支", phaseTone: "bg-amber-50 text-amber-700 border-amber-200/80" },
  FINALIZE: { title: "候选结果定稿打包", phase: "定稿发布", phaseTone: "bg-emerald-50 text-emerald-700 border-emerald-200/80" },
  PUBLISH: { title: "正式版本发布入库", phase: "定稿发布", phaseTone: "bg-emerald-50 text-emerald-700 border-emerald-200/80" },
  RESTORE: { title: "历史快照回滚发布", phase: "版本回滚", phaseTone: "bg-violet-50 text-violet-700 border-violet-200/80" },
};

const OUTCOME_META: Record<Step["outcome"], { label: string; tone: "" | "ok" | "warn" | "fail" }> = {
  OK: { label: "成功", tone: "ok" },
  FAILED: { label: "失败", tone: "fail" },
  BLOCKED: { label: "已阻断", tone: "warn" },
};

const CALL_KIND_LABELS: Record<string, string> = {
  OCR_LOCAL: "本地 OCR",
  LLM_LOCAL: "AI 介入 · 本地模型",
  EXTERNAL: "AI 介入 · 外部模型",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 将机器级原值/新值提炼为人类可读的关键变更摘要，原始 JSON 保留在折叠区供深度审计 */
function summarizeStepFacts(step: Step): Array<{ label: string; value: string }> {
  const facts: Array<{ label: string; value: string }> = [];
  const before = step.before_value;
  const after = step.after_value;

  if (step.step_code === "PROBE") {
    if (isRecord(before) && typeof before.size === "number") {
      facts.push({ label: "原件大小", value: formatBytes(before.size) });
    }
    if (isRecord(after)) {
      if (typeof after.format === "string") facts.push({ label: "识别格式", value: after.format });
      if (typeof after.mime === "string") facts.push({ label: "MIME", value: after.mime });
      if (Array.isArray(after.page_routes)) facts.push({ label: "探测页数", value: `${after.page_routes.length} 页` });
      if (typeof after.route === "string") {
        facts.push({
          label: "推荐策略",
          value: ROUTE_LABELS[after.route as keyof typeof ROUTE_LABELS] || after.route,
        });
      }
    } else if (typeof after === "string") {
      facts.push({ label: "探测结论", value: after });
    }
  } else if (step.step_code === "ROUTE") {
    if (isRecord(before) && typeof before.route === "string") {
      facts.push({
        label: "请求策略",
        value: ROUTE_LABELS[before.route as keyof typeof ROUTE_LABELS] || before.route,
      });
    }
    if (Array.isArray(after)) {
      facts.push({ label: "编排批次", value: `${after.length} 个解析批次` });
      const routes = Array.from(
        new Set(
          after
            .map((item) => (isRecord(item) && typeof item.route === "string" ? item.route : null))
            .filter((v): v is string => Boolean(v)),
        ),
      );
      if (routes.length) {
        facts.push({
          label: "执行路线",
          value: routes.map((r) => ROUTE_LABELS[r as keyof typeof ROUTE_LABELS] || r).join(" + "),
        });
      }
    }
  } else if (step.step_code === "PARSE" || step.step_code === "RETRY") {
    if (isRecord(before)) {
      if (typeof before.route === "string") {
        facts.push({
          label: "本批路线",
          value: ROUTE_LABELS[before.route as keyof typeof ROUTE_LABELS] || before.route,
        });
      }
      if (typeof before.action === "string") facts.push({ label: "修复动作", value: before.action });
    }
    if (isRecord(after)) {
      if (typeof after.parts === "number") facts.push({ label: "产出片段", value: `${after.parts} 段` });
      if (typeof after.used_ocr === "boolean") facts.push({ label: "OCR 引擎", value: after.used_ocr ? "已启用" : "未调用" });
    }
  } else if (step.step_code === "ASSEMBLE") {
    if (isRecord(before) && typeof before.batches === "number") {
      facts.push({ label: "汇总批次", value: `${before.batches} 批` });
    }
    if (isRecord(after)) {
      if (typeof after.blocks === "number") facts.push({ label: "内容块", value: `${after.blocks} 块` });
      if (typeof after.assets === "number") facts.push({ label: "外置资产", value: `${after.assets} 项` });
    }
  } else if (step.step_code === "VALIDATE") {
    if (isRecord(after)) {
      if (typeof after.blocks === "number") facts.push({ label: "校验内容块", value: `${after.blocks} 块` });
      if (typeof after.assets === "number") facts.push({ label: "校验资产", value: `${after.assets} 项` });
      if (isRecord(after.issue) && typeof after.issue.rule_code === "string") {
        facts.push({ label: "触发规则", value: after.issue.rule_code });
      }
    }
    if (step.outcome === "OK" && facts.length === 0) {
      facts.push({ label: "校验结论", value: "IR Schema、占位符与来源锚点全部通过" });
    }
  } else if (step.step_code === "ASSESS" || step.step_code === "SELECT" || step.step_code === "FINALIZE") {
    if (isRecord(after)) {
      if (typeof after.score === "number") facts.push({ label: "质量得分", value: `${Math.round(after.score * 100)} 分` });
      if (typeof after.warned === "number") {
        facts.push({ label: "预警单元", value: after.warned === 0 ? "0 预警" : `${after.warned} 项预警` });
      }
      if (typeof after.blocks === "number") facts.push({ label: "内容块", value: `${after.blocks} 块` });
      if (typeof after.assets === "number") facts.push({ label: "外置资产", value: `${after.assets} 项` });
      if (typeof after.selected === "number") facts.push({ label: "最终采用", value: `第 ${after.selected} 轮候选` });
    }
  } else if (step.step_code === "MODEL" || step.step_code === "DECIDE") {
    if (isRecord(before) && typeof before.ranges === "number") {
      facts.push({ label: "冲突范围", value: `${before.ranges} 处` });
    }
    if (Array.isArray(after)) {
      const actions = after
        .map((item) => (isRecord(item) && typeof item.action === "string" ? item.action : null))
        .filter((v): v is string => Boolean(v));
      if (actions.length) facts.push({ label: "决策动作", value: actions.join("、") });
    }
  }

  return facts;
}

function totalDurationLabel(steps: Step[]): string | null {
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = Number.NEGATIVE_INFINITY;
  for (const step of steps) {
    if (step.started_at) {
      const t = Date.parse(step.started_at);
      if (Number.isFinite(t) && t < minStart) minStart = t;
    }
    if (step.ended_at) {
      const t = Date.parse(step.ended_at);
      if (Number.isFinite(t) && t > maxEnd) maxEnd = t;
    }
  }
  if (!Number.isFinite(minStart) || !Number.isFinite(maxEnd) || maxEnd < minStart) return null;
  const ms = maxEnd - minStart;
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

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
  const [replayShowRaw, setReplayShowRaw] = useState(false);
  const [verifiedMap, setVerifiedMap] = useState<Record<number, "match" | "changed" | "error">>({});
  const [verifyingAll, setVerifyingAll] = useState(false);

  const [expandedRaw, setExpandedRaw] = useState<Record<string, boolean>>({});
  const [restoreTarget, setRestoreTarget] = useState<RestoreTarget | null>(null);
  const [restorePending, setRestorePending] = useState(false);
  const [restoreError, setRestoreError] = useState<unknown>(null);
  const [stepFilter, setStepFilter] = useState<"ALL" | "ABNORMAL" | "CALLS">("ALL");

  useEffect(() => {
    setLookupValue(requestNo || "");
    setVerifiedMap({});
    setExpandedRaw({});
    setStepFilter("ALL");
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

  const fileFor = (fileId: string): FileInfo | undefined => fileMap[fileId];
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
      setReplayShowRaw(diff.changed);
      setVerifiedMap((prev) => ({ ...prev, [step.step_no]: diff.changed ? "changed" : "match" }));
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setReplayLoadingStep(null);
    }
  };

  const handleVerifyAllSteps = async () => {
    if (!requestNo || !steps || steps.items.length === 0 || verifyingAll) return;
    setVerifyingAll(true);
    let matched = 0;
    let changed = 0;
    let failed = 0;
    const nextMap: Record<number, "match" | "changed" | "error"> = {};
    for (const step of steps.items) {
      try {
        const diff = await api.replayStep(requestNo, step.step_no);
        if (diff.changed) {
          changed += 1;
          nextMap[step.step_no] = "changed";
        } else {
          matched += 1;
          nextMap[step.step_no] = "match";
        }
      } catch {
        failed += 1;
        nextMap[step.step_no] = "error";
      }
      setVerifiedMap((prev) => ({ ...prev, ...nextMap }));
    }
    setVerifyingAll(false);
    if (changed === 0 && failed === 0) {
      toast(`全部 ${matched} 个步骤离线快照复算一致，可 100% 复现。`, "ok");
    } else if (failed > 0) {
      toast(`复算完成：${matched} 步一致，${changed} 步有差异，${failed} 步暂不支持复算。`, "warn");
    } else {
      toast(`检测到 ${changed} 个步骤在当前规则下存在复算差异，可展开单步详情核对。`, "warn");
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
      const meta = STEP_META[restoreTarget.step.step_code];
      return `将以当前版本 v${run.rev_no} 为基准，恢复到步骤 ${restoreTarget.step.step_no}（${meta?.title || restoreTarget.step.step_code}）之前的状态。重新校验后发布 v${run.rev_no + 1}，原件与旧版均保留。`;
    }
    return `将把版本 v${restoreTarget.rev.rev_no} 的内容恢复为新版本。重新校验后发布 v${run.rev_no + 1}，原件与旧版均保留。`;
  })();

  const stepItems = steps?.items ?? [];
  const totalDuration = useMemo(() => totalDurationLabel(stepItems), [stepItems]);
  const hasRestorableStep = useMemo(
    () => stepItems.some((step) => !stepRestoreDisabled(step).disabled),
    [stepItems, run?.rev_no],
  );
  const aiCallsCount = useMemo(
    () => stepItems.filter((s) => s.call_kind === "LLM_LOCAL" || s.call_kind === "EXTERNAL").length,
    [stepItems],
  );
  const ocrCallsCount = useMemo(
    () => stepItems.filter((s) => s.call_kind === "OCR_LOCAL").length,
    [stepItems],
  );
  const maxAttempt = useMemo(
    () => stepItems.reduce((max, s) => Math.max(max, s.attempt), 1),
    [stepItems],
  );
  const verifiedSummary = useMemo(() => {
    const entries = Object.values(verifiedMap);
    if (!entries.length) return null;
    const matchCount = entries.filter((v) => v === "match").length;
    const changedCount = entries.filter((v) => v === "changed").length;
    return { total: entries.length, matchCount, changedCount };
  }, [verifiedMap]);

  const activeFile = run ? fileFor(run.file_id) : undefined;

  return (
    <Content>
      <PageIntro
        title="运行追溯"
        subtitle="以受控流水线视角审计智能体每一步处理依据、确定性复算结果与历史快照。"
      />

      <Card className="flex-row flex-wrap items-center gap-3 py-3.5">
        <div className="min-w-[280px] flex-1">
          <Select
            value={requestNo || "NONE"}
            onValueChange={(value) => {
              if (value !== "NONE") navigate(`/trace/${encodeURIComponent(value)}`);
            }}
          >
            <SelectTrigger aria-label="切换文档运行记录" className="h-9 w-full max-w-[500px]">
              <SelectValue placeholder="按文档选择运行记录" />
            </SelectTrigger>
            <SelectContent className="max-w-[520px]">
              <SelectItem value="NONE" disabled>
                按文档选择运行记录
              </SelectItem>
              {optionRuns.map((item) => {
                const file = fileFor(item.file_id);
                return (
                  <SelectItem key={item.request_no} value={item.request_no}>
                    <span className="flex items-center gap-2">
                      <FileTypeIcon filename={file?.file_name} formatCode={file?.format_code} size="sm" />
                      <span className="max-w-[220px] truncate font-medium">{fileNameFor(item.file_id)}</span>
                      <span className="text-xs text-muted-foreground">
                        {RUN_STATUS_LABELS[item.status]}
                        {item.rev_no !== null ? ` · v${item.rev_no}` : ""}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground/80">
                        {item.request_no.slice(-8)}
                      </span>
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        <form className="flex flex-wrap items-center gap-2" onSubmit={handleLookup}>
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="按请求编号查询"
              placeholder="输入完整请求号…"
              className="h-9 w-56 pl-8 font-mono text-[12.5px]"
              value={lookupValue}
              onChange={(event) => setLookupValue(event.target.value)}
            />
          </div>
          <Button type="submit" variant="outline" size="sm" className="h-9">
            定位
          </Button>
        </form>
      </Card>

      {!requestNo && (
        <Card className="mt-[18px]">
          <EmptyState
            variant="trace"
            title="选择一条文档运行记录开始审计"
            description="可从上方下拉列表按文档快速切换，或输入请求编号查看 LangGraph 受控解析流水线的完整留痕。"
          />
        </Card>
      )}

      {requestNo && loading && !run && (
        <Card className="mt-[18px]">
          <LoadingBlock text="正在加载运行追溯与步骤快照…" />
        </Card>
      )}

      {requestNo && error !== null && !loading && (
        <Card className="mt-[18px]">
          <ErrorBlock error={error} onRetry={reload} />
          <p className="muted mt-3">请核对请求编号，或确认当前账户是否有权访问该请求。</p>
        </Card>
      )}

      {requestNo && run && (
        <>
          {/* 顶部执行审计总览卡 */}
          <Card className="mt-[18px] p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <FileTypeIcon filename={activeFile?.file_name} formatCode={activeFile?.format_code} size="lg" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="m-0 truncate text-[16px] font-semibold text-foreground">
                      {fileNameFor(run.file_id)}
                    </h2>
                    <RunStatusTag status={run.status} />
                    {run.rev_no !== null && (
                      <span className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[12px] font-medium text-foreground">
                        v{run.rev_no}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12.5px] text-muted-foreground">
                    <span className="font-mono">{run.request_no}</span>
                    <span>·</span>
                    <span className="tabular-nums">任务 #{run.task_id}</span>
                    {activeFile && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">{formatBytes(activeFile.size_bytes)}</span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {stepItems.length > 0 && !active && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    loading={verifyingAll}
                    onClick={() => void handleVerifyAllSteps()}
                  >
                    <ShieldCheckIcon className="size-3.5 text-emerald-600" aria-hidden="true" />
                    {verifyingAll ? "复算校验中…" : "一键复算校验"}
                  </Button>
                )}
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
                    <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                    打开原文对照
                  </Button>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-4 gap-3 border-t border-border/80 pt-3.5 max-[960px]:grid-cols-2">
              <div className="rounded-lg bg-table-header/80 px-3 py-2">
                <span className="text-[11.5px] text-muted-foreground">流水线步骤</span>
                <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-foreground">
                  {stepItems.length} 步{maxAttempt > 1 ? ` · ${maxAttempt} 轮` : " · 一次通过"}
                </p>
              </div>
              <div className="rounded-lg bg-table-header/80 px-3 py-2">
                <span className="text-[11.5px] text-muted-foreground">总执行耗时</span>
                <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-foreground">
                  {totalDuration || "—"}
                </p>
              </div>
              <div className="rounded-lg bg-table-header/80 px-3 py-2">
                <span className="text-[11.5px] text-muted-foreground">执行模式</span>
                <p className="mt-0.5 flex items-center gap-1.5 text-[13.5px] font-semibold text-foreground">
                  {aiCallsCount > 0 ? (
                    <>
                      <SparklesIcon className="size-3.5 text-violet-600" aria-hidden="true" />
                      <span>AI 异常介入（{aiCallsCount} 次）</span>
                    </>
                  ) : ocrCallsCount > 0 ? (
                    <>
                      <CpuIcon className="size-3.5 text-primary" aria-hidden="true" />
                      <span>确定性 + 本地 OCR</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2Icon className="size-3.5 text-emerald-600" aria-hidden="true" />
                      <span>纯确定性主链路</span>
                    </>
                  )}
                </p>
              </div>
              <div className="rounded-lg bg-table-header/80 px-3 py-2">
                <span className="text-[11.5px] text-muted-foreground">确定性复算</span>
                <p className="mt-0.5 text-[13.5px] font-semibold tabular-nums text-foreground">
                  {verifiedSummary ? (
                    verifiedSummary.changedCount === 0 ? (
                      <span className="text-emerald-700">
                        {verifiedSummary.matchCount}/{stepItems.length} 步一致
                      </span>
                    ) : (
                      <span className="text-warning">{verifiedSummary.changedCount} 步存在规则差异</span>
                    )
                  ) : (
                    <span className="font-normal text-muted-foreground">点击右上角校验</span>
                  )}
                </p>
              </div>
            </div>
          </Card>

          <div className="mt-[18px] grid grid-cols-[minmax(0,1.55fr)_minmax(260px,0.9fr)] items-start gap-5 max-[1140px]:grid-cols-1">
            {/* 左侧：LangGraph 受控流水线时间轴 */}
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <h2 className="m-0">加工流水线时间轴</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    按执行顺序展示每一步的状态、关键决策依据与可复算快照
                  </p>
                </div>
                {stepItems.length > 0 && (
                  <div className="flex items-center gap-1" role="group" aria-label="筛选步骤">
                    {(
                      [
                        { key: "ALL", label: `全部 ${stepItems.length}` },
                        {
                          key: "ABNORMAL",
                          label: `异常/阻断 ${stepItems.filter((s) => s.outcome !== "OK").length}`,
                        },
                        {
                          key: "CALLS",
                          label: `OCR / 模型 ${stepItems.filter((s) => s.call_kind !== null).length}`,
                        },
                      ] as const
                    ).map((item) => (
                      <Button
                        key={item.key}
                        type="button"
                        variant={stepFilter === item.key ? "default" : "outline"}
                        size="xs"
                        className="h-7 px-2.5 text-xs"
                        aria-pressed={stepFilter === item.key}
                        onClick={() => setStepFilter(item.key)}
                      >
                        {item.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>

              {run.status === "FAILED" && (
                <Notice tone="fail" className="mt-3">
                  <b>终止原因　{run.error_code || "FAILED"}</b>
                  <p>{errorCodeDescription(run.error_code)}</p>
                </Notice>
              )}

              <div className="mt-4">
                {stepItems.length > 0 ? (() => {
                  const visibleSteps = stepItems.filter((step) => {
                    if (stepFilter === "ABNORMAL") return step.outcome !== "OK";
                    if (stepFilter === "CALLS") return step.call_kind !== null;
                    return true;
                  });
                  if (visibleSteps.length === 0) {
                    return (
                      <EmptyState
                        compact
                        variant="search"
                        title="当前筛选条件下没有匹配的步骤"
                        description="可以切回“全部”查看完整的流水线执行留痕。"
                        action={
                          <Button type="button" variant="outline" size="sm" onClick={() => setStepFilter("ALL")}>
                            查看全部步骤
                          </Button>
                        }
                      />
                    );
                  }

                  return (
                    <div className="relative pl-7">
                      {/* 纵向连接时间轴主线 */}
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-5 left-[11px] top-4 w-[2px] rounded-full bg-border"
                      />
                      <div className="space-y-3">
                        {visibleSteps.map((step) => {
                          const meta = STEP_META[step.step_code] ?? {
                            title: step.step_code,
                            phase: "处理步骤",
                            phaseTone: "bg-slate-100 text-slate-700 border-slate-200",
                          };
                          const outcome = OUTCOME_META[step.outcome];
                          const restoreInfo = stepRestoreDisabled(step);
                          const duration = formatDurationMs(step.started_at, step.ended_at);
                          const hasValues = step.before_value !== null || step.after_value !== null;
                          const facts = summarizeStepFacts(step);
                          const rawKey = `${step.step_no}-${step.attempt}`;
                          const rawOpen = Boolean(expandedRaw[rawKey]);
                          const verified = verifiedMap[step.step_no];
                          const isAiStep =
                            step.call_kind === "LLM_LOCAL" ||
                            step.call_kind === "EXTERNAL" ||
                            step.step_code === "MODEL";
                          const showWorkbenchLink =
                            run.rev_no !== null &&
                            (step.step_code === "ASSESS" ||
                              step.step_code === "VALIDATE" ||
                              step.step_code === "FINALIZE");

                          return (
                            <div key={rawKey} className="relative">
                              {/* 时间轴节点圆标 */}
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "absolute -left-7 top-3.5 flex size-[22px] items-center justify-center rounded-full border-2 bg-card",
                                  step.outcome === "FAILED"
                                    ? "border-destructive text-destructive"
                                    : step.outcome === "BLOCKED"
                                      ? "border-warning text-warning"
                                      : isAiStep
                                        ? "border-violet-500 text-violet-600"
                                        : "border-emerald-500 text-emerald-600",
                                )}
                              >
                                {step.outcome === "FAILED" ? (
                                  <XCircleIcon className="size-3.5" />
                                ) : step.outcome === "BLOCKED" ? (
                                  <AlertTriangleIcon className="size-3" />
                                ) : isAiStep ? (
                                  <SparklesIcon className="size-3" />
                                ) : (
                                  <CheckCircle2Icon className="size-3.5" />
                                )}
                              </span>

                              <div
                                className={cn(
                                  "rounded-xl border border-border bg-surface px-4 py-3 transition-colors",
                                  step.outcome === "FAILED" && "border-destructive/35 bg-destructive-bg/25",
                                  isAiStep && step.outcome === "OK" && "border-violet-200 bg-violet-50/25",
                                )}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[12px] font-semibold tabular-nums text-muted-foreground">
                                      {String(step.step_no).padStart(2, "0")}
                                    </span>
                                    <b className="text-[14px] font-semibold text-foreground">{meta.title}</b>
                                    <span
                                      className={cn(
                                        "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                                        meta.phaseTone,
                                      )}
                                    >
                                      {meta.phase}
                                    </span>
                                    <code className="rounded bg-table-header px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                      {step.step_code}
                                    </code>
                                    {step.attempt > 1 && (
                                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                        第 {step.attempt} 轮修复
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {step.call_kind && (
                                      <Tag tone={isAiStep ? "info" : ""}>
                                        {CALL_KIND_LABELS[step.call_kind] || step.call_kind}
                                      </Tag>
                                    )}
                                    {duration && (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-table-header px-2 py-0.5 font-mono text-[11.5px] tabular-nums text-muted-foreground">
                                        <ClockIcon className="size-3" aria-hidden="true" />
                                        {duration}
                                      </span>
                                    )}
                                    {verified === "match" && <Tag tone="ok">复算一致</Tag>}
                                    {verified === "changed" && <Tag tone="warn">复算有差异</Tag>}
                                    <Tag tone={outcome.tone}>{outcome.label}</Tag>
                                  </div>
                                </div>

                                <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                                  {step.reason || "步骤执行完成"}
                                  {step.started_at && (
                                    <span className="ml-2 text-[11.5px] tabular-nums opacity-75">
                                      {formatDateTime(step.started_at)}
                                    </span>
                                  )}
                                </p>

                                {facts.length > 0 && (
                                  <div className="mt-2.5 flex flex-wrap gap-2">
                                    {facts.map((fact, idx) => (
                                      <span
                                        key={`${fact.label}-${idx}`}
                                        className="inline-flex items-center gap-1.5 rounded-md border border-border/75 bg-table-header/85 px-2.5 py-1 text-[12px]"
                                      >
                                        <span className="text-muted-foreground">{fact.label}</span>
                                        <b className="font-medium tabular-nums text-foreground">{fact.value}</b>
                                      </span>
                                    ))}
                                  </div>
                                )}

                                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    className="h-7 gap-1 px-2 text-[12px] text-primary hover:bg-accent hover:text-primary"
                                    loading={replayLoadingStep === step.step_no}
                                    onClick={() => void openReplay(step)}
                                  >
                                    <PlayCircleIcon className="size-3.5" aria-hidden="true" />
                                    确定性复算
                                  </Button>

                                  {hasValues && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="xs"
                                      className="h-7 gap-1 px-2 text-[12px] text-muted-foreground hover:text-foreground"
                                      aria-expanded={rawOpen}
                                      onClick={() =>
                                        setExpandedRaw((prev) => ({ ...prev, [rawKey]: !prev[rawKey] }))
                                      }
                                    >
                                      {rawOpen ? (
                                        <>
                                          <ChevronUpIcon className="size-3.5" aria-hidden="true" />
                                          收起原始快照
                                        </>
                                      ) : (
                                        <>
                                          <ChevronDownIcon className="size-3.5" aria-hidden="true" />
                                          查看原始快照
                                        </>
                                      )}
                                    </Button>
                                  )}

                                  {showWorkbenchLink && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="xs"
                                      className="h-7 gap-1 px-2 text-[12px] text-muted-foreground hover:text-primary"
                                      onClick={() =>
                                        navigate(
                                          `/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}`,
                                        )
                                      }
                                    >
                                      <ExternalLinkIcon className="size-3" aria-hidden="true" />
                                      查看对应结果
                                    </Button>
                                  )}

                                  {!restoreInfo.disabled && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="xs"
                                      className="ml-auto h-7 gap-1 border-amber-300 bg-amber-50/70 px-2.5 text-[12px] text-amber-800 hover:bg-amber-100"
                                      onClick={() => openRestoreStep(step)}
                                    >
                                      <RotateCcwIcon className="size-3" aria-hidden="true" />
                                      恢复至步骤前
                                    </Button>
                                  )}
                                </div>

                                {rawOpen && hasValues && (
                                  <div className="stepValues mt-2.5">
                                    <div>
                                      <small>输入 / 原值（JSON）</small>
                                      <pre>{formatValue(step.before_value)}</pre>
                                    </div>
                                    <div>
                                      <small>输出 / 新值（JSON）</small>
                                      <pre>{formatValue(step.after_value)}</pre>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {!hasRestorableStep && run.status !== "FAILED" && (
                        <p className="mt-4 rounded-lg border border-border/75 bg-table-header/60 px-3.5 py-2.5 text-[12.5px] text-muted-foreground">
                          本次运行经确定性主链路一次通过，未产生多轮中间修复快照；当文档触发异常重试或存在多版本变更时，相关步骤将自动展示“恢复至步骤前”操作。
                        </p>
                      )}

                      {steps && steps.total > steps.items.length && (
                        <small className="muted mt-2 block">
                          共 {steps.total} 条步骤，当前显示前 {steps.items.length} 条。
                        </small>
                      )}
                    </div>
                  );
                })() : (
                  <EmptyState
                    compact
                    variant="trace"
                    title={run.status === "QUEUED" ? "任务排队中，暂未产生加工步骤" : "暂无加工步骤记录"}
                    description={
                      run.status === "QUEUED"
                        ? "调度节点开始执行后，此处将每 1 秒自动刷新各阶段流水线状态。"
                        : "该运行尚未写入步骤快照。"
                    }
                  />
                )}
              </div>
            </Card>

            {/* 右侧：历史版本与回滚管理 */}
            <Card>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HistoryIcon className="size-4 text-primary" aria-hidden="true" />
                  <h2 className="m-0">版本快照</h2>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="h-7 px-2 text-[12px] text-muted-foreground hover:text-foreground"
                  onClick={() => navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}`)}
                >
                  任务详情
                </Button>
              </div>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                每次恢复或重跑都会重新校验并发布新版本，原件与历史快照永久保留。
              </p>

              <div className="mt-3.5 space-y-2">
                {revisions && revisions.items.length > 0 ? (
                  revisions.items.map((revision) => {
                    const isCurrent = run.rev_no === revision.rev_no;
                    return (
                      <div
                        key={revision.rev_no}
                        className={cn(
                          "rounded-xl border px-3.5 py-2.5 transition-colors",
                          isCurrent
                            ? "border-primary/35 bg-accent/55"
                            : "border-border bg-surface hover:bg-table-header/60",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <b className="font-mono text-[14px]">v{revision.rev_no}</b>
                            {isCurrent && (
                              <span className="rounded-full bg-primary px-2 py-0.5 text-[10.5px] font-medium text-primary-foreground">
                                当前生效
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              className="h-7 px-2 text-[12px] text-primary hover:bg-accent"
                              onClick={() =>
                                navigate(
                                  `/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${revision.rev_no}`,
                                )
                              }
                            >
                              查看
                            </Button>
                            {!isCurrent && run.rev_no !== null && (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                className="h-7 gap-1 px-2 text-[12px]"
                                onClick={() => openRestoreRevision(revision)}
                              >
                                <RotateCcwIcon className="size-3" aria-hidden="true" />
                                恢复
                              </Button>
                            )}
                          </div>
                        </div>
                        <small className="mt-1 block tabular-nums text-muted-foreground">
                          {formatDateTime(revision.published_at)}
                          {revision.restored_from !== null ? ` · 恢复自 v${revision.restored_from}` : ""}
                        </small>
                      </div>
                    );
                  })
                ) : (
                  <EmptyState
                    compact
                    variant="trace"
                    title="暂无可用版本快照"
                    description="仅成功发布（含预警发布）的运行会生成可回滚版本。"
                  />
                )}
              </div>
            </Card>
          </div>
        </>
      )}

      <Dialog
        open={replayDiff !== null}
        title="确定性复算校验 · 只读"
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
              {!stepRestoreDisabled(replayStep).disabled && (
                <Button
                  type="button"
                  className="ml-auto"
                  onClick={() => openRestoreStep(replayStep)}
                >
                  恢复至步骤前
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {replayDiff && (
          <div className="space-y-3.5">
            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3",
                replayDiff.changed
                  ? "border-warning/35 bg-warning-bg/70 text-warning"
                  : "border-emerald-500/30 bg-emerald-50/80 text-emerald-900",
              )}
            >
              <div className="flex items-center gap-2.5">
                {replayDiff.changed ? (
                  <AlertTriangleIcon className="size-5 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldCheckIcon className="size-5 shrink-0 text-emerald-600" aria-hidden="true" />
                )}
                <div>
                  <b className="block text-[14px]">
                    {replayDiff.changed
                      ? `步骤 ${replayDiff.step_no} 检测到规则复算差异`
                      : `步骤 ${replayDiff.step_no} 复算 100% 一致，可确定性复现`}
                  </b>
                  <span className="text-[12.5px] opacity-85">
                    {replayStep ? `${STEP_META[replayStep.step_code]?.title || replayStep.step_code}（${replayStep.step_code}）` : ""}
                    {" · 使用离线输入快照按当前规则只读复算，未修改已发布结果"}
                  </span>
                </div>
              </div>
              <Tag tone={replayDiff.changed ? "warn" : "ok"}>{replayDiff.changed ? "有差异" : "完全一致"}</Tag>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[12.5px] text-muted-foreground">快照原始输出与本次复算输出对照</span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 gap-1 px-2 text-[12px]"
                onClick={() => setReplayShowRaw((v) => !v)}
              >
                {replayShowRaw ? "收起原始 JSON" : "展开原始 JSON 对照"}
              </Button>
            </div>

            {replayShowRaw && (
              <div className="diffGrid">
                <div>
                  <small>历史快照输出</small>
                  <pre>{formatValue(replayDiff.original)}</pre>
                </div>
                <div>
                  <small>当前规则复算输出</small>
                  <pre>{formatValue(replayDiff.replayed)}</pre>
                </div>
              </div>
            )}
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={restoreTarget !== null}
        title="确认恢复历史快照"
        message={restoreMessage}
        confirmLabel="确认恢复并发布新版本"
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
