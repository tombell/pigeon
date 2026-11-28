import type { Channel, Check, Ping, PingKind } from "@pigeon/contract";
import { CheckId } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "preact/hooks";

import {
  ConfirmDialog,
  CopyButton,
  ErrorBanner,
  PingKindBadge,
  StatusBadge,
} from "../components/ui.tsx";
import type { PigeonApiRunner } from "../lib/api.ts";
import { formatApiError } from "../lib/api.ts";
import {
  formatDurationMs,
  formatRelativeTime,
  formatSeconds,
  formatTimestamp,
  PING_KIND_LABELS,
  WEBHOOK_PRESET_LABELS,
} from "../lib/format.ts";
import {
  buildCrontabSnippet,
  buildCurlWithLogsSnippet,
  buildPingUrls,
  buildSystemdSnippet,
} from "../lib/snippets.ts";

type SnippetTab = "curl" | "crontab" | "systemd";

const PING_KIND_FILTERS: ReadonlyArray<PingKind | "all"> = [
  "all",
  "success",
  "start",
  "fail",
  "exit_code",
];

function PingRow({ ping, now }: { readonly ping: Ping; readonly now: Date }) {
  const [expanded, setExpanded] = useState(false);
  const hasBody = Boolean(ping.body && ping.body.length > 0);
  const previewBody =
    ping.body && ping.body.length > 240 && !expanded ? `${ping.body.slice(0, 240)}...` : ping.body;

  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <PingKindBadge kind={ping.kind} exitCode={ping.exitCode} />
          <span
            className="text-sm font-medium text-slate-200"
            title={formatTimestamp(ping.receivedAt)}
          >
            {formatRelativeTime(ping.receivedAt, now)}
          </span>
          <span className="font-mono text-xs text-slate-500">
            {formatTimestamp(ping.receivedAt)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span>
            Duration:{" "}
            <strong className="font-mono font-medium text-slate-200">
              {formatDurationMs(ping.durationMs)}
            </strong>
          </span>
          {ping.exitCode !== null && (
            <span>
              Exit:{" "}
              <strong className="font-mono font-medium text-slate-200">{ping.exitCode}</strong>
            </span>
          )}
        </div>
      </div>

      {(ping.remoteIp || ping.userAgent) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
          {ping.remoteIp && (
            <span>
              IP: <span className="font-mono text-slate-300">{ping.remoteIp}</span>
            </span>
          )}
          {ping.userAgent && (
            <span className="truncate">
              UA: <span className="font-mono text-slate-300">{ping.userAgent}</span>
            </span>
          )}
        </div>
      )}

      {hasBody && previewBody && (
        <div className="mt-2.5">
          <pre className="max-h-64 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words text-slate-300">
            {previewBody}
          </pre>
          {ping.body && ping.body.length > 240 && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="mt-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              {expanded ? "Collapse payload" : `Show full payload (${ping.body.length} chars)`}
            </button>
          )}
        </div>
      )}
    </div>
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
      <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
        Loading check details...
      </div>
    );
  }

  if (!check) {
    return (
      <div className="space-y-4">
        {error && <ErrorBanner message={error} onRetry={triggerRefresh} />}
        <button
          type="button"
          onClick={() => navigate("/")}
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
        >
          ← Back to checks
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="text-xs font-medium text-slate-400 transition hover:text-emerald-300"
          >
            ← All checks
          </button>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-white">{check.name}</h1>
            <StatusBadge status={check.status} />
          </div>
          {check.description && (
            <p className="mt-1.5 text-sm text-slate-300">{check.description}</p>
          )}
          {check.tags.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {check.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-xs text-slate-400"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <button
            type="button"
            disabled={toggling}
            onClick={() => {
              void handleTogglePause();
            }}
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
          <button
            type="button"
            onClick={() => navigate(`/checks/${encodeURIComponent(check.id)}/edit`)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 hover:text-white"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
          >
            Delete
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={triggerRefresh} />}

      {/* Status & Schedule Details */}
      <section className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Schedule
          </div>
          {check.schedule.scheduleType === "period" ? (
            <div className="mt-1.5 space-y-0.5">
              <div className="font-mono text-sm font-medium text-white">
                Every {formatSeconds(check.schedule.periodSeconds)}
              </div>
              <div className="text-xs text-slate-400">
                Grace: {formatSeconds(check.schedule.graceSeconds)}
              </div>
            </div>
          ) : (
            <div className="mt-1.5 space-y-0.5">
              <div className="font-mono text-sm font-medium text-white">
                {check.schedule.cronExpr}
              </div>
              <div className="text-xs text-slate-400">
                TZ: <span className="font-mono text-slate-300">{check.schedule.timezone}</span> ·
                Grace: {formatSeconds(check.schedule.graceSeconds)}
              </div>
            </div>
          )}
        </div>

        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Last ping
          </div>
          <div className="mt-1.5 text-sm font-medium text-white">
            {formatRelativeTime(check.lastPingAt, now)}
          </div>
          <div className="mt-0.5 font-mono text-xs text-slate-400">
            {formatTimestamp(check.lastPingAt, checkTimezone)}
          </div>
        </div>

        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Next deadline
          </div>
          <div className="mt-1.5 text-sm font-medium text-white">
            {check.nextDeadlineAt ? formatRelativeTime(check.nextDeadlineAt, now) : "—"}
          </div>
          <div className="mt-0.5 font-mono text-xs text-slate-400">
            {formatTimestamp(check.nextDeadlineAt, checkTimezone)}
          </div>
        </div>

        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Notification channels
          </div>
          {assignedChannels.length === 0 ? (
            <div className="mt-1.5 text-xs text-slate-400">No channels assigned</div>
          ) : (
            <ul className="mt-1.5 space-y-1 text-xs text-slate-200">
              {assignedChannels.map((channel) => (
                <li key={channel.id} className="truncate">
                  {channel.name}{" "}
                  <span className="text-slate-500">
                    (
                    {channel.config.type === "email"
                      ? "Email"
                      : WEBHOOK_PRESET_LABELS[channel.config.preset]}
                    )
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Ping Endpoint & Integration Snippets */}
      <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
              Ping URL &amp; integration snippets
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Send GET or POST requests to signal success, start, fail, or exit code.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <CopyButton text={pingUrls.success} label="Copy ping URL" copiedLabel="Copied URL!" />
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 font-mono text-xs text-emerald-300">
          {pingUrls.success}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
            {(
              [
                { id: "curl", label: "curl" },
                { id: "crontab", label: "crontab" },
                { id: "systemd", label: "systemd" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSnippetTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  snippetTab === tab.id
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <CopyButton
            text={snippetContent}
            label={`Copy ${snippetTab} snippet`}
            copiedLabel="Copied!"
          />
        </div>

        <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-200">
          {snippetContent}
        </pre>
      </section>

      {/* Ping History */}
      <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
              Ping history
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Recent pings with run duration, exit code, request metadata, and capped log snippets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {PING_KIND_FILTERS.map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setKindFilter(kind)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  kindFilter === kind
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                }`}
              >
                {kind === "all" ? "All" : PING_KIND_LABELS[kind]}
              </button>
            ))}
            <button
              type="button"
              onClick={triggerRefresh}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              Refresh
            </button>
          </div>
        </div>

        {pings.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/60 p-8 text-center text-sm text-slate-400">
            {kindFilter === "all"
              ? "No pings received yet. Run one of the snippets above to record the first ping."
              : `No "${PING_KIND_LABELS[kindFilter]}" pings recorded yet.`}
          </div>
        ) : (
          <div className="space-y-2.5">
            {pings.map((ping) => (
              <PingRow key={ping.id} ping={ping} now={now} />
            ))}
          </div>
        )}

        {nextCursor && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => {
                void handleLoadMore();
              }}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
            >
              {loadingMore ? "Loading..." : "Load older pings"}
            </button>
          </div>
        )}
      </section>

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
  );
}
