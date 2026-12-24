import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type EmptyStateVariant = "docs" | "tasks" | "search" | "trace" | "quality-clean";

interface EmptyStateProps {
  variant: EmptyStateVariant;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}

function EmptyIllustration({ variant }: { variant: EmptyStateVariant }) {
  if (variant === "quality-clean") {
    return (
      <div className="flex size-14 items-center justify-center rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-50 to-teal-50/70 shadow-[0_6px_18px_-8px_rgba(16,114,80,0.22)]">
        <svg viewBox="0 0 36 36" fill="none" className="size-8" aria-hidden="true">
          <path
            d="M18 4.2L29.2 8.4V17.4C29.2 24.4 24.4 29.8 18 32C11.6 29.8 6.8 24.4 6.8 17.4V8.4L18 4.2Z"
            fill="#ECFDF5"
            stroke="#10B981"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M12.8 18.2L16.3 21.6L23.5 14.3"
            stroke="#059669"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }

  if (variant === "search") {
    return (
      <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-gradient-to-br from-slate-50 to-accent/60">
        <svg viewBox="0 0 36 36" fill="none" className="size-8" aria-hidden="true">
          <circle cx="16" cy="16" r="8.5" fill="#FFFFFF" stroke="#64748B" strokeWidth="1.9" />
          <path d="M22.4 22.4L28.5 28.5" stroke="#235BCA" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M13 16H19" stroke="#94A3B8" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  if (variant === "trace") {
    return (
      <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-gradient-to-br from-slate-50 to-accent/60">
        <svg viewBox="0 0 36 36" fill="none" className="size-8" aria-hidden="true">
          <line x1="11" y1="9" x2="11" y2="27" stroke="#CBD5E1" strokeWidth="2" strokeLinecap="round" />
          <circle cx="11" cy="10" r="3" fill="#235BCA" />
          <circle cx="11" cy="18" r="3" fill="#60A5FA" />
          <circle cx="11" cy="26" r="3" fill="#10B981" />
          <rect x="17" y="8" width="12" height="4" rx="2" fill="#E2E8F0" />
          <rect x="17" y="16" width="9" height="4" rx="2" fill="#DBEAFE" />
          <rect x="17" y="24" width="11" height="4" rx="2" fill="#D1FAE5" />
        </svg>
      </div>
    );
  }

  if (variant === "tasks") {
    return (
      <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-gradient-to-br from-slate-50 to-accent/60">
        <svg viewBox="0 0 36 36" fill="none" className="size-8" aria-hidden="true">
          <rect x="7" y="6" width="22" height="24" rx="3.5" fill="#FFFFFF" stroke="#94A3B8" strokeWidth="1.8" />
          <path d="M11.5 13.5L13.4 15.4L16.5 12" stroke="#235BCA" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="19" y1="13.8" x2="24.5" y2="13.8" stroke="#94A3B8" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M11.5 21.5L13.4 23.4L16.5 20" stroke="#10B981" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="19" y1="21.8" x2="24.5" y2="21.8" stroke="#CBD5E1" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  return (
    <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-gradient-to-br from-slate-50 to-accent/60">
      <svg viewBox="0 0 36 36" fill="none" className="size-8" aria-hidden="true">
        <path
          d="M9.5 6.5H20.8L26.5 12.2V28C26.5 29.1 25.6 30 24.5 30H9.5C8.4 30 7.5 29.1 7.5 28V8.5C7.5 7.4 8.4 6.5 9.5 6.5Z"
          fill="#FFFFFF"
          stroke="#94A3B8"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path d="M20.8 6.5V12.2H26.5" stroke="#94A3B8" strokeWidth="1.8" strokeLinejoin="round" />
        <line x1="12" y1="17.5" x2="22" y2="17.5" stroke="#235BCA" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="12" y1="22.5" x2="18.5" y2="22.5" stroke="#CBD5E1" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </div>
  );
}

/** 统一矢量空状态与零预警状态提示组件 */
export function EmptyState({
  variant,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-2.5 px-4 py-7" : "gap-3 px-6 py-11",
        className,
      )}
    >
      <EmptyIllustration variant={variant} />
      <div className="space-y-1">
        <p className="text-[14.5px] font-semibold text-foreground">{title}</p>
        {description && (
          <p className="mx-auto max-w-[420px] text-[13px] leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}
