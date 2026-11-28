import { WEBHOOK_PRESET_LABELS } from "../../lib/format.ts";
import type { Channel } from "../../lib/schemas.ts";

/** Checkbox list of notification channels that should receive a check's alerts. */
export function ChannelPicker({
  channels,
  selectedIds,
  onToggle,
}: {
  readonly channels: ReadonlyArray<Channel>;
  readonly selectedIds: ReadonlyArray<string>;
  readonly onToggle: (channelId: string) => void;
}) {
  return channels.length === 0 ? (
    <p className="rounded-xl border border-dashed border-board-edge bg-board p-4 text-xs text-board-dim">
      No notification channels configured yet. You can create email or webhook channels on the
      Channels page.
    </p>
  ) : (
    <div className="grid gap-2 sm:grid-cols-2">
      {channels.map((channel) => {
        const checked = selectedIds.includes(channel.id);
        return (
          <label
            key={channel.id}
            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
              checked
                ? "border-board-amber/40 bg-board-amber/5"
                : "border-board-edge bg-board hover:border-board-edge"
            }`}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onToggle(channel.id)}
              className="mt-0.5 h-4 w-4 rounded border-board-faint bg-board accent-board-amber"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium text-board-ink">{channel.name}</span>
                {!channel.enabled && (
                  <span className="rounded bg-board-selected px-1.5 py-0.5 text-[10px] text-board-dim">
                    Disabled
                  </span>
                )}
              </div>
              <div className="truncate text-xs text-board-dim">
                {channel.config.type === "email"
                  ? `Email · ${channel.config.address}`
                  : `${WEBHOOK_PRESET_LABELS[channel.config.preset]} · ${channel.config.url}`}
              </div>
            </div>
          </label>
        );
      })}
    </div>
  );
}
