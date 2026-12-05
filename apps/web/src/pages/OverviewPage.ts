import { CheckStatus } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { Command, Component, Head, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { BoardRow } from "#components/board/BoardRow.ts";
import { RunLegend } from "#components/board/runs.ts";
import { clockTicks } from "#components/clock.ts";
import {
  ArrivalsHeading,
  BoardHeader,
  BoardRowsSkeleton,
  ChecksOverviewSkeleton,
  StatusBarSkeleton,
} from "#components/Skeleton.ts";
import { BoardPanel, Button, ErrorBanner } from "#components/ui.ts";
import { PigeonApi } from "#lib/api.ts";
import {
  BOARD_STATUS_LABELS,
  BOARD_STATUS_ORDER,
  BOARD_STATUS_TEXT,
  buildDocumentTitle,
  sortChecksForBoard,
} from "#lib/board.ts";
import type { CheckListFilters } from "#lib/queries.ts";
import { ChecksTag, GetDashboardSummary, GetRunHistory, ListChecks } from "#lib/queries.ts";
import { errorOf, isPending, valueOf } from "#lib/results.ts";

import { AppNavigation, AppRoute } from "../routes.ts";

const OverviewRoute = AppRoute.subset(["Overview"]);
type OverviewRoute = typeof OverviewRoute.Type;

const SEARCH_DEBOUNCE = "300 millis";

/** The list filters in a route's search, trimmed, with blanks left out. */
export const filtersOf = (search: OverviewRoute["search"]): CheckListFilters => {
  const q = search.q?.trim();
  const tag = search.tag?.trim();
  return { status: search.status, search: q || undefined, tag: tag || undefined };
};

export const OverviewPageMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { text: Schema.String },
  SettledSearch: { text: Schema.String },
  SelectedStatus: { status: Schema.optional(CheckStatus) },
  SelectedTag: { tag: Schema.optional(Schema.String) },
  ClickedClearFilters: {},
  ClickedRefresh: {},
  ClickedCreateFirstCheck: {},
  TickedClock: { now: Schema.Number },
  SettledBoardQuery: {},
});

/** Refetches the board: every list, the summary and the run history. */
export class RefreshBoard extends Command.Service<RefreshBoard>()("pigeon/RefreshBoard", {
  invalidates: () => [ChecksTag],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

/** Waits for typing to pause. `switch` restarts the wait on every keystroke. */
export const DebounceSearch = Command.make(
  "DebounceSearch",
  { args: { text: Schema.String }, mode: "switch" },
  ({ text }) =>
    Effect.sleep(SEARCH_DEBOUNCE).pipe(Effect.as(OverviewPageMessage.SettledSearch({ text }))),
);

const settledBoardQuery = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  isPending(result) ? undefined : OverviewPageMessage.SettledBoardQuery();

export const OverviewPageNoDeps = Html.component({
  name: "OverviewPage",
  props: Schema.Struct({ route: OverviewRoute }),
  model: Schema.Struct({
    /**
     * The search box keeps its own text, so spaces survive typing, and writes the URL once
     * typing pauses, which also avoids a request per keystroke.
     */
    searchText: Schema.String,
    /** The `q` this page last wrote. A different `q` in the URL came from elsewhere. */
    committedSearch: Schema.String,
    now: Schema.NullOr(Schema.Number),
    /** Set once the board has loaded, so later filter changes skeleton only the rows. */
    loadedOnce: Schema.Boolean,
  }),
  message: OverviewPageMessage,
  queries: {
    checks: {
      query: ListChecks,
      args: ({ props }) => filtersOf(props.route.search),
      // Another filter's rows would mislead: show the row skeleton instead.
      dropPrevious: true,
      onChange: settledBoardQuery,
    },
    summary: { query: GetDashboardSummary, args: () => ({}), onChange: settledBoardQuery },
    // The run strip is secondary: its errors are not surfaced, rows just show no history.
    runs: { query: GetRunHistory, args: () => ({}) },
  },
}).make({
  init: ($) => ({
    searchText: $.props.route.search.q ?? "",
    committedSearch: $.props.route.search.q ?? "",
    now: null,
    loadedOnce: false,
  }),
  update: ($, message) => {
    const patch = (search: Router.SearchPatch<OverviewRoute>) =>
      Router.patchSearch(AppRoute, $.props.route, search).pipe(Command.asNoop);
    return OverviewPageMessage.match(message, {
      UpdatedSearch: ({ text }) =>
        $.evolve({ searchText: text, committedSearch: $.props.route.search.q ?? "" }).run(
          DebounceSearch.make({ text }),
        ),
      SettledSearch: ({ text }) => {
        const trimmed = text.trim();
        return text !== $.model.searchText || trimmed === ($.props.route.search.q ?? "")
          ? $.model
          : $.evolve({ committedSearch: trimmed }).run(patch({ q: trimmed || undefined }));
      },
      SelectedStatus: ({ status }) => $.run(patch({ status })),
      SelectedTag: ({ tag }) => $.run(patch({ tag })),
      ClickedClearFilters: () =>
        $.evolve({ searchText: "", committedSearch: "" }).run(
          patch({ status: undefined, q: undefined, tag: undefined }),
        ),
      ClickedRefresh: () => $.run(RefreshBoard.make()),
      ClickedCreateFirstCheck: () => $.run(AppNavigation.CheckNew.push().pipe(Command.asNoop)),
      TickedClock: ({ now }) => $.evolve({ now: () => now }),
      SettledBoardQuery: () =>
        isPending($.queries.checks) || isPending($.queries.summary)
          ? $.model
          : $.evolve({ loadedOnce: true }),
    });
  },
  // Refresh relative times between data reloads.
  subscriptions: () => [
    clockTicks("now", "10 seconds", (now) => OverviewPageMessage.TickedClock({ now })),
  ],
  head: ({ queries }) => [
    Head.title(buildDocumentTitle("Arrivals", valueOf(queries.summary)?.counts.down ?? 0)),
  ],
  view: (h, model) => {
    const { search } = h.props.route;
    const checks = h.queries.checks;
    const summary = h.queries.summary;

    if (!model.loadedOnce && (isPending(checks) || isPending(summary))) {
      return ChecksOverviewSkeleton(h);
    }

    // A `q` the page didn't write came from navigation: show it instead of the stale draft.
    // While the page's own write is on its way, the URL still holds the old `q`: keep the draft.
    const showDraft =
      (search.q ?? "") === model.committedSearch ||
      (h.isRunning(Router.PatchSearch) && model.searchText.trim() === model.committedSearch);
    const searchText = showDraft ? model.searchText : (search.q ?? "");
    const statusFilter = search.status;
    const activeTag = search.tag;
    const counts = valueOf(summary)?.counts;
    const runsByCheck = new Map(
      valueOf(h.queries.runs)?.histories.map((history) => [history.checkId, history.runs]),
    );
    const error = errorOf(checks) ?? errorOf(summary);
    const rows = sortChecksForBoard(valueOf(checks)?.checks ?? []);
    const hasActiveFilters =
      statusFilter !== undefined || searchText.trim().length > 0 || activeTag !== undefined;
    const now = new Date(model.now ?? Date.now());

    return BoardPanel(h, { padding: "board", className: "font-board text-board-ink" })
      .attr("aria-label", "Arrivals board")
      .children(
        ArrivalsHeading(h),
        counts !== undefined
          ? h.nav
              .attr("aria-label", "Filter by status")
              .class(
                "mt-5 flex min-h-10.5 flex-wrap items-center gap-x-1.5 gap-y-1.5 rounded-md border border-board-edge px-2 py-1.5 text-sm",
              )
              .children(
                BOARD_STATUS_ORDER.map((status) => {
                  const count = counts[status];
                  const active = statusFilter === status;
                  if (count === 0 && !active) {
                    return null;
                  }
                  return h.button
                    .key(status)
                    .attr("type", "button")
                    .attr("aria-pressed", active ? "true" : "false")
                    .class(
                      "rounded px-2.5 py-1 transition",
                      active
                        ? "bg-board-selected text-board-ink"
                        : "text-board-dim hover:text-board-ink",
                    )
                    .on("click", OverviewPageMessage.SelectedStatus(active ? {} : { status }))
                    .children(
                      h.b.class("font-bold", BOARD_STATUS_TEXT[status]).children(String(count)),
                      ` ${BOARD_STATUS_LABELS[status]}`,
                    );
                }),
                counts.total === 0 &&
                  h.span.class("px-2.5 py-1 text-board-dim").children("NO CHECKS"),
              )
          : isPending(summary) && StatusBarSkeleton(h),
        h.div.class("mt-4 flex flex-wrap items-center gap-3").children(
          h.input
            .attrs({ type: "search", placeholder: "FILTER BY NAME", "aria-label": "Filter checks" })
            .value(searchText)
            .class(
              "w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber sm:max-w-sm",
            )
            .on("input", ({ value }) => OverviewPageMessage.UpdatedSearch({ text: value })),
          activeTag !== undefined &&
            h.span
              .class(
                "inline-flex items-center gap-1.5 rounded-md border border-board-amber/40 bg-board-amber/10 px-3 py-1.5 text-xs text-board-amber",
              )
              .children(
                h.span(`#${activeTag}`),
                h.button
                  .attr("type", "button")
                  .attr("aria-label", `Remove tag filter ${activeTag}`)
                  .class(
                    "rounded px-1 text-board-amber/80 transition hover:bg-board-amber/20 hover:text-board-ink",
                  )
                  .on("click", OverviewPageMessage.SelectedTag({}))
                  .children("×"),
              ),
          hasActiveFilters &&
            h.button
              .attr("type", "button")
              .class("text-xs text-board-amber hover:text-board-ink")
              .on("click", OverviewPageMessage.ClickedClearFilters())
              .children("CLEAR FILTERS"),
          h.button
            .attr("type", "button")
            .class("ml-auto text-xs text-board-dim hover:text-board-ink")
            .on("click", OverviewPageMessage.ClickedRefresh())
            .children("REFRESH"),
        ),
        error !== undefined &&
          h.div.class("mt-5").children(
            ErrorBanner(h, {
              message: error.message,
              onRetry: OverviewPageMessage.ClickedRefresh(),
            }),
          ),
        BoardHeader(h),
        isPending(checks)
          ? BoardRowsSkeleton(h)
          : rows.length === 0
            ? h.div.class("py-12 text-center").children(
                h.p
                  .class("text-base text-board-ink")
                  .children(hasActiveFilters ? "NO MATCHING CHECKS" : "NO CHECKS SCHEDULED"),
                h.p
                  .class("mx-auto mt-2.5 max-w-lg text-sm leading-6 text-board-dim")
                  .children(
                    hasActiveFilters
                      ? "Try a different status, tag, or name."
                      : "Create a check to get a ping URL for a cron job, backup or systemd timer.",
                  ),
                Button(h, { variant: "primary", size: "md", className: "mt-6" })
                  .on(
                    "click",
                    hasActiveFilters
                      ? OverviewPageMessage.ClickedClearFilters()
                      : OverviewPageMessage.ClickedCreateFirstCheck(),
                  )
                  .children(hasActiveFilters ? "RESET FILTERS" : "CREATE FIRST CHECK"),
              )
            : h.div.class("mt-2 divide-y divide-board-row").children(
                rows.map((check) =>
                  BoardRow(h, {
                    check,
                    runs: runsByCheck.get(check.id) ?? [],
                    now,
                    activeTag,
                    onSelectTag: (tag) =>
                      OverviewPageMessage.SelectedTag(activeTag === tag ? {} : { tag }),
                  }).key(check.id),
                ),
              ),
        rows.length > 0 && RunLegend(h),
      );
  },
});

export const OverviewPage = OverviewPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ListChecks.layer,
      GetDashboardSummary.layer,
      GetRunHistory.layer,
      RefreshBoard.layer,
    ).pipe(Layer.provide(PigeonApi.layer)),
  ),
);
