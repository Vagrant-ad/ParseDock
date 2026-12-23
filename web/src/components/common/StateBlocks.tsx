import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CircleCheckIcon,
  InfoIcon,
  RefreshCwIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { describeError, type ApiError } from "@/api/client";

export function LoadingBlock({ text = "加载中…" }: { text?: string }) {
  return (
    <div className="empty" role="status" aria-live="polite">
      <div className="mx-auto mb-4 flex w-full max-w-md flex-col gap-2">
        <Skeleton className="mx-auto h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
      </div>
      <p className="muted">{text}</p>
    </div>
  );
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const detail = error instanceof Error && "code" in error ? (error as ApiError) : null;
  return (
    <Alert variant="destructive" className="my-4 border-destructive/20 bg-destructive-bg">
      <AlertTriangleIcon />
      <AlertTitle>请求异常</AlertTitle>
      <AlertDescription className="text-destructive">
        {describeError(error)}
        {detail && (
          <small className="text-destructive/80">
            {detail.code}
            {detail.requestNo ? ` · 请求号 ${detail.requestNo}` : ""}
          </small>
        )}
        {onRetry && (
          <Button type="button" variant="outline" size="sm" className="mt-2 bg-background" onClick={onRetry}>
            <RefreshCwIcon />
            重试
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function InlineError({ error }: { error: unknown }) {
  return (
    <div
      role="alert"
      className="my-3 flex items-start gap-2 rounded-[8px] border border-destructive/20 bg-destructive-bg px-3.5 py-2.5 text-sm text-destructive"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{describeError(error)}</span>
    </div>
  );
}

const NOTICE_META = {
  info: { icon: InfoIcon, className: "border-primary/15 bg-accent", description: "text-primary" },
  ok: { icon: CircleCheckIcon, className: "border-success/20 bg-success-bg", description: "text-success" },
  warn: { icon: AlertTriangleIcon, className: "border-warning/20 bg-warning-bg", description: "text-warning" },
  fail: {
    icon: AlertCircleIcon,
    className: "border-destructive/20 bg-destructive-bg",
    description: "text-destructive",
  },
} as const;

export function Notice({
  tone = "info",
  role,
  className,
  children,
}: {
  tone?: keyof typeof NOTICE_META;
  role?: "alert" | "status";
  className?: string;
  children: ReactNode;
}) {
  const meta = NOTICE_META[tone];
  const Icon = meta.icon;
  return (
    <Alert
      role={role ?? (tone === "fail" ? "alert" : "status")}
      variant={tone === "fail" ? "destructive" : "default"}
      className={cn("my-4 items-start border px-4 py-3.5", meta.className, className)}
    >
      <Icon />
      <AlertDescription className={cn("text-sm", meta.description)}>{children}</AlertDescription>
    </Alert>
  );
}
