import { useState } from "preact/hooks";

import { copyTextToClipboard, PING_KIND_LABELS, STATUS_LABELS } from "../lib/format.ts";
import type { CheckStatus, PingKind } from "../lib/schemas.ts";

export function PigeonMark({ className = "h-6 w-6" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M16 7h.01" />
      <path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20" />
      <path d="m20 7 2 .5-2 .5" />
      <path d="M10 18v3" />
      <path d="M14 17.75V21" />
      <path d="M7 18a6 6 0 0 0 3.84-10.61" />
    </svg>
  );
}

const STATUS_STYLES: Record<CheckStatus, { readonly pill: string; readonly dot: string }> = {
  new: {
    pill: "border-sky-500/30 bg-sky-500/10 text-sky-300",
    dot: "bg-sky-400",
  },
  up: {
    pill: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    dot: "bg-emerald-400",
  },
  grace: {
    pill: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    dot: "bg-amber-400 animate-pulse",
  },
  down: {
    pill: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400 animate-pulse",
  },
  paused: {
    pill: "border-slate-600/60 bg-slate-800/80 text-slate-300",
    dot: "bg-slate-400",
  },
};

export function StatusBadge({ status }: { readonly status: CheckStatus }) {
  const style = STATUS_STYLES[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {STATUS_LABELS[status]}
    </span>
  );
}

const PING_KIND_STYLES: Record<PingKind, string> = {
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  start: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  fail: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  exit_code: "border-amber-500/30 bg-amber-500/10 text-amber-300",
};

export function PingKindBadge({
  kind,
  exitCode,
}: {
  readonly kind: PingKind;
  readonly exitCode: number | null;
}) {
  const isZeroExit = kind === "exit_code" && exitCode === 0;
  const style = isZeroExit ? PING_KIND_STYLES.success : PING_KIND_STYLES[kind];
  const label =
    kind === "exit_code" && exitCode !== null ? `Exit ${exitCode}` : PING_KIND_LABELS[kind];

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-medium ${style}`}
    >
      {label}
    </span>
  );
}

export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  className = "",
}: {
  readonly text: string;
  readonly label?: string;
  readonly copiedLabel?: string;
  readonly className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <button
      type="button"
      onClick={() => {
        void handleCopy();
      }}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 hover:text-white ${className}`}
    >
      {copied ? copiedLabel : label}
    </button>
  );
}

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
  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <h2 id="confirm-dialog-title" className="text-lg font-semibold text-white">
          {title}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-300">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="rounded-lg bg-rose-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-400 disabled:opacity-50"
          >
            {busy ? "Deleting..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  readonly message: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-400/40 px-3 py-1 text-xs font-medium text-rose-100 transition hover:bg-rose-500/20"
        >
          Retry
        </button>
      )}
    </div>
  );
}
