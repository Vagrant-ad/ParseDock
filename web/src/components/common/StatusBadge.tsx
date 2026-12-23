import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { EvalStatus, RunStatus } from "@/types/api";
import { EVAL_STATUS_LABELS, RUN_STATUS_LABELS } from "@/utils/format";

export type StatusTone = "" | "ok" | "warn" | "fail" | "info";

const TONE_CLASSES: Record<StatusTone, string> = {
  "": "bg-neutral-bg text-neutral",
  ok: "bg-success-bg text-success",
  warn: "bg-warning-bg text-warning",
  fail: "bg-destructive-bg text-destructive",
  info: "bg-accent text-accent-foreground",
};

export function Tag({ children, tone = "" }: { children: ReactNode; tone?: StatusTone }) {
  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 border-transparent px-2.5 py-1 text-xs font-medium", TONE_CLASSES[tone])}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {children}
    </Badge>
  );
}

const RUN_TONES: Record<RunStatus, StatusTone> = {
  QUEUED: "info",
  RUNNING: "info",
  DONE: "ok",
  WARNED: "warn",
  FAILED: "fail",
};

export function RunStatusTag({ status }: { status: RunStatus }) {
  return <Tag tone={RUN_TONES[status]}>{RUN_STATUS_LABELS[status]}</Tag>;
}

const EVAL_TONES: Record<EvalStatus, StatusTone> = {
  QUEUED: "info",
  RUNNING: "info",
  DONE: "ok",
  FAILED: "fail",
};

export function EvalStatusTag({ status }: { status: EvalStatus }) {
  return <Tag tone={EVAL_TONES[status]}>{EVAL_STATUS_LABELS[status]}</Tag>;
}
