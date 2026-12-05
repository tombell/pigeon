import { Ping } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { PingEventTone } from "#lib/board.ts";
import { describePingEvent } from "#lib/board.ts";
import { formatDurationMs, formatRelativeTime, formatTimestamp, pad2 } from "#lib/format.ts";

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

export const FlightLogRowMessage = UiSchema.TaggedEnum({
  ToggledPayload: {},
});

/** One ping in the flight log, with a duration bar scaled to `maxDurationMs`. */
export const FlightLogRow = Html.component({
  name: "FlightLogRow",
  props: Schema.Struct({ ping: Ping, now: Schema.Number, maxDurationMs: Schema.Number }),
  model: Schema.Struct({ expanded: Schema.Boolean }),
  message: FlightLogRowMessage,
}).make({
  init: () => ({ expanded: false }),
  update: {
    ToggledPayload: ($) => $.evolve({ expanded: (expanded) => !expanded }),
  },
  view: (h, { expanded }) => {
    const { ping, now, maxDurationMs } = h.props;
    const event = describePingEvent(ping);
    const body = ping.body !== null && ping.body.length > 0 ? ping.body : null;
    const note = [ping.remoteIp, ping.userAgent].filter(Boolean).join(" · ");
    const barWidth =
      ping.durationMs !== null && maxDurationMs > 0
        ? Math.max(2, Math.round((ping.durationMs / maxDurationMs) * 108))
        : 0;

    return h.li.class("border-b border-board-row py-3 text-sm").children(
      h.div
        .class(
          "grid grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 px-1.5 sm:grid-cols-[144px_108px_176px_minmax(0,1fr)]",
        )
        .children(
          h.time
            .attr("datetime", ping.receivedAt)
            .attr(
              "title",
              `${formatTimestamp(ping.receivedAt)} (${formatRelativeTime(ping.receivedAt, new Date(now))})`,
            )
            .class("whitespace-nowrap text-board-ink")
            .children(formatLogTime(ping.receivedAt)),
          h.span.class("font-bold", EVENT_TEXT[event.tone]).children(event.label),
          h.span
            .class("hidden items-center gap-2.5 whitespace-nowrap sm:flex")
            .children(
              ping.durationMs === null
                ? h.span.class("text-board-dim").children("—")
                : [
                    h.span
                      .class("block h-2 rounded-[1.5px] bg-board-amber/80")
                      .style({ width: `${barWidth}px` }),
                    formatDurationMs(ping.durationMs),
                  ],
            ),
          h.span
            .class("truncate text-right text-board-dim sm:text-left")
            .attr("title", note)
            .children(
              h.span
                .class("sm:hidden")
                .children(ping.durationMs !== null && `${formatDurationMs(ping.durationMs)} `),
              note || "—",
            ),
        ),
      body !== null &&
        h.div.class("mt-2 px-1.5").children(
          h.pre
            .class(
              "max-h-72 overflow-auto rounded border border-board-edge p-3 font-mono text-xs leading-6 whitespace-pre-wrap break-words text-board-ink/90 sm:text-[13px]",
            )
            .children(
              expanded || body.length <= BODY_PREVIEW_CHARS
                ? body
                : `${body.slice(0, BODY_PREVIEW_CHARS)}…`,
            ),
          body.length > BODY_PREVIEW_CHARS &&
            h.button
              .attr("type", "button")
              .class("mt-1.5 text-xs text-board-amber hover:text-board-ink")
              .on("click", FlightLogRowMessage.ToggledPayload())
              .children(expanded ? "COLLAPSE" : `SHOW FULL PAYLOAD (${body.length} CHARS)`),
        ),
    );
  },
});
