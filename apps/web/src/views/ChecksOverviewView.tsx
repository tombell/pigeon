import { useStore } from "@nanostores/preact";
import { useEffect, useState } from "preact/hooks";

import { CopyButton, ErrorBanner, StatusBadge } from "../components/ui.tsx";
import { formatApiError } from "../lib/api.ts";
import {
  formatRelativeTime,
  formatScheduleSummary,
  formatTimestamp,
  STATUS_LABELS,
} from "../lib/format.ts";
import { navigate, paths } from "../lib/router.ts";
import type { Check, CheckListFilters, CheckStatus } from "../lib/schemas.ts";
import type { CurlVariant } from "../lib/snippets.ts";
import { buildCurlCommand } from "../lib/snippets.ts";
import {
  $checkList,
  $checkListFilters,
  $dashboardSummary,
  $togglePause,
  keyPrefixes,
  overviewSearch,
  revalidateKeys,
} from "../lib/stores.ts";
import { useDebouncedValue } from "../lib/useDebouncedValue.ts";

const SEARCH_DEBOUNCE_MS = 300;

const STATUS_FILTER_ORDER: ReadonlyArray<CheckStatus> = ["down", "grace", "up", "new", "paused"];

function CheckCard({
  check,
  publicBaseUrl,
  now,
  toggling,
  onTogglePause,
}: {
  readonly check: Check;
  readonly publicBaseUrl: string;
  readonly now: Date;
  readonly toggling: boolean;
  readonly onTogglePause: (check: Check) => void;
}) {
  const [curlVariant, setCurlVariant] = useState<CurlVariant>("success");
  const curlCommand = buildCurlCommand(publicBaseUrl, check.pingKey, curlVariant);
  const detailPath = paths.checkDetail(check.id);

  return (
    <article className="rounded-2xl border border-slate-800/90 bg-slate-900/60 p-4 transition hover:border-slate-700 sm:p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <StatusBadge status={check.status} />
            <a
              href={detailPath}
              className="truncate text-base font-semibold text-white transition hover:text-emerald-300"
            >
              {check.name}
            </a>
          </div>

          {check.description && (
            <p className="mt-1.5 line-clamp-2 text-sm text-slate-400">{check.description}</p>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400">
            <span className="font-mono text-slate-300">
              {formatScheduleSummary(check.schedule)}
            </span>
            <span title={formatTimestamp(check.lastPingAt)}>
              Last ping:{" "}
              <strong className="font-medium text-slate-200">
                {formatRelativeTime(check.lastPingAt, now)}
              </strong>
            </span>
            <span title={formatTimestamp(check.nextDeadlineAt)}>
              Next deadline:{" "}
              <strong className="font-medium text-slate-200">
                {check.nextDeadlineAt ? formatRelativeTime(check.nextDeadlineAt, now) : "—"}
              </strong>
            </span>
          </div>

          {check.tags.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {check.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-slate-800 bg-slate-950/70 px-2 py-0.5 text-xs text-slate-400"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950/80 p-0.5">
            {(["success", "start", "fail"] as const).map((variant) => (
              <button
                key={variant}
                type="button"
                onClick={() => setCurlVariant(variant)}
                className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                  curlVariant === variant
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {variant === "success" ? "ping" : variant}
              </button>
            ))}
          </div>

          <CopyButton
            text={curlCommand}
            label={`Copy curl (${curlVariant === "success" ? "ping" : curlVariant})`}
            copiedLabel="Copied!"
          />

          <button
            type="button"
            disabled={toggling}
            onClick={() => onTogglePause(check)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            {toggling
              ? check.status === "paused"
                ? "Resuming..."
                : "Pausing..."
              : check.status === "paused"
                ? "Resume"
                : "Pause"}
          </button>
        </div>
      </div>
    </article>
  );
}

const setFilters = (next: CheckListFilters) =>
  navigate(paths.overview(overviewSearch(next)), { replace: true });

const triggerRefresh = () => {
  revalidateKeys((key) => key.startsWith(keyPrefixes.checkLists));
  revalidateKeys((key) => key.startsWith(keyPrefixes.dashboard));
};

export function ChecksOverviewView({ publicBaseUrl }: { readonly publicBaseUrl: string }) {
  const filters = useStore($checkListFilters);
  const checksResult = useStore($checkList);
  const summaryResult = useStore($dashboardSummary);
  const togglePause = useStore($togglePause);
  const [togglingId, setTogglingId] = useState<string | null>(null);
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

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const checks = checksResult.data?.checks ?? [];
  const summary = summaryResult.data ?? null;
  const loadError = checksResult.error ?? summaryResult.error ?? togglePause.error;
  const error = loadError ? formatApiError(loadError) : null;
  const loading = checksResult.loading;

  const handleTogglePause = async (check: Check) => {
    setTogglingId(check.id);
    try {
      await togglePause.mutate(check);
    } finally {
      setTogglingId(null);
    }
  };

  const hasActiveFilters = statusFilter !== "all" || search.trim().length > 0;
  const counts = summary?.counts;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Checks</h1>
          <p className="mt-1 text-sm text-slate-400">
            Dead-man&apos;s-switch monitors for your cron jobs, backups, and scheduled tasks.
          </p>
        </div>

        <button
          type="button"
          onClick={triggerRefresh}
          className="self-start rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white sm:self-auto"
        >
          Refresh
        </button>
      </div>

      {counts && (
        <section
          aria-label="Check status summary"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`rounded-xl border p-3 text-left transition ${
              statusFilter === "all"
                ? "border-emerald-500/50 bg-slate-900"
                : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
            }`}
          >
            <div className="text-xs font-medium text-slate-400">Total</div>
            <div className="mt-1 font-mono text-2xl font-semibold text-white">{counts.total}</div>
          </button>

          {STATUS_FILTER_ORDER.map((status) => {
            const count = counts[status];
            const active = statusFilter === status;
            const accent =
              status === "down" && count > 0
                ? "text-rose-400"
                : status === "grace" && count > 0
                  ? "text-amber-300"
                  : status === "up"
                    ? "text-emerald-300"
                    : "text-slate-200";
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(active ? "all" : status)}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? "border-emerald-500/50 bg-slate-900"
                    : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                }`}
              >
                <div className="text-xs font-medium text-slate-400">{STATUS_LABELS[status]}</div>
                <div className={`mt-1 font-mono text-2xl font-semibold ${accent}`}>{count}</div>
              </button>
            );
          })}
        </section>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <input
            type="search"
            value={search}
            onInput={({ currentTarget: { value } }) => setSearch(value)}
            placeholder="Filter checks by name..."
            aria-label="Filter checks"
            className="w-full rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500"
          />
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setFilters({ status: undefined, search: undefined });
            }}
            className="self-start text-xs font-medium text-emerald-400 hover:text-emerald-300 sm:self-auto"
          >
            Clear filters
          </button>
        )}
      </div>

      {error && <ErrorBanner message={error} onRetry={triggerRefresh} />}

      {loading && checks.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          Loading checks...
        </div>
      ) : checks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center">
          <h2 className="text-lg font-semibold text-white">
            {hasActiveFilters ? "No matching checks" : "No checks yet"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
            {hasActiveFilters
              ? "Try adjusting your status filter or search query."
              : "Create your first dead-man's-switch check to get a ping URL for your cron jobs, backups, or systemd timers."}
          </p>
          <div className="mt-5">
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setFilters({ status: undefined, search: undefined });
                }}
                className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                Reset filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate(paths.checkNew())}
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                Create your first check
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {checks.map((check) => (
            <CheckCard
              key={check.id}
              check={check}
              publicBaseUrl={publicBaseUrl}
              now={now}
              toggling={togglingId === check.id}
              onTogglePause={(target) => {
                void handleTogglePause(target);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
