import type { ApiCallError } from "../../lib/api.ts";
import { formatTimestamp } from "../../lib/format.ts";
import type { SchedulePreviewState } from "../../lib/useSchedulePreview.ts";

/**
 * Next expected pings and grace deadlines for the schedule being edited, or why there are none.
 * Cron and timezone errors are shown under their fields instead, so they are not repeated here.
 */
export function SchedulePreviewPanel({
  preview,
  scheduleError,
  timezone,
}: {
  readonly preview: SchedulePreviewState;
  readonly scheduleError: ApiCallError | null;
  /** Timezone to display times in (cron schedules); local time when undefined. */
  readonly timezone: string | undefined;
}) {
  return (
    <div className="rounded-md border border-board-edge bg-board p-3.5">
      <h3 className="text-[10px] font-bold tracking-[0.22em] text-board-amber uppercase">
        Next-run &amp; deadline preview
      </h3>
      {preview.occurrences ? (
        <div className="mt-2.5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-board-edge text-[10px] tracking-[0.18em] text-board-dim uppercase">
                <th className="pb-1.5 pr-4 font-normal">#</th>
                <th className="pb-1.5 pr-4 font-normal">
                  Expected ping{timezone ? ` (${timezone})` : ""}
                </th>
                <th className="pb-1.5 font-normal">
                  Grace deadline{timezone ? ` (${timezone})` : ""}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-board-row text-xs text-board-ink">
              {preview.occurrences.map((item, idx) => (
                <tr key={item.expectedAt}>
                  <td className="py-1.5 pr-4 text-board-faint">{idx + 1}</td>
                  <td className="py-1.5 pr-4" title={item.expectedAt}>
                    {formatTimestamp(item.expectedAt, timezone)}
                  </td>
                  <td className="py-1.5 text-board-amber" title={item.graceEndsAt}>
                    {formatTimestamp(item.graceEndsAt, timezone)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-2 text-xs text-board-dim">
          {scheduleError && scheduleError.field !== "cronExpr" && scheduleError.field !== "timezone"
            ? scheduleError.message
            : preview.loading
              ? "Calculating upcoming deadlines…"
              : "Enter a valid schedule and positive grace duration to preview upcoming deadlines."}
        </p>
      )}
    </div>
  );
}
