import { useStore } from "@nanostores/preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { BoardClock } from "#components/board/BoardClock.tsx";
import { BOARD_ROW_GRID, BoardRow } from "#components/board/BoardRow.tsx";
import { RunLegend } from "#components/board/RunLegend.tsx";
import { ErrorBanner } from "#components/ErrorBanner.tsx";
import { formatApiError } from "#lib/api.ts";
import {
  BOARD_STATUS_LABELS,
  BOARD_STATUS_ORDER,
  BOARD_STATUS_TEXT,
  buildDocumentTitle,
  sortChecksForBoard,
} from "#lib/board.ts";
import { navigate, paths } from "#lib/router.ts";
import type { CheckListFilters, CheckStatus } from "#lib/schemas.ts";
import {
  $checkList,
  $checkListFilters,
  $dashboardSummary,
  $runHistory,
  RUN_HISTORY_LENGTH,
  keyPrefixes,
  overviewSearch,
  revalidateKeys,
} from "#lib/stores.ts";
import { useDebouncedValue } from "#lib/useDebouncedValue.ts";

const SEARCH_DEBOUNCE_MS = 300;

const setFilters = (next: CheckListFilters) =>
  navigate(paths.overview(overviewSearch(next)), { replace: true });

const triggerRefresh = () => {
  revalidateKeys((key) => key.startsWith(keyPrefixes.checkLists));
  revalidateKeys((key) => key.startsWith(keyPrefixes.dashboard));
};

export function ChecksOverviewView() {
  const filters = useStore($checkListFilters);
  const checksResult = useStore($checkList);
  const summaryResult = useStore($dashboardSummary);
  // The run strip is secondary: its errors are not surfaced, rows just show no history.
  const runsResult = useStore($runHistory);
  const [now, setNow] = useState(() => new Date());

  const statusFilter = filters.status ?? "all";
  const activeTag = filters.tag;
  const setStatusFilter = (status: CheckStatus | "all") =>
    setFilters({ ...filters, status: status === "all" ? undefined : status });
  const setTagFilter = (tag: string | undefined) => setFilters({ ...filters, tag });

  // The search box keeps its own text (so spaces survive typing) and updates the URL once
  // typing pauses, which also avoids a request per keystroke.
  const urlSearch = filters.search ?? "";
  const [search, setSearch] = useState(urlSearch);
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const lastWrittenSearchRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastWrittenSearchRef.current === urlSearch) {
      lastWrittenSearchRef.current = null;
      return;
    }
    lastWrittenSearchRef.current = null;
    setSearch((current) => (current.trim() === urlSearch ? current : urlSearch));
  }, [urlSearch]);

  useEffect(() => {
    const trimmed = debouncedSearch.trim();
    if (trimmed !== urlSearch) {
      lastWrittenSearchRef.current = trimmed;
      setFilters({ ...filters, search: trimmed.length > 0 ? trimmed : undefined });
    }
    // Only react to the debounced text; `filters` changes are handled by the sync effect.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  // Refresh relative times between data reloads.
  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(clock);
  }, []);

  const checks = checksResult.data?.checks ?? [];
  const summary = summaryResult.data;
  const runsByCheck = useMemo(
    () => new Map(runsResult.data?.histories.map((history) => [history.checkId, history.runs])),
    [runsResult.data],
  );
  const loadError = checksResult.error ?? summaryResult.error;
  const error = loadError ? formatApiError(loadError) : null;
  const loading = !checksResult.data && checksResult.loading;

  const downCount = summary?.counts.down ?? 0;
  useEffect(() => {
    const previous = document.title;
    document.title = buildDocumentTitle(downCount);
    return () => {
      document.title = previous;
    };
  }, [downCount]);

  const clearFilters = () => {
    setSearch("");
    setFilters({ status: undefined, search: undefined, tag: undefined });
  };

  const hasActiveFilters =
    statusFilter !== "all" || search.trim().length > 0 || activeTag !== undefined;
  const counts = summary?.counts;
  const rows = sortChecksForBoard(checks);

  return (
    <section
      aria-label="Arrivals board"
      className="rounded-xl border border-board-edge bg-board p-5 font-board text-board-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-7"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[0.28em] text-board-amber sm:text-[28px]">
            ARRIVALS
          </h1>
          <p className="mt-1 text-xs tracking-[0.22em] text-board-dim">
            CRON JOBS, BACKUPS AND TIMERS
          </p>
        </div>
        <BoardClock />
      </div>

      {counts && (
        <nav
          aria-label="Filter by status"
          className="mt-5 flex flex-wrap gap-x-1.5 gap-y-1.5 rounded-md border border-board-edge px-2 py-1.5 text-sm tracking-[0.14em]"
        >
          {BOARD_STATUS_ORDER.map((status) => {
            const count = counts[status];
            const active = statusFilter === status;
            if (count === 0 && !active) {
              return null;
            }
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(active ? "all" : status)}
                className={`rounded px-2.5 py-1 transition ${
                  active
                    ? "bg-board-selected text-board-ink"
                    : "text-board-dim hover:text-board-ink"
                }`}
              >
                <b className={`font-bold ${BOARD_STATUS_TEXT[status]}`}>{count}</b>{" "}
                {BOARD_STATUS_LABELS[status]}
              </button>
            );
          })}
          {counts.total === 0 && <span className="px-2.5 py-1 text-board-dim">NO CHECKS</span>}
        </nav>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onInput={({ currentTarget: { value } }) => setSearch(value)}
          placeholder="FILTER BY NAME"
          aria-label="Filter checks"
          className="w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm tracking-[0.12em] text-board-ink placeholder-board-faint outline-none focus:border-board-amber sm:max-w-sm"
        />
        {activeTag && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-board-amber/40 bg-board-amber/10 px-3 py-1.5 text-xs tracking-[0.14em] text-board-amber">
            <span>#{activeTag}</span>
            <button
              type="button"
              onClick={() => setTagFilter(undefined)}
              aria-label={`Remove tag filter ${activeTag}`}
              className="rounded px-1 text-board-amber/80 transition hover:bg-board-amber/20 hover:text-board-ink"
            >
              ×
            </button>
          </span>
        )}
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs tracking-[0.16em] text-board-amber hover:text-board-ink"
          >
            CLEAR FILTERS
          </button>
        )}
        <button
          type="button"
          onClick={triggerRefresh}
          className="ml-auto text-xs tracking-[0.16em] text-board-dim hover:text-board-ink"
        >
          REFRESH
        </button>
      </div>

      {error && (
        <div className="mt-5">
          <ErrorBanner message={error} onRetry={triggerRefresh} />
        </div>
      )}

      <div
        aria-hidden="true"
        className={`${BOARD_ROW_GRID} mt-5 hidden border-b border-board-edge px-3 pb-2 text-xs tracking-[0.22em] text-board-dim sm:grid`}
      >
        <div>STATUS</div>
        <div>CHECK</div>
        <div>DUE</div>
        <div className="hidden lg:block">LAST {RUN_HISTORY_LENGTH} RUNS</div>
        <div>REMARKS</div>
      </div>

      {loading ? (
        <p className="py-12 text-center text-sm tracking-[0.16em] text-board-dim">
          CONTACTING THE LOFT…
        </p>
      ) : rows.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-base tracking-[0.16em] text-board-ink">
            {hasActiveFilters ? "NO MATCHING CHECKS" : "NO CHECKS SCHEDULED"}
          </p>
          <p className="mx-auto mt-2.5 max-w-lg text-sm leading-6 text-board-dim">
            {hasActiveFilters
              ? "Try a different status, tag, or name."
              : "Create a check to get a ping URL for a cron job, backup or systemd timer."}
          </p>
          <button
            type="button"
            onClick={hasActiveFilters ? clearFilters : () => navigate(paths.checkNew())}
            className="mt-6 rounded bg-board-amber px-4 py-2 text-xs font-bold tracking-[0.16em] text-board transition hover:brightness-110"
          >
            {hasActiveFilters ? "RESET FILTERS" : "CREATE FIRST CHECK"}
          </button>
        </div>
      ) : (
        <div className="divide-y divide-board-row">
          {rows.map((check) => (
            <BoardRow
              key={check.id}
              check={check}
              runs={runsByCheck.get(check.id) ?? []}
              now={now}
              activeTag={activeTag}
              onSelectTag={(tag) => setTagFilter(activeTag === tag ? undefined : tag)}
            />
          ))}
        </div>
      )}

      {rows.length > 0 && <RunLegend />}
    </section>
  );
}
