import { WEBHOOK_PRESET_LABELS } from "#lib/format.ts";
import type { Channel } from "#lib/schemas.ts";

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
    <p className="rounded-md border border-dashed border-board-edge bg-board p-5 text-sm text-board-dim">
      No notification channels configured yet. You can create email or webhook channels on the
      Channels page.
    </p>
  ) : (
    <div className="grid gap-3 sm:grid-cols-2">
      {channels.map((channel) => {
        const checked = selectedIds.includes(channel.id);
        return (
          <label
            key={channel.id}
            className={`flex cursor-pointer items-start gap-3.5 rounded-md border p-3.5 transition ${
              checked
                ? "border-board-amber/50 bg-board-amber/5"
                : "border-board-edge bg-board hover:border-board-faint"
            }`}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onToggle(channel.id)}
              className="mt-1 h-4 w-4 rounded border-board-faint bg-board accent-board-amber"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold text-board-ink">
                  {channel.name}
                </span>
                {!channel.enabled && (
                  <span className="rounded border border-board-edge bg-board-selected px-2 py-0.5 text-xs tracking-[0.16em] text-board-dim uppercase">
                    Disabled
                  </span>
                )}
              </div>
              <div className="mt-1 truncate text-xs text-board-dim">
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
