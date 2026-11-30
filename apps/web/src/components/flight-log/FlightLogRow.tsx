import { useState } from "preact/hooks";

import type { PingEventTone } from "#lib/board.ts";
import { describePingEvent } from "#lib/board.ts";
import { formatDurationMs, formatRelativeTime, formatTimestamp, pad2 } from "#lib/format.ts";
import type { Ping } from "#lib/schemas.ts";

const EVENT_TEXT: Record<PingEventTone, string> = {
  arrived: "text-board-green",
  late: "text-board-amber",
  departed: "text-board-blue",
  failed: "text-board-red",
};

const BODY_PREVIEW_CHARS = 240;

const formatLogTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const month = date.toLocaleString(undefined, { month: "short" }).toUpperCase();
  return `${pad2(date.getDate())} ${month} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

/** One ping in the flight log, with a duration bar scaled to `maxDurationMs`. */
export function FlightLogRow({
  ping,
  now,
  maxDurationMs,
}: {
  readonly ping: Ping;
  readonly now: Date;
  readonly maxDurationMs: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const event = describePingEvent(ping);
  const body = ping.body && ping.body.length > 0 ? ping.body : null;
  const note = [ping.remoteIp, ping.userAgent].filter(Boolean).join(" · ");
  const barWidth =
    ping.durationMs !== null && maxDurationMs > 0
      ? Math.max(2, Math.round((ping.durationMs / maxDurationMs) * 108))
      : 0;

  return (
    <li className="border-b border-board-row py-3 text-sm">
      <div className="grid grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 px-1.5 sm:grid-cols-[144px_108px_176px_minmax(0,1fr)]">
        <time
          dateTime={ping.receivedAt}
          title={`${formatTimestamp(ping.receivedAt)} (${formatRelativeTime(ping.receivedAt, now)})`}
          className="whitespace-nowrap text-board-ink"
        >
          {formatLogTime(ping.receivedAt)}
        </time>
        <span className={`font-bold tracking-[0.12em] ${EVENT_TEXT[event.tone]}`}>
          {event.label}
        </span>
        <span className="hidden items-center gap-2.5 whitespace-nowrap sm:flex">
          {ping.durationMs === null ? (
            <span className="text-board-dim">—</span>
          ) : (
            <>
              <span
                className="block h-2 rounded-[1.5px] bg-board-amber/80"
                style={{ width: `${barWidth}px` }}
              />
              {formatDurationMs(ping.durationMs)}
            </>
          )}
        </span>
        <span className="truncate text-right text-board-dim sm:text-left" title={note}>
          <span className="sm:hidden">
            {ping.durationMs !== null && `${formatDurationMs(ping.durationMs)} `}
          </span>
          {note || "—"}
        </span>
      </div>

      {body && (
        <div className="mt-2 px-1.5">
          <pre className="max-h-72 overflow-auto rounded border border-board-edge p-3 text-xs leading-6 whitespace-pre-wrap break-words text-board-ink/90 sm:text-[13px]">
            {expanded || body.length <= BODY_PREVIEW_CHARS
              ? body
              : `${body.slice(0, BODY_PREVIEW_CHARS)}…`}
          </pre>
          {body.length > BODY_PREVIEW_CHARS && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="mt-1.5 text-xs tracking-[0.14em] text-board-amber hover:text-board-ink"
            >
              {expanded ? "COLLAPSE" : `SHOW FULL PAYLOAD (${body.length} CHARS)`}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
