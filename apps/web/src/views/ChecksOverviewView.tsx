import { useStore } from "@nanostores/preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import { RunLegend, RunStrip } from "../components/RunStrip.tsx";
import { SplitFlap } from "../components/SplitFlap.tsx";
import { ErrorBanner } from "../components/ui.tsx";
import { formatApiError } from "../lib/api.ts";
import {
  BOARD_STATUS_LABELS,
  BOARD_STATUS_ORDER,
  BOARD_STATUS_TEXT,
  buildBoardRemark,
  buildDocumentTitle,
  formatDueClock,
  sortChecksForBoard,
} from "../lib/board.ts";
import { formatScheduleSummary } from "../lib/format.ts";
import { navigate, paths } from "../lib/router.ts";
import type { Check, CheckListFilters, CheckStatus, RunHistoryEntry } from "../lib/schemas.ts";
import {
  $checkList,
  $checkListFilters,
  $dashboardSummary,
  $runHistory,
  RUN_HISTORY_LENGTH,
  keyPrefixes,
  overviewSearch,
  revalidateKeys,
} from "../lib/stores.ts";
import { useDebouncedValue } from "../lib/useDebouncedValue.ts";

const SEARCH_DEBOUNCE_MS = 300;
const NAME_TILES = 18;

const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 sm:grid-cols-[110px_minmax(0,1fr)_68px_minmax(160px,0.8fr)] sm:items-center sm:gap-x-4 lg:grid-cols-[110px_minmax(0,1fr)_68px_112px_minmax(160px,0.8fr)]";

const pad2 = (value: number): string => String(value).padStart(2, "0");

function BoardClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <div className="text-right">
      <div className="text-[10px] tracking-[0.2em] text-board-dim">LOCAL TIME</div>
      <time className="text-xl font-bold tracking-wider text-board-ink tabular-nums sm:text-2xl">
        {pad2(now.getHours())}:{pad2(now.getMinutes())}:{pad2(now.getSeconds())}
      </time>
    </div>
  );
}

function BoardRow({
  check,
  runs,
  now,
}: {
  readonly check: Check;
  readonly runs: ReadonlyArray<RunHistoryEntry>;
  readonly now: Date;
}) {
  const detailPath = paths.checkDetail(check.id);
  const remark = buildBoardRemark(check, now);
  const tags = check.tags.map((tag) => `#${tag}`).join(" ");

  return (
    <a
      href={detailPath}
      className={`${ROW_GRID} rounded px-2 py-2.5 transition hover:bg-board-hover focus-visible:bg-board-selected focus-visible:outline-none`}
    >
      <div className="col-span-2 row-start-1 min-w-0 overflow-hidden sm:col-span-1 sm:col-start-2">
        <SplitFlap text={check.name} width={NAME_TILES} className="text-board-ink" />
        <div className="mt-1 truncate text-[10.5px] tracking-wide text-board-dim">
          {formatScheduleSummary(check.schedule)}
          {tags && ` · ${tags}`}
        </div>
      </div>

      <div className="col-start-1 row-start-2 sm:row-start-1">
        <SplitFlap
          text={BOARD_STATUS_LABELS[check.status]}
          width={8}
          className={BOARD_STATUS_TEXT[check.status]}
        />
      </div>

      <div className="col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start">
        <SplitFlap text={formatDueClock(check)} width={5} className="text-board-amber" />
      </div>

      <div className="col-start-2 row-start-3 self-center justify-self-end sm:col-start-4 sm:row-start-2 sm:justify-self-start lg:row-start-1">
        <RunStrip runs={runs} />
      </div>

      <div className="col-start-1 row-start-3 min-w-0 text-[11.5px] leading-snug tracking-wide text-board-ink sm:col-start-4 sm:row-start-1 lg:col-start-5">
        <div className="truncate">{remark.text}</div>
        {remark.detail && (
          <div className="truncate text-[10.5px] text-board-dim">{remark.detail}</div>
        )}
      </div>
    </a>
  );
}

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
  const setStatusFilter = (status: CheckStatus | "all") =>
    setFilters({ ...filters, status: status === "all" ? undefined : status });

  // The search box keeps its own text (so spaces survive typing) and updates the URL once
  // typing pauses, which also avoids a request per keystroke.
  const [search, setSearch] = useState(filters.search ?? "");
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  useEffect(() => {
    const trimmed = debouncedSearch.trim();
    if (trimmed !== (filters.search ?? "")) {
      setFilters({ ...filters, search: trimmed.length > 0 ? trimmed : undefined });
    }
    // Only react to the debounced text; `filters` changes are written by this effect.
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
    setFilters({ status: undefined, search: undefined });
  };

  const hasActiveFilters = statusFilter !== "all" || search.trim().length > 0;
  const counts = summary?.counts;
  const rows = sortChecksForBoard(checks);

  return (
    <section
      aria-label="Arrivals board"
      className="rounded-xl border border-board-edge bg-board p-4 font-board text-board-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-[0.28em] text-board-amber">ARRIVALS</h1>
          <p className="mt-0.5 text-[10px] tracking-[0.22em] text-board-dim">
            CRON JOBS, BACKUPS AND TIMERS
          </p>
        </div>
        <BoardClock />
      </div>

      {counts && (
        <nav
          aria-label="Filter by status"
          className="mt-4 flex flex-wrap gap-x-1 gap-y-1 rounded-md border border-board-edge px-1.5 py-1 text-xs tracking-[0.14em]"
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
                className={`rounded px-2 py-1 transition ${
                  active
                    ? "bg-board-selected text-board-ink"
                    : "text-board-dim hover:text-board-ink"
                }`}
              >
                <b className={`font-bold ${BOARD_STATUS_TEXT[status]}`}>{count}</b>{" "}
                {status === "up" ? "HOME" : BOARD_STATUS_LABELS[status]}
              </button>
            );
          })}
          {counts.total === 0 && <span className="px-2 py-1 text-board-dim">NO CHECKS</span>}
        </nav>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onInput={({ currentTarget: { value } }) => setSearch(value)}
          placeholder="FILTER BY NAME"
          aria-label="Filter checks"
          className="w-full rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs tracking-[0.12em] text-board-ink placeholder-board-faint outline-none focus:border-board-amber sm:max-w-xs"
        />
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="text-[10.5px] tracking-[0.16em] text-board-amber hover:text-board-ink"
          >
            CLEAR FILTERS
          </button>
        )}
        <button
          type="button"
          onClick={triggerRefresh}
          className="ml-auto text-[10.5px] tracking-[0.16em] text-board-dim hover:text-board-ink"
        >
          REFRESH
        </button>
      </div>

      {error && (
        <div className="mt-4">
          <ErrorBanner message={error} onRetry={triggerRefresh} />
        </div>
      )}

      <div
        aria-hidden="true"
        className={`${ROW_GRID} mt-4 hidden border-b border-board-edge px-2 pb-1.5 text-[10px] tracking-[0.22em] text-board-dim sm:grid`}
      >
        <div>STATUS</div>
        <div>CHECK</div>
        <div>DUE</div>
        <div className="hidden lg:block">LAST {RUN_HISTORY_LENGTH} RUNS</div>
        <div>REMARKS</div>
      </div>

      {loading ? (
        <p className="py-10 text-center text-xs tracking-[0.16em] text-board-dim">
          CONTACTING THE LOFT…
        </p>
      ) : rows.length === 0 ? (
        <div className="py-10 text-center">
          <p className="text-sm tracking-[0.16em] text-board-ink">
            {hasActiveFilters ? "NO MATCHING CHECKS" : "NO CHECKS SCHEDULED"}
          </p>
          <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-board-dim">
            {hasActiveFilters
              ? "Try a different status or name."
              : "Create a check to get a ping URL for a cron job, backup or systemd timer."}
          </p>
          <button
            type="button"
            onClick={hasActiveFilters ? clearFilters : () => navigate(paths.checkNew())}
            className="mt-5 rounded bg-board-amber px-3 py-1.5 text-[11px] font-bold tracking-[0.16em] text-board"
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
            />
          ))}
        </div>
      )}

      {rows.length > 0 && <RunLegend />}
    </section>
  );
}
