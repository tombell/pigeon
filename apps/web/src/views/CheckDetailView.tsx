import type { Channel, Check, Ping, PingKind } from "@pigeon/contract";
import { CheckId } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";

import { SplitFlap } from "../components/SplitFlap.tsx";
import { ConfirmDialog, ErrorBanner } from "../components/ui.tsx";
import type { PigeonApiRunner } from "../lib/api.ts";
import { formatApiError } from "../lib/api.ts";
import type { PingEventTone } from "../lib/board.ts";
import { BOARD_STATUS_LABELS, BOARD_STATUS_TEXT, describePingEvent } from "../lib/board.ts";
import {
  copyTextToClipboard,
  formatDurationMs,
  formatRelativeTime,
  formatSeconds,
  formatTimestamp,
  WEBHOOK_PRESET_LABELS,
} from "../lib/format.ts";
import {
  buildCrontabSnippet,
  buildCurlWithLogsSnippet,
  buildPingUrls,
  buildSystemdSnippet,
} from "../lib/snippets.ts";

type SnippetTab = "curl" | "crontab" | "systemd";

const PING_KIND_FILTERS: ReadonlyArray<readonly [PingKind | "all", string]> = [
  ["all", "ALL"],
  ["success", "ARRIVED"],
  ["start", "DEPARTED"],
  ["fail", "FAILED"],
  ["exit_code", "EXIT CODE"],
];

const EVENT_TEXT: Record<PingEventTone, string> = {
  arrived: "text-board-green",
  late: "text-board-amber",
  departed: "text-board-blue",
  failed: "text-board-red",
};

const BODY_PREVIEW_CHARS = 240;
const NAME_TILES = 18;

const BOARD_BUTTON =
  "rounded border border-board-edge px-2.5 py-1 text-[10.5px] tracking-[0.16em] text-board-ink transition hover:border-board-faint disabled:opacity-50";

const pad2 = (value: number): string => String(value).padStart(2, "0");

const formatLogTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const month = date.toLocaleString(undefined, { month: "short" }).toUpperCase();
  return `${pad2(date.getDate())} ${month} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

function BoardCopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyTextToClipboard(text).then((ok) => {
          if (ok) {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }
        });
      }}
      className="flex-none rounded bg-board-amber px-2.5 py-1 text-[10.5px] font-bold tracking-[0.16em] text-board"
    >
      {copied ? "COPIED" : label}
    </button>
  );
}

function GateCell({
  label,
  children,
  detail,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
  readonly detail?: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-md border border-board-edge px-3 py-2">
      <div className="text-[9.5px] tracking-[0.22em] text-board-dim">{label}</div>
      <div className="mt-1 truncate text-[13px] text-board-ink">{children}</div>
      {detail && <div className="mt-0.5 truncate text-[10.5px] text-board-dim">{detail}</div>}
    </div>
  );
}

function FlightLogRow({
  ping,
  now,
  maxDurationMs,
}: {
  readonly ping: Ping;
  readonly now: Date;
  readonly maxDurationMs: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const event = describePingEvent(ping);
  const body = ping.body && ping.body.length > 0 ? ping.body : null;
  const note = [ping.remoteIp, ping.userAgent].filter(Boolean).join(" · ");
  const barWidth =
    ping.durationMs !== null && maxDurationMs > 0
      ? Math.max(2, Math.round((ping.durationMs / maxDurationMs) * 96))
      : 0;

  return (
    <li className="border-b border-board-row py-2 text-[11.5px]">
      <div className="grid grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-1 sm:grid-cols-[120px_88px_150px_minmax(0,1fr)]">
        <time
          dateTime={ping.receivedAt}
          title={`${formatTimestamp(ping.receivedAt)} (${formatRelativeTime(ping.receivedAt, now)})`}
          className="whitespace-nowrap text-board-ink"
        >
          {formatLogTime(ping.receivedAt)}
        </time>
        <span className={`font-bold tracking-[0.12em] ${EVENT_TEXT[event.tone]}`}>
          {event.label}
        </span>
        <span className="hidden items-center gap-2 whitespace-nowrap sm:flex">
          {ping.durationMs === null ? (
            <span className="text-board-dim">—</span>
          ) : (
            <>
              <span
                className="block h-1.5 rounded-[1px] bg-board-amber/80"
                style={{ width: `${barWidth}px` }}
              />
              {formatDurationMs(ping.durationMs)}
            </>
          )}
        </span>
        <span className="truncate text-right text-board-dim sm:text-left" title={note}>
          <span className="sm:hidden">
            {ping.durationMs !== null && `${formatDurationMs(ping.durationMs)} `}
          </span>
          {note || "—"}
        </span>
      </div>

      {body && (
        <div className="mt-1.5 px-1">
          <pre className="max-h-64 overflow-auto rounded border border-board-edge p-2.5 text-[11px] leading-5 whitespace-pre-wrap break-words text-board-ink/90">
            {expanded || body.length <= BODY_PREVIEW_CHARS
              ? body
              : `${body.slice(0, BODY_PREVIEW_CHARS)}…`}
          </pre>
          {body.length > BODY_PREVIEW_CHARS && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="mt-1 text-[10.5px] tracking-[0.14em] text-board-amber hover:text-board-ink"
            >
              {expanded ? "COLLAPSE" : `SHOW FULL PAYLOAD (${body.length} CHARS)`}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function CheckDetailView({
  api,
  checkId,
  publicBaseUrl,
  navigate,
}: {
  readonly api: PigeonApiRunner;
  readonly checkId: string;
  readonly publicBaseUrl: string;
  readonly navigate: (to: string) => void;
}) {
  const [check, setCheck] = useState<Check | null>(null);
  const [channels, setChannels] = useState<ReadonlyArray<Channel>>([]);
  const [pings, setPings] = useState<ReadonlyArray<Ping>>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<PingKind | "all">("all");
  const [snippetTab, setSnippetTab] = useState<SnippetTab>("curl");
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const parsedId = Schema.decodeUnknownSync(CheckId)(checkId);
        const [checkRes, pingsRes, channelsRes] = await Promise.all([
          api.run((client) => client.checks.get({ params: { id: parsedId } })),
          api.run((client) =>
            client.pings.list({
              params: { id: parsedId },
              query: {
                limit: 25,
                kind: kindFilter === "all" ? undefined : kindFilter,
              },
            }),
          ),
          api.run((client) => client.channels.list()),
        ]);
        if (!active) {
          return;
        }
        setCheck(checkRes);
        setPings(pingsRes.pings);
        setNextCursor(pingsRes.nextCursor);
        setChannels(channelsRes.channels);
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
  }, [api, checkId, kindFilter, refreshTick]);

  const triggerRefresh = () => {
    setLoading(true);
    setRefreshTick((tick) => tick + 1);
  };

  const handleLoadMore = async () => {
    if (!nextCursor) {
      return;
    }
    setLoadingMore(true);
    setError(null);
    try {
      const parsedId = Schema.decodeUnknownSync(CheckId)(checkId);
      const res = await api.run((client) =>
        client.pings.list({
          params: { id: parsedId },
          query: {
            limit: 25,
            cursor: nextCursor,
            kind: kindFilter === "all" ? undefined : kindFilter,
          },
        }),
      );
      setPings((prev) => [...prev, ...res.pings]);
      setNextCursor(res.nextCursor);
    } catch (error_) {
      setError(formatApiError(error_));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleTogglePause = async () => {
    if (!check) {
      return;
    }
    setToggling(true);
    setError(null);
    try {
      const updated = await api.run((client) =>
        check.status === "paused"
          ? client.checks.resume({ params: { id: check.id } })
          : client.checks.pause({ params: { id: check.id } }),
      );
      setCheck(updated);
    } catch (error_) {
      setError(formatApiError(error_));
    } finally {
      setToggling(false);
    }
  };

  const handleDelete = async () => {
    if (!check) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await api.run((client) => client.checks.delete({ params: { id: check.id } }));
      navigate("/");
    } catch (error_) {
      setError(formatApiError(error_));
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  };

  if (loading && !check) {
    return (
      <p className="py-10 text-center font-board text-xs tracking-[0.16em] text-board-dim">
        CONTACTING THE LOFT…
      </p>
    );
  }

  if (!check) {
    return (
      <div className="space-y-4 font-board">
        {error && <ErrorBanner message={error} onRetry={triggerRefresh} />}
        <button type="button" onClick={() => navigate("/")} className={BOARD_BUTTON}>
          ← ARRIVALS
        </button>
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
  const checkTimezone =
    check.schedule.scheduleType === "cron" ? check.schedule.timezone : undefined;
  const maxDurationMs = Math.max(0, ...pings.map((ping) => ping.durationMs ?? 0));

  return (
    <section
      aria-label={`Flight log for ${check.name}`}
      className="rounded-xl border border-board-edge bg-board p-4 font-board text-board-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-5"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="text-[10.5px] tracking-[0.2em] text-board-dim transition hover:text-board-amber"
          >
            ← ARRIVALS
          </button>
          <h1 className="mt-2 text-xs tracking-[0.26em] text-board-amber">FLIGHT LOG</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <SplitFlap
              text={check.name}
              width={Math.min(NAME_TILES, Math.max(8, check.name.length))}
            />
            <SplitFlap
              text={BOARD_STATUS_LABELS[check.status]}
              width={8}
              className={BOARD_STATUS_TEXT[check.status]}
            />
          </div>
          {check.name.length > NAME_TILES && (
            <p className="mt-1.5 text-xs text-board-ink">{check.name}</p>
          )}
          {check.description && (
            <p className="mt-2 text-xs leading-5 text-board-dim">{check.description}</p>
          )}
          {check.tags.length > 0 && (
            <p className="mt-1 text-[10.5px] tracking-wide text-board-dim">
              {check.tags.map((tag) => `#${tag}`).join(" ")}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <button
            type="button"
            disabled={toggling}
            onClick={() => {
              void handleTogglePause();
            }}
            className={BOARD_BUTTON}
          >
            {toggling
              ? check.status === "paused"
                ? "RESUMING…"
                : "PAUSING…"
              : check.status === "paused"
                ? "RESUME"
                : "PAUSE"}
          </button>
          <button
            type="button"
            onClick={() => navigate(`/checks/${encodeURIComponent(check.id)}/edit`)}
            className={BOARD_BUTTON}
          >
            EDIT
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className={`${BOARD_BUTTON} border-board-red/40 text-board-red hover:border-board-red`}
          >
            DELETE
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-4 font-sans">
          <ErrorBanner message={error} onRetry={triggerRefresh} />
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <GateCell
          label="SCHEDULE"
          detail={`grace ${formatSeconds(check.schedule.graceSeconds)}${
            checkTimezone ? ` · ${checkTimezone}` : ""
          }`}
        >
          {check.schedule.scheduleType === "period"
            ? `every ${formatSeconds(check.schedule.periodSeconds)}`
            : check.schedule.cronExpr}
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
            assignedChannels.length > 1
              ? assignedChannels
                  .slice(1)
                  .map((channel) => channel.name)
                  .join(", ")
              : undefined
          }
        >
          {assignedChannels[0] ? (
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
          ) : (
            <span className="text-board-dim">No channels</span>
          )}
        </GateCell>
      </div>

      <div className="mt-2.5 flex items-center gap-2 rounded-md border border-board-edge px-3 py-1.5 text-[11.5px]">
        <span className="text-board-dim">PING</span>
        <code className="min-w-0 flex-1 truncate text-board-ink">{pingUrls.success}</code>
        <BoardCopyButton text={pingUrls.success} label="COPY" />
      </div>

      <details className="group mt-2.5 rounded-md border border-board-edge">
        <summary className="cursor-pointer list-none px-3 py-2 text-[10.5px] tracking-[0.2em] text-board-dim hover:text-board-ink">
          <span className="group-open:hidden">▸</span>
          <span className="hidden group-open:inline">▾</span> INTEGRATION SNIPPETS
        </summary>
        <div className="border-t border-board-edge p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1">
              {(["curl", "crontab", "systemd"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={snippetTab === tab}
                  onClick={() => setSnippetTab(tab)}
                  className={`rounded px-2 py-1 text-[10.5px] tracking-[0.16em] transition ${
                    snippetTab === tab
                      ? "bg-board-selected text-board-ink"
                      : "text-board-dim hover:text-board-ink"
                  }`}
                >
                  {tab.toUpperCase()}
                </button>
              ))}
            </div>
            <BoardCopyButton text={snippetContent} label="COPY SNIPPET" />
          </div>
          <pre className="mt-2.5 overflow-x-auto rounded border border-board-edge p-3 text-[11px] leading-6 text-board-ink">
            {snippetContent}
          </pre>
        </div>
      </details>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-board-edge pt-4">
        <h2 className="text-xs tracking-[0.26em] text-board-amber">PING HISTORY</h2>
        <div className="flex flex-wrap items-center gap-1">
          {PING_KIND_FILTERS.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              aria-pressed={kindFilter === kind}
              onClick={() => setKindFilter(kind)}
              className={`rounded px-2 py-1 text-[10.5px] tracking-[0.14em] transition ${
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
            className="px-2 py-1 text-[10.5px] tracking-[0.16em] text-board-dim hover:text-board-ink"
          >
            REFRESH
          </button>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="mt-3 hidden grid-cols-[120px_88px_150px_minmax(0,1fr)] gap-x-3 border-b border-board-edge px-1 pb-1.5 text-[9.5px] tracking-[0.22em] text-board-dim sm:grid"
      >
        <div>TIME</div>
        <div>EVENT</div>
        <div>DURATION</div>
        <div>NOTE</div>
      </div>

      {pings.length === 0 ? (
        <p className="py-8 text-center text-xs tracking-[0.12em] text-board-dim">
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
        <div className="flex justify-center pt-3">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => {
              void handleLoadMore();
            }}
            className={BOARD_BUTTON}
          >
            {loadingMore ? "LOADING…" : "LOAD OLDER PINGS"}
          </button>
        </div>
      )}

      <div className="font-sans">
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
      </div>
    </section>
  );
}
