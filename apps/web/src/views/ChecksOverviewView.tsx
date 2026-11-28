import type { Check, CheckStatus, DashboardSummary, RunHistoryEntry } from "@pigeon/contract";
import { useEffect, useState } from "react";

import { RUN_STRIP_LENGTH, RunLegend, RunStrip } from "../components/RunStrip.tsx";
import { SplitFlap } from "../components/SplitFlap.tsx";
import { ErrorBanner } from "../components/ui.tsx";
import type { PigeonApiRunner } from "../lib/api.ts";
import { formatApiError } from "../lib/api.ts";
import {
  BOARD_STATUS_LABELS,
  BOARD_STATUS_ORDER,
  buildBoardRemark,
  buildDocumentTitle,
  formatDueClock,
  sortChecksForBoard,
} from "../lib/board.ts";
import { formatScheduleSummary } from "../lib/format.ts";

const BOARD_REFRESH_MS = 30_000;
const NAME_TILES = 18;

const STATUS_TEXT: Record<CheckStatus, string> = {
  up: "text-board-green",
  grace: "text-board-amber",
  down: "text-board-red",
  new: "text-board-blue",
  paused: "text-board-grey",
};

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
  onNavigate,
}: {
  readonly check: Check;
  readonly runs: ReadonlyArray<RunHistoryEntry>;
  readonly now: Date;
  readonly onNavigate: (to: string) => void;
}) {
  const detailPath = `/checks/${encodeURIComponent(check.id)}`;
  const remark = buildBoardRemark(check, now);
  const tags = check.tags.map((tag) => `#${tag}`).join(" ");

  return (
    <a
      href={detailPath}
      onClick={(event) => {
        if (
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        ) {
          return;
        }
        event.preventDefault();
        onNavigate(detailPath);
      }}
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
          className={STATUS_TEXT[check.status]}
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

export function ChecksOverviewView({
  api,
  navigate,
}: {
  readonly api: PigeonApiRunner;
  readonly navigate: (to: string) => void;
}) {
  const [checks, setChecks] = useState<ReadonlyArray<Check>>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [runsByCheck, setRunsByCheck] = useState<
    ReadonlyMap<string, ReadonlyArray<RunHistoryEntry>>
  >(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<CheckStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const [checksRes, summaryRes, runsRes] = await Promise.all([
          api.run((client) =>
            client.checks.list({
              query: {
                status: statusFilter === "all" ? undefined : statusFilter,
                search: search.trim().length > 0 ? search.trim() : undefined,
              },
            }),
          ),
          api.run((client) => client.dashboard.summary()),
          // The run strip is secondary: keep the board up if history fails to load.
          api
            .run((client) => client.dashboard.runs({ query: { limit: RUN_STRIP_LENGTH } }))
            .catch(() => null),
        ]);
        if (!active) {
          return;
        }
        setChecks(checksRes.checks);
        setSummary(summaryRes);
        if (runsRes) {
          setRunsByCheck(
            new Map(runsRes.histories.map((history) => [history.checkId, history.runs])),
          );
        }
        setError(null);
        setNow(new Date());
      } catch (error_) {
        if (active) {
          setError(formatApiError(error_));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [api, statusFilter, search, refreshTick]);

  // Keep the board live: reload data periodically and refresh relative times in between.
  useEffect(() => {
    const reload = window.setInterval(() => setRefreshTick((tick) => tick + 1), BOARD_REFRESH_MS);
    const clock = window.setInterval(() => setNow(new Date()), 10_000);
    return () => {
      window.clearInterval(reload);
      window.clearInterval(clock);
    };
  }, []);

  const downCount = summary?.counts.down ?? 0;
  useEffect(() => {
    const previous = document.title;
    document.title = buildDocumentTitle(downCount);
    return () => {
      document.title = previous;
    };
  }, [downCount]);

  const triggerRefresh = () => {
    setLoading(true);
    setRefreshTick((tick) => tick + 1);
  };

  const clearFilters = () => {
    setStatusFilter("all");
    setSearch("");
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
                <b className={`font-bold ${STATUS_TEXT[status]}`}>{count}</b>{" "}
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
          onChange={(event) => setSearch(event.target.value)}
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
        <div className="mt-4 font-sans">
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
        <div className="hidden lg:block">LAST {RUN_STRIP_LENGTH} RUNS</div>
        <div>REMARKS</div>
      </div>

      {loading && checks.length === 0 ? (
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
            onClick={hasActiveFilters ? clearFilters : () => navigate("/checks/new")}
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
              onNavigate={navigate}
            />
          ))}
        </div>
      )}

      {rows.length > 0 && <RunLegend />}
    </section>
  );
}
