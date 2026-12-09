import type { Html } from "effect/ui/html";

import { RUN_HISTORY_LENGTH } from "#lib/queries.ts";

import { BOARD_ROW_GRID } from "./board/BoardRow.ts";
import { RunCell } from "./board/runs.ts";
import { BoardClock } from "./BoardClock.ts";
import { GateCell } from "./flight-log/GateCell.ts";
import { BoardPanel } from "./ui.ts";

// Loading placeholders that reserve each page's layout. The whole-page skeletons carry
// `skeleton-enter`, which keeps them invisible for their first 150ms, so fast responses paint
// straight away without a flash.

/** Pulsing dark-board placeholder bar that reserves text or control space while loading. */
export const SkeletonBar = <M>(h: Html.H<M>, className: string) =>
  h.span.attr("aria-hidden", "true").class("skeleton-bar block", className);

const range = (count: number): ReadonlyArray<number> => Array.from({ length: count }, (_, i) => i);

/** Fixed-width blank split-flap bezel matching `SplitFlap` dimensions. */
const FlapSkeleton = <M>(h: Html.H<M>, width: number) =>
  h.span
    .attr("aria-hidden", "true")
    .class("flap-row skeleton-flap inline-flex gap-0.5")
    .children(
      range(width).map((index) => h.span.key(String(index)).class("flap-tile").children(" ")),
    );

/** Recessed run-meter placeholder matching `RunStrip` dimensions. */
const RunStripSkeleton = <M>(h: Html.H<M>) =>
  h.span
    .attr("aria-hidden", "true")
    .class("run-meter-bezel skeleton-flap")
    .children(
      range(RUN_HISTORY_LENGTH).map((index) => RunCell(h, { outcome: "empty" }).key(String(index))),
    );

/** Reserved status filter bar shown while the dashboard summary is loading. */
const StatusBarSkeleton = <M>(h: Html.H<M>) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      "mt-5 flex min-h-10.5 flex-wrap items-center gap-2 rounded-md border border-board-edge px-2 py-1.5",
    )
    .children(SkeletonBar(h, "h-6 w-20"), SkeletonBar(h, "h-6 w-16"), SkeletonBar(h, "h-6 w-24"));

/** Placeholder rows matching `BoardRow` geometry on the Arrivals board. */
export const BoardRowsSkeleton = <M>(h: Html.H<M>, count = 4) =>
  h.div
    .class("mt-2 divide-y divide-board-row")
    .attr("role", "status")
    .attr("aria-label", "Loading checks")
    .attr("aria-busy", "true")
    .children(
      range(count).map((index) =>
        h.div
          .key(String(index))
          .class(BOARD_ROW_GRID, "rounded px-3 py-2.5")
          .children(
            h.div
              .class("col-span-2 row-start-1 min-w-0 overflow-hidden sm:col-span-1 sm:col-start-2")
              .children(FlapSkeleton(h, 18)),
            h.div.class("col-start-1 row-start-2 sm:row-start-1").children(FlapSkeleton(h, 8)),
            h.div
              .class(
                "col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start",
              )
              .children(FlapSkeleton(h, 5)),
            h.div
              .class(
                "col-start-2 row-start-3 self-center justify-self-end sm:col-start-4 sm:row-start-2 sm:justify-self-start lg:col-start-4 lg:row-start-1",
              )
              .children(RunStripSkeleton(h)),
            h.div
              .class("col-start-1 row-start-3 min-w-0 sm:col-start-4 sm:row-start-1 lg:col-start-5")
              .children(SkeletonBar(h, "h-4 w-32")),
            h.div
              .class("hidden items-center justify-end gap-2 xl:col-start-6 xl:row-start-1 xl:flex")
              .children(SkeletonBar(h, "h-4 w-14"), SkeletonBar(h, "h-4 w-10")),
          ),
      ),
    );

/** The Arrivals board column headings. */
export const BoardHeader = <M>(h: Html.H<M>) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      BOARD_ROW_GRID,
      "mt-5 hidden border-b border-board-edge px-3 pb-2 text-xs font-medium text-board-dim sm:grid",
    )
    .children(
      h.div("STATUS"),
      h.div("CHECK"),
      h.div("DUE"),
      h.div.class("hidden lg:block").children(`LAST ${RUN_HISTORY_LENGTH} RUNS`),
      h.div("REMARKS"),
      h.div.class("hidden text-right xl:block").children("TAGS"),
    );

const PAGE_TITLE_CLASS =
  "text-2xl leading-tight font-bold text-board-amber uppercase sm:text-[28px]";

/** The Arrivals heading row with the ticking clock. */
export const ArrivalsHeading = <M>(h: Html.H<M>) =>
  h.div
    .class("flex flex-wrap items-center justify-between gap-4 sm:min-h-13")
    .children(h.h1.class(PAGE_TITLE_CLASS).children("ARRIVALS"), BoardClock(h, {}));

/** Full Arrivals board skeleton used while the board first loads. */
export const ChecksOverviewSkeleton = <M>(h: Html.H<M>) =>
  BoardPanel(h, { padding: "board", className: "skeleton-enter font-board text-board-ink" })
    .attr("aria-label", "Arrivals board")
    .children(
      ArrivalsHeading(h),
      StatusBarSkeleton(h),
      h.div.class("mt-4 flex flex-wrap items-center gap-3").children(
        h.input
          .attrs({
            type: "search",
            placeholder: "FILTER BY NAME",
            "aria-label": "Filter checks",
          })
          .disabled(true)
          .class(
            "w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink placeholder-board-faint opacity-60 outline-none sm:max-w-sm",
          ),
        h.span.class("ml-auto text-xs text-board-dim opacity-60").children("REFRESH"),
      ),
      BoardHeader(h),
      BoardRowsSkeleton(h),
    );

/** Placeholder rows matching `FlightLogRow` geometry in ping history. */
export const FlightLogRowsSkeleton = <M>(h: Html.H<M>, count = 5) =>
  h.ul
    .attr("role", "status")
    .attr("aria-label", "Loading ping history")
    .attr("aria-busy", "true")
    .children(
      range(count).map((index) =>
        h.li
          .key(String(index))
          .class("border-b border-board-row py-3 text-sm")
          .children(
            h.div
              .class(
                "grid grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 px-1.5 sm:grid-cols-[144px_108px_176px_minmax(0,1fr)]",
              )
              .children(
                SkeletonBar(h, "h-4 w-28"),
                SkeletonBar(h, "h-4 w-16"),
                SkeletonBar(h, "hidden h-4 w-24 sm:block"),
                SkeletonBar(h, "ml-auto h-4 w-32 sm:ml-0 sm:w-44"),
              ),
          ),
      ),
    );

/** The ping history column headings. */
export const FlightLogHeader = <M>(h: Html.H<M>) =>
  h.div
    .attr("aria-hidden", "true")
    .class(
      "mt-4 hidden grid-cols-[144px_108px_176px_minmax(0,1fr)] gap-x-4 border-b border-board-edge px-1.5 pb-2 text-xs font-medium text-board-dim sm:grid",
    )
    .children(h.div("TIME"), h.div("EVENT"), h.div("DURATION"), h.div("NOTE"));

/** Full Flight Log skeleton matching the check page geometry. */
export const CheckDetailSkeleton = <M>(h: Html.H<M>) =>
  BoardPanel(h, { padding: "board", className: "skeleton-enter font-board text-board-ink" })
    .attr("aria-label", "Loading flight log")
    .children(
      h.div
        .class("flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between")
        .children(
          h.div
            .class("min-w-0")
            .children(
              h.span.class("inline-block text-xs text-board-dim").children("← ARRIVALS"),
              h.div.class("mt-2.5 text-sm font-bold text-board-amber").children("FLIGHT LOG"),
              h.div
                .class("mt-2.5 flex flex-wrap items-center gap-3.5")
                .children(FlapSkeleton(h, 14), FlapSkeleton(h, 8)),
            ),
          h.div
            .attr("aria-hidden", "true")
            .class("flex flex-wrap items-center gap-2.5 sm:shrink-0")
            .children(
              SkeletonBar(h, "h-9 w-20 rounded-lg"),
              SkeletonBar(h, "h-9 w-16 rounded-lg"),
              SkeletonBar(h, "h-9 w-20 rounded-lg"),
            ),
        ),
      h.div.class("mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4").children(
        GateCell(h, {
          label: "SCHEDULE",
          detail: [SkeletonBar(h, "h-3.5 w-24")],
          children: [SkeletonBar(h, "my-0.5 h-5 w-24")],
        }),
        GateCell(h, {
          label: "LAST WORD",
          detail: [SkeletonBar(h, "h-3.5 w-28")],
          children: [SkeletonBar(h, "my-0.5 h-5 w-20")],
        }),
        GateCell(h, {
          label: "NEXT DUE",
          detail: [SkeletonBar(h, "h-3.5 w-28")],
          children: [SkeletonBar(h, "my-0.5 h-5 w-20")],
        }),
        GateCell(h, {
          label: "SEND WORD TO",
          detail: [SkeletonBar(h, "h-3.5 w-24")],
          children: [SkeletonBar(h, "my-0.5 h-5 w-28")],
        }),
      ),
      h.div
        .class(
          "mt-3.5 flex items-center gap-3 rounded-md border border-board-edge px-4 py-2.5 text-sm",
        )
        .children(
          h.span.class("text-xs font-medium text-board-dim").children("PING"),
          SkeletonBar(h, "h-4 flex-1 max-w-md"),
          SkeletonBar(h, "h-7 w-14 rounded-md"),
        ),
      h.div
        .class(
          "mt-3.5 rounded-md border border-board-edge px-4 py-2.5 text-xs font-medium text-board-dim",
        )
        .children("▸ INTEGRATION SNIPPETS"),
      h.div
        .class(
          "mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-board-edge pt-5",
        )
        .children(
          h.h2.class("text-sm font-bold text-board-amber").children("PING HISTORY"),
          h.div
            .attr("aria-hidden", "true")
            .class("flex flex-wrap items-center gap-1.5")
            .children(
              SkeletonBar(h, "h-7 w-12"),
              SkeletonBar(h, "h-7 w-16"),
              SkeletonBar(h, "h-7 w-20"),
            ),
        ),
      FlightLogHeader(h),
      FlightLogRowsSkeleton(h),
    );

/** Placeholder cards matching `ChannelCard` geometry on the Channels page. */
const ChannelCardsSkeleton = <M>(h: Html.H<M>, count = 3) =>
  h.div
    .class("mt-5 divide-y divide-board-row border-t border-board-edge")
    .attr("role", "status")
    .attr("aria-label", "Loading channels")
    .attr("aria-busy", "true")
    .children(
      range(count).map((index) =>
        h.div
          .key(String(index))
          .class("rounded px-2 py-4")
          .children(
            h.div
              .class("flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between")
              .children(
                h.div
                  .class("min-w-0 flex-1")
                  .children(
                    h.div
                      .class("flex flex-wrap items-center gap-2.5")
                      .children(
                        SkeletonBar(h, "h-5 w-36"),
                        SkeletonBar(h, "h-5 w-16"),
                        SkeletonBar(h, "h-5 w-16"),
                      ),
                    SkeletonBar(h, "mt-2.5 h-4 w-64 max-w-full"),
                  ),
                h.div
                  .attr("aria-hidden", "true")
                  .class("flex flex-wrap items-center gap-2.5 sm:shrink-0")
                  .children(
                    SkeletonBar(h, "h-8 w-20 rounded-lg"),
                    SkeletonBar(h, "h-8 w-24 rounded-lg"),
                    SkeletonBar(h, "h-8 w-14 rounded-lg"),
                    SkeletonBar(h, "h-8 w-18 rounded-lg"),
                  ),
              ),
          ),
      ),
    );

export const ChannelsViewSkeleton = <M>(h: Html.H<M>) =>
  BoardPanel(h, { padding: "board", className: "skeleton-enter font-board text-board-ink" })
    .attr("aria-label", "Notification channels")
    .children(
      h.div
        .class("flex flex-wrap items-center justify-between gap-4 sm:min-h-13")
        .children(
          h.h1.class(PAGE_TITLE_CLASS).children("Notification channels"),
          SkeletonBar(h, "h-10 w-32 rounded-lg"),
        ),
      ChannelCardsSkeleton(h),
    );

/** Full check form skeleton matching the check form geometry. */
export const CheckFormSkeleton = <M>(h: Html.H<M>, isEditing: boolean) =>
  h.div
    .class("skeleton-enter mx-auto max-w-4xl space-y-6")
    .attr("role", "status")
    .attr("aria-label", isEditing ? "Loading check" : "Loading form")
    .attr("aria-busy", "true")
    .children(
      h.div(
        h.span
          .class("inline-block text-xs text-board-dim")
          .children(isEditing ? "← FLIGHT LOG" : "← ARRIVALS"),
        h.h1
          .class("mt-2.5 text-2xl font-bold text-board-amber uppercase sm:text-[28px]")
          .children(isEditing ? "Edit check" : "Create check"),
        h.p
          .class("mt-1 text-xs text-board-dim uppercase")
          .children("Schedule, grace window and alert channels"),
      ),
      BoardPanel(h, { className: "space-y-4" }).children(
        SkeletonBar(h, "h-4 w-24"),
        SkeletonBar(h, "h-10 w-full rounded-md"),
        SkeletonBar(h, "h-20 w-full rounded-md"),
        SkeletonBar(h, "h-10 w-2/3 rounded-md"),
      ),
      BoardPanel(h, { className: "space-y-4" }).children(
        SkeletonBar(h, "h-4 w-28"),
        SkeletonBar(h, "h-10 w-56 rounded-md"),
        h.div
          .class("grid grid-cols-1 gap-4 sm:grid-cols-2")
          .children(
            SkeletonBar(h, "h-10 w-full rounded-md"),
            SkeletonBar(h, "h-10 w-full rounded-md"),
          ),
        SkeletonBar(h, "h-36 w-full rounded-md"),
      ),
      BoardPanel(h, { className: "space-y-4" }).children(
        SkeletonBar(h, "h-4 w-40"),
        SkeletonBar(h, "h-12 w-full rounded-md"),
        SkeletonBar(h, "h-12 w-full rounded-md"),
      ),
    );
