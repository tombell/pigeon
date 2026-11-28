import { paths } from "../../lib/router.ts";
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
    <section className="space-y-3 rounded-xl border border-board-edge bg-board p-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-bold tracking-[0.26em] text-board-amber uppercase">
            Notification channels
          </h2>
          <p className="mt-1 text-xs text-board-dim">
            Choose which channels receive down, fail, and recovery alerts for this check.
          </p>
        </div>
        <a
          href={paths.channels()}
          className="text-[10.5px] tracking-[0.16em] text-board-amber uppercase transition hover:text-board-ink"
        >
          Manage channels
        </a>
      </div>

      <ChannelPicker channels={channels} selectedIds={selectedIds} onToggle={onToggle} />
    </section>
  );
}
