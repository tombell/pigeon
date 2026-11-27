import type { CheckSchedule, CheckStatus, PingKind, WebhookPreset } from "@pigeon/contract";

/**
 * Formats a duration in seconds into a concise human-readable label (e.g. `1h 30m`, `5m`, `45s`).
 */
export const formatSeconds = (totalSeconds: number): string => {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "0s";
  }
  const rounded = Math.round(totalSeconds);
  if (rounded === 0) {
    return "0s";
  }

  const days = Math.floor(rounded / 86_400);
  const hours = Math.floor((rounded % 86_400) / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  const parts: Array<string> = [];
  if (days > 0) {
    parts.push(`${days}d`);
  }
  if (hours > 0) {
    parts.push(`${hours}h`);
  }
  if (minutes > 0) {
    parts.push(`${minutes}m`);
  }
  if (seconds > 0 && parts.length < 2) {
    parts.push(`${seconds}s`);
  }

  return parts.join(" ");
};

/**
 * Formats a run duration in milliseconds (e.g. `420ms`, `3.2s`, `2m 15s`).
 */
export const formatDurationMs = (durationMs: number | null): string => {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return "—";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  if (durationMs < 60_000) {
    return `${(durationMs / 1000).toFixed(1)}s`;
  }
  return formatSeconds(durationMs / 1000);
};

/**
 * Formats an ISO-8601 timestamp relative to `now` (e.g. `4m ago`, `in 2h 10m`, `just now`).
 */
export const formatRelativeTime = (isoTimestamp: string | null, now: Date = new Date()): string => {
  if (!isoTimestamp) {
    return "Never";
  }
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) {
    return isoTimestamp;
  }

  const diffSeconds = Math.round((parsed - now.getTime()) / 1000);
  const absSeconds = Math.abs(diffSeconds);

  if (absSeconds < 5) {
    return diffSeconds >= 0 ? "now" : "just now";
  }

  const label = formatSeconds(absSeconds);
  return diffSeconds > 0 ? `in ${label}` : `${label} ago`;
};

/**
 * Formats an ISO-8601 timestamp for human display in the specified timezone (defaults to local).
 */
export const formatTimestamp = (isoTimestamp: string | null, timeZone?: string): string => {
  if (!isoTimestamp) {
    return "—";
  }
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }
  try {
    const options: Intl.DateTimeFormatOptions = {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    };
    if (timeZone) {
      options.timeZone = timeZone;
      options.timeZoneName = "short";
    }
    return new Intl.DateTimeFormat(undefined, options).format(date);
  } catch {
    return date.toISOString();
  }
};

/**
 * Formats a concise single-line summary of a check's schedule.
 */
export const formatScheduleSummary = (schedule: CheckSchedule): string => {
  if (schedule.scheduleType === "period") {
    return `Every ${formatSeconds(schedule.periodSeconds)} · ${formatSeconds(schedule.graceSeconds)} grace`;
  }
  return `${schedule.cronExpr} (${schedule.timezone}) · ${formatSeconds(schedule.graceSeconds)} grace`;
};

export const STATUS_LABELS: Record<CheckStatus, string> = {
  new: "New",
  up: "Up",
  grace: "Grace",
  down: "Down",
  paused: "Paused",
};

export const PING_KIND_LABELS: Record<PingKind, string> = {
  success: "Success",
  start: "Start",
  fail: "Fail",
  exit_code: "Exit code",
};

export const WEBHOOK_PRESET_LABELS: Record<WebhookPreset, string> = {
  discord: "Discord",
  slack: "Slack",
  ntfy: "ntfy",
  generic: "Custom JSON",
};

export const copyTextToClipboard = async (text: string): Promise<boolean> => {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== "undefined") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    try {
      const copied = document.execCommand("copy");
      textarea.remove();
      return copied;
    } catch {
      textarea.remove();
      return false;
    }
  }
  return false;
};
