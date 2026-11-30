import { useEffect } from "preact/hooks";

import { Button } from "#components/Button.tsx";

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  busy = false,
  onCancel,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel?: string;
  readonly busy?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-board-deep/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div className="w-full max-w-lg rounded-xl border border-board-edge bg-board p-6 font-board shadow-2xl">
        <h2
          id="confirm-dialog-title"
          className="text-sm font-bold tracking-[0.22em] text-board-amber uppercase"
        >
          {title}
        </h2>
        <p className="mt-3 text-sm leading-6 text-board-ink">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <Button variant="secondary" size="md" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger-solid" size="md" disabled={busy} onClick={onConfirm}>
            {busy ? "Deleting…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
