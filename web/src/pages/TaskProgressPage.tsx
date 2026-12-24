import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangleIcon, CheckIcon, XCircleIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { api, describeError, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  LoadingBlock,
  Notice,
  PageIntro,
  RunStatusTag,
} from "../components/Common";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useRouter } from "../router";
import type { FileInfo, Run, RunStatus } from "../types/api";
import { errorCodeDescription, formatBytes } from "../utils/format";

// 记录本次会话中已播放过完成礼炮的运行编号，避免反复查看历史任务时重复触发
const celebratedRuns = new Set<string>();

interface BurstParticle {
  id: number;
  peakX: number;
  endX: number;
  peakY: number;
  endY: number;
  rotate: number;
  color: string;
  shape: "ribbon" | "dot" | "diamond" | "star";
  width: number;
  height: number;
  delay: number;
  duration: number;
}

const BURST_PARTICLES: BurstParticle[] = [
  // 左上方扇区
  { id: 0, peakX: -115, endX: -158, peakY: -76, endY: 18, rotate: -195, color: "#10b981", shape: "ribbon", width: 12, height: 5, delay: 0.0, duration: 1.32 },
  { id: 1, peakX: -92, endX: -126, peakY: -98, endY: -4, rotate: -145, color: "#2563eb", shape: "dot", width: 8, height: 8, delay: 0.02, duration: 1.24 },
  { id: 2, peakX: -64, endX: -90, peakY: -112, endY: -16, rotate: 160, color: "#f59e0b", shape: "diamond", width: 9, height: 9, delay: 0.01, duration: 1.38 },
  { id: 3, peakX: -36, endX: -52, peakY: -118, endY: -22, rotate: -120, color: "#34d399", shape: "ribbon", width: 13, height: 5, delay: 0.03, duration: 1.3 },
  { id: 4, peakX: -12, endX: -18, peakY: -110, endY: -14, rotate: 110, color: "#fb7185", shape: "star", width: 9, height: 9, delay: 0.01, duration: 1.28 },
  // 正上方与右上扇区
  { id: 5, peakX: 18, endX: 30, peakY: -120, endY: -18, rotate: 155, color: "#60a5fa", shape: "ribbon", width: 12, height: 5, delay: 0.0, duration: 1.35 },
  { id: 6, peakX: 48, endX: 74, peakY: -114, endY: -10, rotate: 190, color: "#10b981", shape: "diamond", width: 9, height: 9, delay: 0.02, duration: 1.4 },
  { id: 7, peakX: 82, endX: 118, peakY: -102, endY: 8, rotate: 175, color: "#fbbf24", shape: "ribbon", width: 13, height: 5, delay: 0.01, duration: 1.36 },
  { id: 8, peakX: 116, endX: 164, peakY: -86, endY: 22, rotate: 215, color: "#38bdf8", shape: "dot", width: 8, height: 8, delay: 0.04, duration: 1.32 },
  { id: 9, peakX: 148, endX: 206, peakY: -66, endY: 32, rotate: 160, color: "#fb7185", shape: "ribbon", width: 12, height: 5, delay: 0.02, duration: 1.44 },
  { id: 10, peakX: 178, endX: 244, peakY: -46, endY: 38, rotate: 230, color: "#10b981", shape: "star", width: 9, height: 9, delay: 0.05, duration: 1.42 },
  { id: 11, peakX: 196, endX: 268, peakY: -22, endY: 48, rotate: 185, color: "#8b5cf6", shape: "dot", width: 7, height: 7, delay: 0.06, duration: 1.34 },
  // 中层环绕喷射
  { id: 12, peakX: -124, endX: -164, peakY: -32, endY: 42, rotate: -210, color: "#60a5fa", shape: "ribbon", width: 11, height: 4, delay: 0.04, duration: 1.3 },
  { id: 13, peakX: -88, endX: -118, peakY: -54, endY: 30, rotate: -135, color: "#fb7185", shape: "dot", width: 7, height: 7, delay: 0.05, duration: 1.22 },
  { id: 14, peakX: -52, endX: -70, peakY: -78, endY: 16, rotate: 95, color: "#8b5cf6", shape: "diamond", width: 8, height: 8, delay: 0.06, duration: 1.28 },
  { id: 15, peakX: -20, endX: -28, peakY: -84, endY: 12, rotate: -85, color: "#f59e0b", shape: "dot", width: 6, height: 6, delay: 0.05, duration: 1.2 },
  { id: 16, peakX: 12, endX: 20, peakY: -88, endY: 10, rotate: 125, color: "#2563eb", shape: "star", width: 8, height: 8, delay: 0.04, duration: 1.3 },
  { id: 17, peakX: 44, endX: 64, peakY: -80, endY: 20, rotate: 165, color: "#34d399", shape: "ribbon", width: 11, height: 4, delay: 0.06, duration: 1.34 },
  { id: 18, peakX: 78, endX: 110, peakY: -64, endY: 28, rotate: 140, color: "#2563eb", shape: "dot", width: 7, height: 7, delay: 0.03, duration: 1.26 },
  { id: 19, peakX: 110, endX: 154, peakY: -44, endY: 38, rotate: 190, color: "#10b981", shape: "diamond", width: 8, height: 8, delay: 0.07, duration: 1.36 },
  { id: 20, peakX: 140, endX: 194, peakY: -24, endY: 46, rotate: 150, color: "#f59e0b", shape: "ribbon", width: 11, height: 4, delay: 0.05, duration: 1.4 },
  // 下侧与近景补亮点
  { id: 21, peakX: -98, endX: -130, peakY: 6, endY: 56, rotate: -160, color: "#34d399", shape: "dot", width: 6, height: 6, delay: 0.07, duration: 1.24 },
  { id: 22, peakX: -62, endX: -84, peakY: -18, endY: 48, rotate: -115, color: "#fbbf24", shape: "ribbon", width: 10, height: 4, delay: 0.06, duration: 1.28 },
  { id: 23, peakX: 32, endX: 46, peakY: -48, endY: 34, rotate: 115, color: "#fb7185", shape: "dot", width: 6, height: 6, delay: 0.08, duration: 1.22 },
  { id: 24, peakX: 66, endX: 94, peakY: -30, endY: 44, rotate: 175, color: "#38bdf8", shape: "ribbon", width: 10, height: 4, delay: 0.07, duration: 1.32 },
  { id: 25, peakX: 104, endX: 142, peakY: -8, endY: 54, rotate: 135, color: "#8b5cf6", shape: "dot", width: 6, height: 6, delay: 0.08, duration: 1.26 },
  { id: 26, peakX: 156, endX: 216, peakY: -88, endY: 12, rotate: -170, color: "#34d399", shape: "ribbon", width: 12, height: 4, delay: 0.03, duration: 1.46 },
  { id: 27, peakX: 64, endX: 86, peakY: -124, endY: -22, rotate: -140, color: "#fb7185", shape: "dot", width: 7, height: 7, delay: 0.02, duration: 1.38 },
  { id: 28, peakX: -46, endX: -62, peakY: -96, endY: 2, rotate: 130, color: "#38bdf8", shape: "star", width: 8, height: 8, delay: 0.04, duration: 1.32 },
  { id: 29, peakX: 128, endX: 176, peakY: -100, endY: 4, rotate: 205, color: "#f59e0b", shape: "diamond", width: 8, height: 8, delay: 0.04, duration: 1.42 },
  { id: 30, peakX: -76, endX: -102, peakY: -74, endY: 16, rotate: -180, color: "#10b981", shape: "ribbon", width: 11, height: 4, delay: 0.03, duration: 1.3 },
  { id: 31, peakX: 92, endX: 132, peakY: -82, endY: 18, rotate: 155, color: "#60a5fa", shape: "ribbon", width: 11, height: 4, delay: 0.05, duration: 1.38 },
];

const PIPELINE_STAGES = [
  { key: "probe", label: "格式探测", minProgress: 0 },
  { key: "layout", label: "版面提取", minProgress: 20 },
  { key: "assets", label: "资产定位", minProgress: 55 },
  { key: "publish", label: "校验发布", minProgress: 85 },
] as const;

function activeStageIndex(run: Run): number {
  if (run.status === "DONE" || run.status === "WARNED") return PIPELINE_STAGES.length;
  if (run.status === "QUEUED") return 0;
  if (run.progress >= 85) return 3;
  if (run.progress >= 55) return 2;
  if (run.progress >= 20) return 1;
  return 0;
}

function stageText(run: Run): string {
  if (run.status === "QUEUED") return "等待调度执行";
  if (run.status === "RUNNING") return "正在解析文档";
  if (run.status === "DONE") return "解析已完成";
  if (run.status === "WARNED") return "解析完成，存在质量预警";
  if (run.error_code === "RUN_CANCELLED") return "解析已取消";
  return "解析失败";
}

function progressHint(run: Run): string {
  if (run.status === "QUEUED") return "任务已入队，等待解析节点认领";
  if (run.progress < 20) return "探测文件格式并选择解析路线";
  if (run.progress < 55) return "提取文档版面结构与正文内容";
  if (run.progress < 85) return "抽离图文资产并建立来源定位";
  if (run.progress < 100) return "校验候选结果并准备发布版本";
  return "结果已就绪，正在完成版本发布";
}

function isActiveStatus(status: RunStatus): boolean {
  return status === "QUEUED" || status === "RUNNING";
}

function mergePolledRun(prev: Run | null, next: Run): Run {
  if (!prev || prev.request_no !== next.request_no) return next;
  // 轮询响应乱序到达时，避免进行中任务的进度条与百分比倒退
  if (isActiveStatus(prev.status) && isActiveStatus(next.status) && next.progress < prev.progress) {
    return { ...next, progress: prev.progress };
  }
  return next;
}

function CompletionBurst() {
  return (
    <span
      className="pointer-events-none absolute left-[44px] top-1/2 z-20 overflow-visible"
      aria-hidden="true"
    >
      {/* 双层扩散翡翠绿柔光环 */}
      <motion.span
        className="absolute -left-6 -top-6 size-12 rounded-full border-2 border-emerald-400/75"
        initial={{ scale: 0.75, opacity: 0.8 }}
        animate={{ scale: 2.5, opacity: 0 }}
        transition={{ duration: 0.72, ease: [0.16, 1, 0.3, 1] }}
      />
      <motion.span
        className="absolute -left-6 -top-6 size-12 rounded-full border border-emerald-300/65"
        initial={{ scale: 0.85, opacity: 0.65 }}
        animate={{ scale: 3.1, opacity: 0 }}
        transition={{ duration: 0.9, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
      />
      {/* 礼炮彩屑：大幅度抛射绽放，随后渐进式柔和消散 */}
      {BURST_PARTICLES.map((p) => (
        <motion.span
          key={p.id}
          className="absolute block"
          style={{
            left: -p.width / 2,
            top: -p.height / 2,
            width: p.width,
            height: p.height,
            backgroundColor: p.shape === "star" ? "transparent" : p.color,
            borderRadius: p.shape === "dot" ? "9999px" : p.shape === "ribbon" ? "2.5px" : "1.5px",
          }}
          initial={{ x: 0, y: 0, scale: 0.35, opacity: 0, rotate: p.shape === "diamond" ? 45 : 0 }}
          animate={{
            x: [0, p.peakX * 0.56, p.peakX, p.endX],
            y: [0, p.peakY * 0.84, p.peakY, p.endY],
            scale: [0.35, 1.18, 1.0, 0.4],
            opacity: [0, 1, 0.88, 0],
            rotate: [
              p.shape === "diamond" ? 45 : 0,
              p.rotate * 0.38,
              p.rotate * 0.74,
              p.rotate,
            ],
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            times: [0, 0.16, 0.54, 1],
            ease: "easeOut",
          }}
        >
          {p.shape === "star" && (
            <svg viewBox="0 0 12 12" className="size-full" fill={p.color}>
              <path d="M6 0L7.6 4.4L12 6L7.6 7.6L6 12L4.4 7.6L0 6L4.4 4.4Z" />
            </svg>
          )}
        </motion.span>
      ))}
    </span>
  );
}

export function TaskProgressPage({ taskId, requestNo }: { taskId: string; requestNo: string }) {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const reduceMotion = useReducedMotion();
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [file, setFile] = useState<FileInfo | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [cancelError, setCancelError] = useState<unknown>(null);

  // DONE 时控制“100% 满格收尾 -> 大号绿色打勾块 + 礼炮绽放”过渡
  const [settledDone, setSettledDone] = useState(() => celebratedRuns.has(requestNo));
  const [showBurst, setShowBurst] = useState(false);
  const settledRunRef = useRef<string | null>(celebratedRuns.has(requestNo) ? requestNo : null);

  useEffect(() => {
    const alreadyCelebrated = celebratedRuns.has(requestNo);
    setSettledDone(alreadyCelebrated);
    setShowBurst(false);
    settledRunRef.current = alreadyCelebrated ? requestNo : null;
  }, [requestNo]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .getRun(requestNo, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setRun(result);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [requestNo, reloadTick]);

  const loadFile = useCallback(async (fileId: string, signal: AbortSignal) => {
    try {
      const [active, archived] = await Promise.all([
        api.listFiles({ archived: false, page: 1, size: 100 }, signal),
        api.listFiles({ archived: true, page: 1, size: 100 }, signal),
      ]);
      if (signal.aborted) return;
      const found = [...active.items, ...archived.items].find((item) => item.file_id === fileId) || null;
      setFile(found);
    } catch {
      // 文件名缺失时退回显示原件编号
    }
  }, []);

  useEffect(() => {
    if (!run) return;
    const controller = new AbortController();
    void loadFile(run.file_id, controller.signal);
    return () => controller.abort();
  }, [run?.file_id, loadFile]);

  const active = run ? isActiveStatus(run.status) : false;

  useEffect(() => {
    if (!active || !run) return;
    let cancelled = false;
    let inFlight = false;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      api
        .getRun(requestNo, controller.signal)
        .then((result) => {
          if (!cancelled) {
            setRun((prev) => mergePolledRun(prev, result));
          }
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false;
        });
    }, 1000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, requestNo, run?.request_no]);

  // 首次观测到 DONE 时短暂展示满格收尾，再平滑切换为大号绿色勾卡片并播放一次渐进消散礼炮
  useEffect(() => {
    if (!run || run.status !== "DONE") return;
    if (settledRunRef.current === run.request_no) {
      setSettledDone(true);
      return;
    }
    settledRunRef.current = run.request_no;
    celebratedRuns.add(run.request_no);

    if (reduceMotion) {
      setSettledDone(true);
      return;
    }

    let burstEndTimer: number | null = null;
    const morphTimer = window.setTimeout(() => {
      setSettledDone(true);
      setShowBurst(true);
      burstEndTimer = window.setTimeout(() => setShowBurst(false), 1650);
    }, 280);

    return () => {
      window.clearTimeout(morphTimer);
      if (burstEndTimer !== null) window.clearTimeout(burstEndTimer);
    };
  }, [run?.status, run?.request_no, reduceMotion]);

  const reload = () => setReloadTick((tick) => tick + 1);

  const handleConfirmCancel = async () => {
    if (!run || cancelPending) return;
    setCancelPending(true);
    setCancelError(null);
    try {
      const updated = await api.cancelRun(run.request_no);
      setRun(updated);
      setCancelOpen(false);
      toast("解析任务已取消。", "ok");
    } catch (err) {
      setCancelError(err);
      toast(describeError(err), "fail");
    } finally {
      setCancelPending(false);
    }
  };

  if (loading && !run) {
    return (
      <Content>
        <PageIntro title={requestNo} subtitle={`任务 #${taskId}`} />
        <Card>
          <LoadingBlock text="正在加载运行信息…" />
        </Card>
      </Content>
    );
  }

  if (error || !run) {
    return (
      <Content>
        <PageIntro title={requestNo} subtitle={`任务 #${taskId}`} />
        <Card>
          <ErrorBlock error={error} onRetry={reload} />
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="outline" onClick={() => navigate("/tasks")}>
              返回任务列表
            </Button>
          </div>
        </Card>
      </Content>
    );
  }

  const failed = run.status === "FAILED";
  const cancelled = failed && run.error_code === "RUN_CANCELLED";
  const isDone = run.status === "DONE";
  const isWarned = run.status === "WARNED";
  const success = (isDone || isWarned) && run.rev_no !== null;
  const fileName = file?.file_name || `文档 #${run.file_id}`;
  const clampedProgress = Math.max(0, Math.min(100, isDone || isWarned ? 100 : run.progress));
  const visualWidth = clampedProgress;
  const showCompletedBadge = (isDone && settledDone) || isWarned;
  const currentStage = activeStageIndex(run);

  return (
    <Content>
      <PageIntro
        title={run.request_no}
        subtitle={
          <>
            {fileName}
            {file ? ` · ${formatBytes(file.size_bytes)}` : ""}
          </>
        }
        actions={<RunStatusTag status={run.status} />}
      />
      <Card>
        <h2>{stageText(run)}</h2>
        {failed ? (
          <Notice tone={cancelled ? "info" : "fail"}>
            <b>{cancelled ? "已手动取消" : run.error_code || "FAILED"}</b>
            <p>{errorCodeDescription(run.error_code)}</p>
          </Notice>
        ) : (
          <div className="relative my-4 min-h-[88px] overflow-visible">
            <AnimatePresence mode="wait" initial={false}>
              {showCompletedBadge ? (
                <motion.div
                  key={isWarned ? "warned-badge" : "done-badge"}
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.94, y: 6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  className="relative py-1"
                >
                  {isDone ? (
                    <div
                      role="status"
                      aria-label={`解析已完成，100%，任务 #${run.task_id}`}
                      className="relative inline-flex min-w-[360px] max-w-full items-center gap-4 rounded-2xl border border-emerald-500/30 bg-gradient-to-r from-emerald-50 via-emerald-50/85 to-teal-50/60 px-5 py-4 text-emerald-950 shadow-[0_8px_24px_-10px_rgba(16,114,80,0.22)]"
                    >
                      {showBurst && <CompletionBurst />}
                      <motion.span
                        initial={reduceMotion ? false : { scale: 0.72 }}
                        animate={{ scale: 1 }}
                        transition={{ type: "spring", stiffness: 360, damping: 20 }}
                        className="relative flex size-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-[0_6px_16px_-4px_rgba(16,185,129,0.55)] ring-4 ring-emerald-500/15"
                      >
                        <svg viewBox="0 0 24 24" fill="none" className="size-6" aria-hidden="true">
                          <motion.path
                            d="M5 12.6L9.7 17.2L19.2 7.4"
                            stroke="currentColor"
                            strokeWidth="2.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={reduceMotion ? { pathLength: 1 } : { pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.38, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                          />
                        </svg>
                      </motion.span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[16px] font-semibold tracking-tight text-emerald-900">
                            文档解析已完成
                          </span>
                          <span className="inline-flex items-center rounded-full bg-emerald-600/12 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-emerald-700">
                            100%
                          </span>
                        </div>
                        <p className="mt-1 text-[13px] tabular-nums text-emerald-800/80">
                          {run.rev_no !== null ? `已发布版本 v${run.rev_no}` : "结果已就绪"}
                          {` · 任务 #${run.task_id} · 可进入原文对照复核结果与导出`}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div
                      role="status"
                      aria-label={`解析完成但存在质量预警，任务 #${run.task_id}`}
                      className="inline-flex min-w-[360px] max-w-full items-center gap-4 rounded-2xl border border-warning/30 bg-warning-bg px-5 py-4 text-warning"
                    >
                      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning ring-4 ring-warning/10">
                        <AlertTriangleIcon className="size-6" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[16px] font-semibold">解析已完成（含质量预警）</span>
                          <span className="inline-flex items-center rounded-full bg-warning/15 px-2 py-0.5 text-[12px] font-semibold tabular-nums">
                            100%
                          </span>
                        </div>
                        <p className="mt-1 text-[13px] tabular-nums text-warning/85">
                          {run.rev_no !== null ? `已发布版本 v${run.rev_no}` : "结果已发布"}
                          {` · 任务 #${run.task_id} · 请前往原文对照核对质量报告`}
                        </p>
                      </div>
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="progress-bar"
                  initial={false}
                  exit={
                    reduceMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.97, y: -3, transition: { duration: 0.22, ease: "easeIn" } }
                  }
                  className="space-y-3"
                >
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="space-y-2">
                      <div className="inline-flex items-center gap-2 text-[13.5px] font-medium text-foreground">
                        <span className="relative flex size-2.5 shrink-0" aria-hidden="true">
                          {!reduceMotion && (
                            <span
                              className={
                                isDone
                                  ? "absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping"
                                  : "absolute inline-flex h-full w-full rounded-full bg-primary/50 opacity-75 animate-ping"
                              }
                            />
                          )}
                          <span
                            className={
                              isDone
                                ? "relative inline-flex size-2.5 rounded-full bg-emerald-500"
                                : run.status === "QUEUED"
                                  ? "relative inline-flex size-2.5 rounded-full bg-slate-400"
                                  : "relative inline-flex size-2.5 rounded-full bg-primary"
                            }
                          />
                        </span>
                        <span>{progressHint(run)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[12px]" aria-hidden="true">
                        {PIPELINE_STAGES.map((stage, idx) => {
                          const completed = currentStage > idx;
                          const current = currentStage === idx;
                          return (
                            <span
                              key={stage.key}
                              className={
                                completed
                                  ? "inline-flex items-center gap-1 font-medium text-primary"
                                  : current
                                    ? "inline-flex items-center gap-1.5 font-semibold text-foreground"
                                    : "inline-flex items-center gap-1.5 text-muted-foreground/65"
                              }
                            >
                              {completed ? (
                                <CheckIcon className="size-3.5 text-primary" />
                              ) : (
                                <span
                                  className={
                                    current
                                      ? "size-1.5 rounded-full bg-primary ring-3 ring-primary/20"
                                      : "size-1.5 rounded-full bg-slate-300"
                                  }
                                />
                              )}
                              <span>{stage.label}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex items-baseline gap-0.5 tabular-nums">
                      <span
                        className={
                          isDone
                            ? "text-[26px] font-bold leading-none tracking-tight text-emerald-600"
                            : "text-[26px] font-bold leading-none tracking-tight text-primary"
                        }
                      >
                        {clampedProgress}
                      </span>
                      <span className="text-[13px] font-semibold text-muted-foreground">%</span>
                    </div>
                  </div>

                  <div
                    role="progressbar"
                    aria-label="解析进度"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={clampedProgress}
                    className="relative h-4 w-full overflow-hidden rounded-full bg-slate-200/80 shadow-[inset_0_1px_2px_rgba(15,23,42,0.1)] ring-1 ring-inset ring-slate-300/60"
                  >
                    {active && visualWidth === 0 && !reduceMotion && (
                      <span
                        aria-hidden="true"
                        className="pd-progress-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/3"
                        style={{
                          background:
                            run.status === "QUEUED"
                              ? "linear-gradient(90deg, transparent 0%, rgba(100,116,139,0.28) 50%, transparent 100%)"
                              : "linear-gradient(90deg, transparent 0%, rgba(37,99,235,0.28) 50%, transparent 100%)",
                        }}
                      />
                    )}
                    <motion.div
                      className="relative h-full overflow-hidden rounded-full"
                      style={{
                        background: isDone
                          ? "linear-gradient(90deg, #059669 0%, #10b981 55%, #34d399 100%)"
                          : run.status === "QUEUED"
                            ? "linear-gradient(90deg, #64748b 0%, #94a3b8 100%)"
                            : "linear-gradient(90deg, #1d4ed8 0%, #2563eb 52%, #60a5fa 100%)",
                        boxShadow:
                          visualWidth === 0
                            ? "none"
                            : isDone
                              ? "0 0 14px rgba(16, 185, 129, 0.4)"
                              : "0 0 14px rgba(37, 99, 235, 0.36)",
                      }}
                      initial={false}
                      animate={{ width: `${visualWidth}%` }}
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { duration: 0.48, ease: [0.22, 1, 0.36, 1] }
                      }
                    >
                      {!isDone && visualWidth > 0 && (
                        <>
                          <span
                            aria-hidden="true"
                            className="pd-progress-stripes pointer-events-none absolute inset-0 opacity-75"
                          />
                          <span
                            aria-hidden="true"
                            className="pd-progress-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2"
                            style={{
                              background:
                                "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.45) 50%, transparent 100%)",
                            }}
                          />
                        </>
                      )}
                      {visualWidth > 2 && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0.5 right-0.5 w-2.5 rounded-full bg-white/60 blur-[1.5px]"
                        />
                      )}
                    </motion.div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
                    <span className="tabular-nums">任务 #{run.task_id}</span>
                    {active && <span role="status">运行状态每 1 秒自动同步，完成后停止轮询</span>}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
        {run.status === "WARNED" && (
          <Notice tone="warn">结果已发布并带有质量预警，请前往原文对照查看质量报告与预警内容。</Notice>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {active && (
            <Button
              type="button"
              variant="outline"
              className="border-destructive/35 text-destructive hover:bg-destructive-bg hover:text-destructive"
              onClick={() => {
                setCancelError(null);
                setCancelOpen(true);
              }}
            >
              <XCircleIcon className="size-4" aria-hidden="true" />
              取消解析
            </Button>
          )}
          {success && (
            <Button
              type="button"
              onClick={() =>
                navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}`)
              }
            >
              查看结果
            </Button>
          )}
          {failed && (
            <>
              <Button
                type="button"
                onClick={() =>
                  navigate(`/new?file=${encodeURIComponent(run.file_id)}&task=${encodeURIComponent(run.task_id)}`)
                }
              >
                重新解析该任务
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate("/new")}>
                更换文件新建
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(`/trace/${encodeURIComponent(run.request_no)}`)}
          >
            加工记录
          </Button>
          <Button type="button" variant="outline" onClick={() => navigate("/tasks")}>
            返回任务列表
          </Button>
        </div>
      </Card>
      <ConfirmDialog
        open={cancelOpen}
        title="取消解析任务"
        message={
          <>
            确认取消 <b>{fileName}</b>（<code>{run.request_no}</code>）的当前解析？取消后将立即停止执行并释放解析队列，原件仍保留在文档库中，可随时重新解析。
          </>
        }
        confirmLabel="确认取消"
        tone="danger"
        pending={cancelPending}
        error={cancelError}
        onCancel={() => {
          if (!cancelPending) {
            setCancelOpen(false);
            setCancelError(null);
          }
        }}
        onConfirm={() => void handleConfirmCancel()}
      />
    </Content>
  );
}
