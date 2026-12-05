import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { pad2 } from "#lib/format.ts";

import { clockTicks } from "./clock.ts";

export const BoardClockMessage = UiSchema.TaggedEnum({
  TickedClock: { now: Schema.Number },
});

const formatClock = (now: number | null): string => {
  if (now === null) {
    return "--:--:--";
  }
  const date = new Date(now);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
};

/** Ticking local-time clock in the board header. */
export const BoardClock = Html.component({
  name: "BoardClock",
  model: Schema.Struct({ now: Schema.NullOr(Schema.Number) }),
  message: BoardClockMessage,
}).make({
  init: () => ({ now: null }),
  update: {
    TickedClock: ($, { now }) => $.evolve({ now: () => now }),
  },
  subscriptions: () => [
    clockTicks("clock", "1 second", (now) => BoardClockMessage.TickedClock({ now })),
  ],
  view: (h, { now }) =>
    h.div
      .class("text-right")
      .children(
        h.div.class("text-xs font-medium text-board-dim").children("LOCAL TIME"),
        h.time
          .class("text-2xl font-bold text-board-ink tabular-nums sm:text-3xl")
          .children(formatClock(now)),
      ),
});
