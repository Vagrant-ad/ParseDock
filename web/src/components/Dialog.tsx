import { XIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog as DialogRoot,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

export function Dialog({ open, title, onClose, children, wide = false, footer, returnFocusRef }: DialogProps) {
  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={cn(
          "max-w-[min(500px,94vw)] gap-4 rounded-lg p-[22px] sm:max-w-[min(500px,94vw)]",
          wide && "max-w-[min(820px,94vw)] sm:max-w-[min(820px,94vw)]",
        )}
        onCloseAutoFocus={(event) => {
          if (returnFocusRef?.current) {
            event.preventDefault();
            returnFocusRef.current.focus();
          }
        }}
      >
        <DialogHeader className="flex-row items-center justify-between gap-3 text-left">
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭">
              <XIcon />
            </Button>
          </DialogClose>
        </DialogHeader>
        <DialogDescription className="sr-only">{title}</DialogDescription>
        <div className="min-w-0">{children}</div>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </DialogRoot>
  );
}
