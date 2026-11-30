import { BoardPanel } from "#components/BoardPanel.tsx";
import { Button } from "#components/Button.tsx";
import { WEBHOOK_PRESET_LABELS } from "#lib/format.ts";
import type { Channel } from "#lib/schemas.ts";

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
    <BoardPanel as="article">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-base font-bold tracking-[0.06em] text-board-ink">{channel.name}</h3>
            <span className="rounded border border-board-edge bg-board-selected px-2.5 py-0.5 text-xs tracking-[0.16em] text-board-ink uppercase">
              {channel.config.type === "email"
                ? "Email"
                : WEBHOOK_PRESET_LABELS[channel.config.preset]}
            </span>
            <span
              className={`rounded border px-2.5 py-0.5 text-xs tracking-[0.16em] uppercase ${
                channel.enabled
                  ? "border-board-green/30 bg-board-green/10 text-board-green"
                  : "border-board-edge bg-board text-board-dim"
              }`}
            >
              {channel.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>

          <p className="mt-2 truncate text-sm text-board-dim">
            {channel.config.type === "email" ? channel.config.address : channel.config.url}
          </p>

          {testOutcome.kind === "success" && (
            <p className="mt-3 rounded-md border border-board-green/30 bg-board-green/10 px-3.5 py-2 text-sm text-board-green">
              {testOutcome.message}
            </p>
          )}
          {testOutcome.kind === "error" && (
            <p className="mt-3 rounded-md border border-board-red/30 bg-board-red/10 px-3.5 py-2 text-sm text-board-red">
              Test failed: {testOutcome.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <Button variant="secondary" disabled={toggling} onClick={onToggleEnabled}>
            {toggling
              ? channel.enabled
                ? "Disabling…"
                : "Enabling…"
              : channel.enabled
                ? "Disable"
                : "Enable"}
          </Button>
          <Button variant="accent" disabled={testOutcome.kind === "sending"} onClick={onTest}>
            {testOutcome.kind === "sending" ? "Sending…" : "Send test"}
          </Button>
          <Button variant="secondary" onClick={onEdit}>
            Edit
          </Button>
          <Button variant="danger" onClick={onDelete}>
            Delete
          </Button>
        </div>
      </div>
    </BoardPanel>
  );
}
