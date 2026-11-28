import { WEBHOOK_PRESET_LABELS } from "../../lib/format.ts";
import type { Channel } from "../../lib/schemas.ts";

export type TestOutcome =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "success"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

/** A notification channel with its toggle, test, edit, and delete actions. */
export function ChannelCard({
  channel,
  testOutcome,
  toggling,
  onToggleEnabled,
  onTest,
  onEdit,
  onDelete,
}: {
  readonly channel: Channel;
  readonly testOutcome: TestOutcome;
  readonly toggling: boolean;
  readonly onToggleEnabled: () => void;
  readonly onTest: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  return (
    <article className="rounded-xl border border-board-edge bg-board p-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold tracking-[0.06em] text-board-ink">{channel.name}</h3>
            <span className="rounded border border-board-edge bg-board-selected px-2 py-0.5 text-[10px] tracking-[0.16em] text-board-ink uppercase">
              {channel.config.type === "email"
                ? "Email"
                : WEBHOOK_PRESET_LABELS[channel.config.preset]}
            </span>
            <span
              className={`rounded border px-2 py-0.5 text-[10px] tracking-[0.16em] uppercase ${
                channel.enabled
                  ? "border-board-green/30 bg-board-green/10 text-board-green"
                  : "border-board-edge bg-board text-board-dim"
              }`}
            >
              {channel.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>

          <p className="mt-1.5 truncate text-xs text-board-dim">
            {channel.config.type === "email" ? channel.config.address : channel.config.url}
          </p>

          {testOutcome.kind === "success" && (
            <p className="mt-2.5 rounded-md border border-board-green/30 bg-board-green/10 px-3 py-1.5 text-xs text-board-green">
              {testOutcome.message}
            </p>
          )}
          {testOutcome.kind === "error" && (
            <p className="mt-2.5 rounded-md border border-board-red/30 bg-board-red/10 px-3 py-1.5 text-xs text-board-red">
              Test failed: {testOutcome.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <button
            type="button"
            disabled={toggling}
            onClick={onToggleEnabled}
            className="rounded border border-board-edge px-2.5 py-1 text-[10.5px] tracking-[0.16em] text-board-ink uppercase transition hover:border-board-faint hover:bg-board-selected disabled:opacity-50"
          >
            {toggling
              ? channel.enabled
                ? "Disabling…"
                : "Enabling…"
              : channel.enabled
                ? "Disable"
                : "Enable"}
          </button>
          <button
            type="button"
            disabled={testOutcome.kind === "sending"}
            onClick={onTest}
            className="rounded border border-board-amber/40 bg-board-amber/10 px-2.5 py-1 text-[10.5px] tracking-[0.16em] text-board-amber uppercase transition hover:border-board-amber hover:bg-board-amber/20 disabled:opacity-50"
          >
            {testOutcome.kind === "sending" ? "Sending…" : "Send test"}
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="rounded border border-board-edge px-2.5 py-1 text-[10.5px] tracking-[0.16em] text-board-ink uppercase transition hover:border-board-faint hover:bg-board-selected"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="rounded border border-board-red/40 px-2.5 py-1 text-[10.5px] tracking-[0.16em] text-board-red uppercase transition hover:border-board-red"
          >
            Delete
          </button>
        </div>
      </div>
    </article>
  );
}
