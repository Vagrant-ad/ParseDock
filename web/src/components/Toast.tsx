import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CircleCheckIcon, CircleXIcon, InfoIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ToastKind = "info" | "ok" | "warn" | "fail";

interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

interface ToastContextValue {
  toast: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_META: Record<ToastKind, { icon: typeof InfoIcon; className: string }> = {
  info: { icon: InfoIcon, className: "bg-foreground text-background" },
  ok: { icon: CircleCheckIcon, className: "bg-success text-white" },
  warn: { icon: TriangleAlertIcon, className: "bg-warning text-white" },
  fail: { icon: CircleXIcon, className: "bg-destructive text-white" },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const reduceMotion = useReducedMotion();

  const remove = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, kind: ToastKind = "info") => {
      const id = nextId.current++;
      setItems((current) => [...current.slice(-3), { id, message, kind }]);
      window.setTimeout(() => remove(id), 4200);
    },
    [remove],
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2"
        aria-live="polite"
        aria-atomic="false"
      >
        <AnimatePresence initial={false}>
          {items.map((item) => {
            const meta = TOAST_META[item.kind];
            const Icon = meta.icon;
            return (
              <motion.div
                key={item.id}
                className={cn(
                  "pointer-events-auto flex max-w-[min(620px,90vw)] items-center gap-3 rounded-[9px] px-4 py-2.5 text-sm text-white shadow-[var(--shadow-toast)]",
                  meta.className,
                )}
                role={item.kind === "fail" ? "alert" : "status"}
                initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0, y: 4 }}
                transition={{ duration: reduceMotion ? 0 : 0.16 }}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{item.message}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="text-current hover:bg-white/15 hover:text-current"
                  aria-label="关闭提示"
                  onClick={() => remove(item.id)}
                >
                  <XIcon />
                </Button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast 必须在 ToastProvider 内使用");
  return value;
}
