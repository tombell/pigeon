import { navigate, paths } from "../../lib/router.ts";
import type { Channel } from "../../lib/schemas.ts";
import { ChannelPicker } from "./ChannelPicker.tsx";

/** Which notification channels receive this check's alerts, with a link to manage them. */
export function ChannelsSection({
  channels,
  selectedIds,
  onToggle,
}: {
  readonly channels: ReadonlyArray<Channel>;
  readonly selectedIds: ReadonlyArray<string>;
  readonly onToggle: (channelId: string) => void;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-board-edge bg-board p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-board-ink">
            Notification channels
          </h2>
          <p className="mt-0.5 text-xs text-board-dim">
            Choose which channels receive down, fail, and recovery alerts for this check.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate(paths.channels())}
          className="text-xs font-medium text-board-amber hover:text-board-amber"
        >
          Manage channels
        </button>
      </div>

      <ChannelPicker channels={channels} selectedIds={selectedIds} onToggle={onToggle} />
    </section>
  );
}
