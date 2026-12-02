import type { ComponentChildren } from "preact";
import { createPortal } from "preact";
import { useEffect, useRef } from "preact/hooks";

/**
 * Overlay dialog rendered into `document.body`, so it can host its own `<form>` even when
 * opened from inside another form. Escape and backdrop clicks call `onClose` unless `busy`.
 */
export function Modal({
  open,
  busy = false,
  labelledBy,
  className = "",
  onClose,
  children,
}: {
  readonly open: boolean;
  readonly busy?: boolean;
  readonly labelledBy: string;
  readonly className?: string;
  readonly onClose: () => void;
  readonly children: ComponentChildren;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onClose]);

  // Move focus into the dialog when it opens and hand it back to the opener when it closes.
  useEffect(() => {
    if (!open) {
      return;
    }
    const opener = document.querySelector<HTMLElement>(":focus");
    // Prefer the first field over header controls such as a Close button.
    const panel = panelRef.current;
    (
      panel?.querySelector<HTMLElement>("input, select, textarea") ??
      panel?.querySelector<HTMLElement>("button, [href]")
    )?.focus();
    return () => opener?.focus();
  }, [open]);

  if (!open) {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex overflow-y-auto bg-board-deep/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        className={`m-auto w-full rounded-xl border border-board-edge bg-board font-board shadow-2xl ${className}`.trim()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
