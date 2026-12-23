import type { ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { InlineError } from "./StateBlocks";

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
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onCancel();
      }}
    >
      <AlertDialogContent
        className="max-w-[min(500px,94vw)] gap-4 rounded-lg p-[22px] sm:max-w-[min(500px,94vw)]"
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle className="text-lg">{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="mt-1 rounded-[8px] bg-accent px-4 py-3.5 text-sm leading-relaxed text-foreground">
              {message}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error !== undefined && error !== null && <InlineError error={error} />}
        <AlertDialogFooter className="flex-row justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === "danger" ? "destructive" : "default"}
            loading={pending}
            onClick={onConfirm}
          >
            {pending ? "请稍候…" : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
