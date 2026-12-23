import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { ApiError, describeError } from "../api/client";
import type { EvalStatus, RunStatus } from "../types/api";
import { EVAL_STATUS_LABELS, RUN_STATUS_LABELS } from "../utils/format";
import { Dialog } from "./Dialog";

export function Content({ children }: { children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className="content"
      initial={reduceMotion ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

export function PageIntro({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="intro flex between">
      <div>
        <h1>{title}</h1>
        {subtitle && <small>{subtitle}</small>}
      </div>
      {actions && <div className="flex">{actions}</div>}
    </div>
  );
}

export function Tag({ children, tone = "" }: { children: ReactNode; tone?: "" | "ok" | "warn" | "fail" | "info" }) {
  return <span className={`tag ${tone}`}>{children}</span>;
}

export function RunStatusTag({ status }: { status: RunStatus }) {
  const tone: Record<RunStatus, "" | "ok" | "warn" | "fail" | "info"> = {
    QUEUED: "info",
    RUNNING: "info",
    DONE: "ok",
    WARNED: "warn",
    FAILED: "fail",
  };
  return <Tag tone={tone[status]}>{RUN_STATUS_LABELS[status]}</Tag>;
}

export function EvalStatusTag({ status }: { status: EvalStatus }) {
  const tone: Record<EvalStatus, "" | "ok" | "warn" | "fail" | "info"> = {
    QUEUED: "info",
    RUNNING: "info",
    DONE: "ok",
    FAILED: "fail",
  };
  return <Tag tone={tone[status]}>{EVAL_STATUS_LABELS[status]}</Tag>;
}

export function LoadingBlock({ text = "加载中…" }: { text?: string }) {
  return (
    <div className="empty muted" role="status">
      <span className="spinner" aria-hidden="true" />
      {text}
    </div>
  );
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const detail = error instanceof ApiError ? error : null;
  return (
    <div className="note fail" role="alert">
      <b>请求异常</b>
      <p>{describeError(error)}</p>
      {detail && (
        <small>
          {detail.code}
          {detail.requestNo ? ` · 请求号 ${detail.requestNo}` : ""}
        </small>
      )}
      {onRetry && (
        <div className="flex" style={{ marginTop: 12 }}>
          <button type="button" className="line" onClick={onRetry}>
            重试
          </button>
        </div>
      )}
    </div>
  );
}

export function InlineError({ error }: { error: unknown }) {
  return (
    <div className="note fail" role="alert">
      {describeError(error)}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确认",
  cancelLabel = "取消",
  pending = false,
  error,
  onCancel,
  onConfirm,
  tone = "primary",
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  pending?: boolean;
  error?: unknown;
  onCancel: () => void;
  onConfirm: () => void;
  tone?: "primary" | "danger";
}) {
  return (
    <Dialog open={open} title={title} onClose={pending ? () => undefined : onCancel}>
      <div className="note info">{message}</div>
      {error !== undefined && error !== null && <InlineError error={error} />}
      <div className="flex">
        <button type="button" className="line end" onClick={onCancel} disabled={pending}>
          {cancelLabel}
        </button>
        <button
          type="button"
          className={tone === "danger" ? "danger" : "primary"}
          onClick={onConfirm}
          disabled={pending}
        >
          {pending ? "请稍候…" : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}

export function Pagination({
  page,
  total,
  size,
  onChange,
}: {
  page: number;
  total: number;
  size: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="flex pager">
      <small className="muted">
        第 {page} / {pages} 页 · 共 {total} 条
      </small>
      <button type="button" className="line end" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        上一页
      </button>
      <button type="button" className="line" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        下一页
      </button>
    </div>
  );
}