import { useStore } from "@nanostores/preact";
import { useEffect, useMemo, useState } from "preact/hooks";

import { BoardPanel } from "#components/BoardPanel.tsx";
import { Button, ButtonLink } from "#components/Button.tsx";
import { ConfirmDialog } from "#components/ConfirmDialog.tsx";
import { CopyButton } from "#components/CopyButton.tsx";
import { ErrorBanner } from "#components/ErrorBanner.tsx";
import { FlightLogRow } from "#components/flight-log/FlightLogRow.tsx";
import { GateCell } from "#components/flight-log/GateCell.tsx";
import { CheckDetailSkeleton, FlightLogRowsSkeleton, SkeletonBar } from "#components/Skeleton.tsx";
import { SplitFlap } from "#components/SplitFlap.tsx";
import { formatApiError } from "#lib/api.ts";
import { BOARD_STATUS_FLAP, BOARD_STATUS_LABELS, buildDocumentTitle } from "#lib/board.ts";
import {
  formatRelativeTime,
  formatSeconds,
  formatTimestamp,
  WEBHOOK_PRESET_LABELS,
} from "#lib/format.ts";
import { navigate, paths } from "#lib/router.ts";
import type { Ping, PingKind } from "#lib/schemas.ts";
import {
  buildCrontabSnippet,
  buildCurlWithLogsSnippet,
  buildPingUrls,
  buildSystemdSnippet,
} from "#lib/snippets.ts";
import {
  $channels,
  $currentCheck,
  $deleteCheck,
  $latestPings,
  $pingKindFilter,
  $togglePause,
  api,
  isQueryPending,
  keyPrefixes,
  PING_PAGE_SIZE,
  revalidateKeys,
} from "#lib/stores.ts";
import { useDelayedLoading } from "#lib/useDelayedLoading.ts";
import { useDocumentTitle } from "#lib/useDocumentTitle.ts";

type SnippetTab = "curl" | "crontab" | "systemd";

const PING_KIND_FILTERS: ReadonlyArray<readonly [PingKind | "all", string]> = [
  ["all", "ALL"],
  ["success", "ARRIVED"],
  ["start", "DEPARTED"],
  ["fail", "FAILED"],
  ["exit_code", "EXIT CODE"],
];

const NAME_TILES = 18;
const DEFAULT_EMAIL_CHANNEL_ID = "chn_default_email";

const setKindFilter = (kind: PingKind | "all") => $pingKindFilter.set(kind);

export function CheckDetailView({
  checkId,
  publicBaseUrl,
}: {
  readonly checkId: string;
  readonly publicBaseUrl: string;
}) {
  const checkResult = useStore($currentCheck);
  const latestPings = useStore($latestPings);
  const channelsResult = useStore($channels);
  const kindFilter = useStore($pingKindFilter);
  const togglePause = useStore($togglePause);
  const deleteCheck = useStore($deleteCheck);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>("curl");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [older, setOlder] = useState<{
    readonly pings: ReadonlyArray<Ping>;
    readonly nextCursor: string | null;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  // Each check page starts with every ping kind shown.
  useEffect(() => $pingKindFilter.set("all"), [checkId]);

  // Older pages extend the newest page; only drop them when switching checks or filters.
  useEffect(() => {
    setOlder(null);
    setLoadMoreError(null);
  }, [checkId, kindFilter]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const check = checkResult.data?.id === checkId ? checkResult.data : null;
  useDocumentTitle(buildDocumentTitle(check ? check.name : "Flight Log"));
  const channels = channelsResult.data?.channels ?? [];
  const pings = useMemo(() => {
    const seen = new Set<string>();
    const merged: Array<Ping> = [];
    for (const ping of [...(latestPings.data?.pings ?? []), ...(older?.pings ?? [])]) {
      if (!seen.has(ping.id)) {
        seen.add(ping.id);
        merged.push(ping);
      }
    }
    return merged;
  }, [latestPings.data?.pings, older?.pings]);
  const nextCursor = older ? older.nextCursor : (latestPings.data?.nextCursor ?? null);
  const checkPending =
    isQueryPending(checkResult) ||
    (checkResult.data !== undefined && checkResult.data.id !== checkId);
  const pingsLoading = isQueryPending(latestPings);
  const channelsLoading = isQueryPending(channelsResult);
  const initialLoading =
    checkPending ||
    (check !== null && kindFilter === "all" && older === null && (channelsLoading || pingsLoading));
  const showInitialSkeleton = useDelayedLoading(initialLoading);
  const showPingsSkeleton = useDelayedLoading(!initialLoading && pingsLoading);
  const toggling = togglePause.loading === true;
  const deleting = deleteCheck.loading === true;
  const loadError =
    checkResult.error ??
    latestPings.error ??
    channelsResult.error ??
    togglePause.error ??
    deleteCheck.error;
  const error = loadMoreError ?? (loadError ? formatApiError(loadError) : null);

  const triggerRefresh = () => {
    setOlder(null);
    setLoadMoreError(null);
    revalidateKeys((key) => key.startsWith(keyPrefixes.checkDetail(checkId)));
    revalidateKeys(keyPrefixes.channels);
  };

  const handleLoadMore = async () => {
    if (!nextCursor) {
      return;
    }
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const res = await api.pings.list(checkId, {
        limit: PING_PAGE_SIZE,
        cursor: nextCursor,
        kind: kindFilter === "all" ? undefined : kindFilter,
      });
      setOlder((prev) => ({
        pings: [...(prev?.pings ?? []), ...res.pings],
        nextCursor: res.nextCursor,
      }));
    } catch (error_) {
      setLoadMoreError(formatApiError(error_));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleTogglePause = async () => {
    if (check) {
      await togglePause.mutate(check);
    }
  };

  const handleDelete = async () => {
    if (!check) {
      return;
    }
    await deleteCheck.mutate(check);
    if ($deleteCheck.get().error) {
      setConfirmDeleteOpen(false);
    } else {
      navigate(paths.overview());
    }
  };

  if (initialLoading) {
    return showInitialSkeleton ? <CheckDetailSkeleton /> : null;
  }

  if (!check) {
    return (
      <div className="space-y-4 font-board">
        {error && <ErrorBanner message={error} onRetry={triggerRefresh} />}
        <ButtonLink href={paths.overview()} variant="secondary" className="inline-block">
          ← ARRIVALS
        </ButtonLink>
      </div>
    );
  }

  const pingUrls = buildPingUrls(publicBaseUrl, check.pingKey);
  const snippetContent =
    snippetTab === "curl"
      ? buildCurlWithLogsSnippet(publicBaseUrl, check.pingKey)
      : snippetTab === "crontab"
        ? buildCrontabSnippet(publicBaseUrl, check)
        : buildSystemdSnippet(publicBaseUrl, check);

  const assignedChannels = channels.filter((channel) => check.channelIds.includes(channel.id));
  const defaultEmailChannel = channels.find(
    (channel) => channel.id === DEFAULT_EMAIL_CHANNEL_ID && channel.enabled,
  );
  const checkTimezone =
    check.schedule.scheduleType === "cron" ? check.schedule.timezone : undefined;
  const maxDurationMs = Math.max(0, ...pings.map((ping) => ping.durationMs ?? 0));

  return (
    <BoardPanel
      aria-label={`Flight log for ${check.name}`}
      padding="board"
      className="font-board text-board-ink"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <a
            href={paths.overview()}
            className="inline-block text-xs text-board-dim transition hover:text-board-amber"
          >
            ← ARRIVALS
          </a>
          <h1 className="mt-2.5 text-sm font-bold text-board-amber">FLIGHT LOG</h1>
          <div className="mt-2.5 flex flex-wrap items-center gap-3.5">
            <SplitFlap
              text={check.name}
              width={Math.min(NAME_TILES, Math.max(8, check.name.length))}
            />
            <SplitFlap
              text={BOARD_STATUS_LABELS[check.status]}
              width={8}
              className={BOARD_STATUS_FLAP[check.status]}
            />
          </div>
          {check.name.length > NAME_TILES && (
            <p className="mt-2 text-sm text-board-ink">{check.name}</p>
          )}
          {check.description && (
            <p className="mt-2.5 text-sm leading-6 text-board-dim">{check.description}</p>
          )}
          {check.tags.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {check.tags.map((tag) => (
                <a
                  key={tag}
                  href={paths.overview({ tag })}
                  className="rounded border border-board-edge px-2 py-0.5 text-xs text-board-dim transition hover:border-board-amber/40 hover:text-board-amber"
                >
                  #{tag}
                </a>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <Button
            variant="secondary"
            disabled={toggling}
            onClick={() => {
              void handleTogglePause();
            }}
          >
            {toggling
              ? check.status === "paused"
                ? "RESUMING…"
                : "PAUSING…"
              : check.status === "paused"
                ? "RESUME"
                : "PAUSE"}
          </Button>
          <ButtonLink href={paths.checkEdit(check.id)} variant="secondary">
            EDIT
          </ButtonLink>
          <Button variant="danger" onClick={() => setConfirmDeleteOpen(true)}>
            DELETE
          </Button>
        </div>
      </div>

      {error && (
        <div className="mt-5">
          <ErrorBanner message={error} onRetry={triggerRefresh} />
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <GateCell
          label="SCHEDULE"
          detail={`grace ${formatSeconds(check.schedule.graceSeconds)}${
            checkTimezone ? ` · ${checkTimezone}` : ""
          }`}
        >
          {check.schedule.scheduleType === "period" ? (
            `every ${formatSeconds(check.schedule.periodSeconds)}`
          ) : (
            <span className="font-mono">{check.schedule.cronExpr}</span>
          )}
        </GateCell>
        <GateCell label="LAST WORD" detail={formatTimestamp(check.lastPingAt, checkTimezone)}>
          {formatRelativeTime(check.lastPingAt, now)}
        </GateCell>
        <GateCell
          label={check.status === "grace" ? "GRACE ENDS" : "NEXT DUE"}
          detail={formatTimestamp(check.nextDeadlineAt, checkTimezone)}
        >
          {check.nextDeadlineAt ? formatRelativeTime(check.nextDeadlineAt, now) : "—"}
        </GateCell>
        <GateCell
          label="SEND WORD TO"
          detail={
            channelsLoading ? (
              <SkeletonBar className="h-3.5 w-24" />
            ) : assignedChannels.length > 1 ? (
              assignedChannels
                .slice(1)
                .map((channel) => channel.name)
                .join(", ")
            ) : assignedChannels.length === 0 && defaultEmailChannel?.config.type === "email" ? (
              defaultEmailChannel.config.address
            ) : undefined
          }
        >
          {channelsLoading ? (
            <SkeletonBar className="my-0.5 h-5 w-28" />
          ) : assignedChannels[0] ? (
            <>
              {assignedChannels[0].name}{" "}
              <span className="text-board-dim">
                (
                {assignedChannels[0].config.type === "email"
                  ? "Email"
                  : WEBHOOK_PRESET_LABELS[assignedChannels[0].config.preset]}
                )
              </span>
            </>
          ) : defaultEmailChannel ? (
            <span className="text-board-dim">Default email (fallback)</span>
          ) : (
            <span className="text-board-dim">None selected</span>
          )}
        </GateCell>
      </div>

      <div className="mt-3.5 flex items-center gap-3 rounded-md border border-board-edge px-4 py-2.5 text-sm">
        <span className="text-xs font-medium text-board-dim">PING</span>
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-board-ink sm:text-[13px]">
          {pingUrls.success}
        </code>
        <CopyButton text={pingUrls.success} label="COPY" />
      </div>

      <details className="group mt-3.5 rounded-md border border-board-edge">
        <summary className="cursor-pointer list-none px-4 py-2.5 text-xs font-medium text-board-dim hover:text-board-ink">
          <span className="group-open:hidden">▸</span>
          <span className="hidden group-open:inline">▾</span> INTEGRATION SNIPPETS
        </summary>
        <div className="border-t border-board-edge p-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex gap-1.5">
              {(["curl", "crontab", "systemd"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={snippetTab === tab}
                  onClick={() => setSnippetTab(tab)}
                  className={`rounded px-3 py-1.5 text-xs transition ${
                    snippetTab === tab
                      ? "bg-board-selected text-board-ink"
                      : "text-board-dim hover:text-board-ink"
                  }`}
                >
                  {tab.toUpperCase()}
                </button>
              ))}
            </div>
            <CopyButton text={snippetContent} label="COPY SNIPPET" />
          </div>
          <pre className="mt-3 overflow-x-auto rounded border border-board-edge p-3.5 font-mono text-xs leading-6 text-board-ink sm:text-[13px]">
            {snippetContent}
          </pre>
        </div>
      </details>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-board-edge pt-5">
        <h2 className="text-sm font-bold text-board-amber">PING HISTORY</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {PING_KIND_FILTERS.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={kindFilter === kind}
              onClick={() => setKindFilter(kind)}
              className={`rounded px-2.5 py-1.5 text-xs transition ${
                kindFilter === kind
                  ? "bg-board-selected text-board-ink"
                  : "text-board-dim hover:text-board-ink"
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={triggerRefresh}
            className="px-2.5 py-1.5 text-xs text-board-dim hover:text-board-ink"
          >
            REFRESH
          </button>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="mt-4 hidden grid-cols-[144px_108px_176px_minmax(0,1fr)] gap-x-4 border-b border-board-edge px-1.5 pb-2 text-xs font-medium text-board-dim sm:grid"
      >
        <div>TIME</div>
        <div>EVENT</div>
        <div>DURATION</div>
        <div>NOTE</div>
      </div>

      {pingsLoading ? (
        showPingsSkeleton ? (
          <FlightLogRowsSkeleton />
        ) : (
          <div className="min-h-24" aria-hidden="true" />
        )
      ) : pings.length === 0 ? (
        <p className="py-10 text-center text-sm text-board-dim">
          {kindFilter === "all"
            ? "NO WORD YET · RUN A SNIPPET ABOVE TO SEND THE FIRST PING"
            : "NO MATCHING PINGS"}
        </p>
      ) : (
        <ul>
          {pings.map((ping) => (
            <FlightLogRow key={ping.id} ping={ping} now={now} maxDurationMs={maxDurationMs} />
          ))}
        </ul>
      )}

      {nextCursor && (
        <div className="flex justify-center pt-4">
          <Button
            variant="secondary"
            disabled={loadingMore}
            onClick={() => {
              void handleLoadMore();
            }}
          >
            {loadingMore ? "LOADING…" : "LOAD OLDER PINGS"}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete check?"
        description={`This will permanently delete "${check.name}" and its ping history. Any jobs pinging its key will receive 404 responses.`}
        confirmLabel="Delete check"
        busy={deleting}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </BoardPanel>
  );
}
