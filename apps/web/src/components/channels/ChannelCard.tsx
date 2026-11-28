import { WEBHOOK_PRESET_LABELS } from "../../lib/format.ts";
import type { Channel } from "../../lib/schemas.ts";

export type TestOutcome =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "success"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

/** A notification channel with its test, edit, and delete actions. */
export function ChannelCard({
  channel,
  testOutcome,
  onTest,
  onEdit,
  onDelete,
}: {
  readonly channel: Channel;
  readonly testOutcome: TestOutcome;
  readonly onTest: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  return (
    <article className="rounded-2xl border border-board-edge bg-board p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-board-ink">{channel.name}</h3>
            <span className="rounded-full border border-board-edge bg-board-selected px-2.5 py-0.5 text-xs font-medium text-board-ink">
              {channel.config.type === "email"
                ? "Email"
                : WEBHOOK_PRESET_LABELS[channel.config.preset]}
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                channel.enabled
                  ? "border-board-green/30 bg-board-green/10 text-board-green"
                  : "border-board-edge bg-board text-board-dim"
              }`}
            >
              {channel.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>

          <p className="mt-1.5 truncate font-mono text-xs text-board-dim">
            {channel.config.type === "email" ? channel.config.address : channel.config.url}
          </p>

          {testOutcome.kind === "success" && (
            <p className="mt-2.5 rounded-lg border border-board-green/30 bg-board-green/10 px-3 py-1.5 text-xs text-board-green">
              {testOutcome.message}
            </p>
          )}
          {testOutcome.kind === "error" && (
            <p className="mt-2.5 rounded-lg border border-board-red/30 bg-board-red/10 px-3 py-1.5 text-xs text-board-red">
              Test failed: {testOutcome.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <button
            type="button"
            disabled={testOutcome.kind === "sending"}
            onClick={onTest}
            className="rounded-lg border border-board-amber/40 bg-board-amber/10 px-3 py-1.5 text-xs font-medium text-board-amber transition hover:bg-board-amber/20 disabled:opacity-50"
          >
            {testOutcome.kind === "sending" ? "Sending test..." : "Send test"}
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="rounded-lg border border-board-edge px-3 py-1.5 text-xs font-medium text-board-ink transition hover:border-board-faint hover:bg-board-selected hover:text-board-ink"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="rounded-lg border border-board-red/40 bg-board-red/10 px-3 py-1.5 text-xs font-medium text-board-red transition hover:bg-board-red/20"
          >
            Delete
          </button>
        </div>
      </div>
    </article>
  );
}
