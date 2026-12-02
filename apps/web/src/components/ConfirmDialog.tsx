import { Button } from "#components/Button.tsx";
import { Modal } from "#components/Modal.tsx";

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
  return (
    <Modal
      open={open}
      busy={busy}
      labelledBy="confirm-dialog-title"
      className="max-w-lg p-6"
      onClose={onCancel}
    >
      <h2 id="confirm-dialog-title" className="text-sm font-bold text-board-amber uppercase">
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
    </Modal>
  );
}
