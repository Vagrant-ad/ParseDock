import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
}

export function Dialog({ open, title, onClose, children, wide = false, footer }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={wide ? "wide" : undefined}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open && (
        <div className="dialogInner">
          <div className="flex between dialogHead">
            <h2>{title}</h2>
            <button type="button" onClick={onClose} aria-label="关闭">
              <Icon name="close" />
            </button>
          </div>
          <div className="dialogBody">{children}</div>
          {footer && <div className="dialogFoot">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}