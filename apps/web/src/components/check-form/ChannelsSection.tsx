import { BoardPanel } from "#components/BoardPanel.tsx";
import { Button } from "#components/Button.tsx";
import { paths } from "#lib/router.ts";
import type { Channel } from "#lib/schemas.ts";

import { ChannelPicker } from "./ChannelPicker.tsx";

/** Which notification channels receive this check's alerts, with a shortcut to add a new one. */
export function ChannelsSection({
  channels,
  selectedIds,
  onToggle,
  onAddChannel,
}: {
  readonly channels: ReadonlyArray<Channel>;
  readonly selectedIds: ReadonlyArray<string>;
  readonly onToggle: (channelId: string) => void;
  readonly onAddChannel: () => void;
}) {
  return (
    <BoardPanel className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-board-amber uppercase">Notification channels</h2>
          <p className="mt-1.5 text-sm text-board-dim">
            Choose which channels receive down, fail, and recovery alerts for this check.
          </p>
        </div>
        <div className="flex items-center gap-4">
          {/* Opens in a new tab so following it never discards the check being edited. */}
          <a
            href={paths.channels()}
            target="_blank"
            rel="noopener"
            className="text-xs text-board-amber uppercase transition hover:text-board-ink"
          >
            Manage channels ↗
          </a>
          {channels.length > 0 && (
            <Button variant="secondary" size="sm" onClick={onAddChannel}>
              + New channel
            </Button>
          )}
        </div>
      </div>

      {channels.length === 0 ? (
        <div className="rounded-md border border-dashed border-board-edge bg-board p-5 text-sm text-board-dim">
          <p>No notification channels yet. Add an email address or webhook to receive alerts.</p>
          <Button variant="primary" size="sm" className="mt-4" onClick={onAddChannel}>
            + New channel
          </Button>
        </div>
      ) : (
        <ChannelPicker channels={channels} selectedIds={selectedIds} onToggle={onToggle} />
      )}
    </BoardPanel>
  );
}
