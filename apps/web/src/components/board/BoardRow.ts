import type { Check, RunHistoryEntry } from "@pigeon/contract";
import type { Html } from "effect/ui/html";

import { SplitFlap } from "#components/SplitFlap.ts";
import {
  BOARD_STATUS_FLAP,
  BOARD_STATUS_LABELS,
  buildBoardRemark,
  formatDueClock,
} from "#lib/board.ts";

import { AppRoute } from "../../routes.ts";
import { RunStrip } from "./runs.ts";

const NAME_TILES = 18;

/** Column layout shared by board rows and the board header. */
export const BOARD_ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2.5 sm:grid-cols-[154px_minmax(0,1fr)_100px_minmax(170px,0.8fr)] sm:items-center sm:gap-x-5 lg:grid-cols-[154px_minmax(0,332px)_100px_156px_minmax(160px,1fr)] xl:grid-cols-[154px_332px_100px_156px_minmax(0,1fr)_auto]";

/** One check on the arrivals board; links to its flight log. */
export const BoardRow = <M>(
  h: Html.H<M>,
  options: {
    readonly check: Check;
    readonly runs: ReadonlyArray<RunHistoryEntry>;
    readonly now: Date;
    readonly activeTag: string | undefined;
    readonly onSelectTag: (tag: string) => M;
  },
) => {
  const { check } = options;
  const remark = buildBoardRemark(check, options.now);
  const dueClock = formatDueClock(check);
  const dueTooltip = check.status === "up" ? (remark.detail ?? undefined) : undefined;
  const remarkDetail = check.status === "up" ? null : remark.detail;

  return h.a
    .attr("href", AppRoute.CheckDetail.href({ params: { id: check.id } }))
    .class(
      BOARD_ROW_GRID,
      "rounded px-3 py-2.5 transition hover:bg-board-hover focus-visible:bg-board-selected focus-visible:outline-none",
    )
    .children(
      h.div
        .class("col-span-2 row-start-1 min-w-0 overflow-hidden sm:col-span-1 sm:col-start-2")
        .children(
          SplitFlap(h, {
            key: `name-${check.id}`,
            props: { text: check.name, width: NAME_TILES, className: "text-board-ink" },
          }),
        ),
      h.div.class("col-start-1 row-start-2 sm:row-start-1").children(
        SplitFlap(h, {
          key: `status-${check.id}`,
          props: {
            text: BOARD_STATUS_LABELS[check.status],
            width: 8,
            className: BOARD_STATUS_FLAP[check.status],
          },
        }),
      ),
      h.div
        .attr("title", dueTooltip)
        .class(
          "col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start",
        )
        .children(
          SplitFlap(h, {
            key: `due-${check.id}`,
            props: {
              text: dueClock,
              width: 5,
              className: dueClock === "--:--" ? "text-[#5b5851]" : "text-board-ink",
            },
          }),
        ),
      h.div
        .class(
          "col-start-2 row-start-3 self-center justify-self-end sm:col-start-4 sm:row-start-2 sm:justify-self-start lg:col-start-4 lg:row-start-1",
        )
        .children(RunStrip(h, options.runs)),
      h.div
        .class(
          "col-start-1 row-start-3 min-w-0 text-[13px] leading-snug text-board-ink sm:col-start-4 sm:row-start-1 lg:col-start-5",
        )
        .children(
          h.div.class("truncate").children(remark.text),
          remarkDetail &&
            h.div.class("mt-0.5 truncate text-xs text-board-dim").children(remarkDetail),
        ),
      check.tags.length > 0 &&
        h.div
          .class(
            "col-span-2 row-start-4 flex flex-wrap items-center gap-1.5 sm:col-span-3 sm:col-start-1 sm:row-start-2 lg:col-span-1 lg:col-start-5 lg:row-start-2 xl:col-start-6 xl:row-start-1 xl:justify-end",
          )
          .children(
            check.tags.map((tag) => {
              const isActive = options.activeTag === tag;
              // The row is a link: the tag stops the click from following it.
              return h.button
                .key(tag)
                .attr("type", "button")
                .attr("aria-pressed", isActive ? "true" : "false")
                .class(
                  "rounded border px-1.5 py-0.5 text-xs transition",
                  isActive
                    ? "border-board-amber/50 bg-board-amber/15 text-board-amber"
                    : "border-transparent text-board-dim hover:text-board-amber",
                )
                .on("click", options.onSelectTag(tag), { preventDefault: true })
                .children(`#${tag}`);
            }),
          ),
    );
};
