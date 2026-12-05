import type { Check, CheckStatus, Ping, RunHistoryEntry, RunOutcome } from "@pigeon/contract";

import { formatDurationMs, formatRelativeTime, formatTimestamp, pad2 } from "./format.ts";

/**
 * Departures-board vocabulary for each check status.
 */
export const BOARD_STATUS_LABELS: Record<CheckStatus, string> = {
  up: "ON TIME",
  grace: "DELAYED",
  down: "MISSING",
  new: "AWAITING",
  paused: "GROUNDED",
};

/** Text colour classes for each status on the board. */
export const BOARD_STATUS_TEXT: Record<CheckStatus, string> = {
  up: "text-board-green",
  grace: "text-board-amber",
  down: "text-board-red",
  new: "text-board-blue",
  paused: "text-board-grey",
};

/** Tinted split-flap tile classes for each status (keeps glyphs crisp ivory). */
export const BOARD_STATUS_FLAP: Record<CheckStatus, string> = {
  up: "flap-status-up",
  grace: "flap-status-grace",
  down: "flap-status-down",
  new: "flap-status-new",
  paused: "flap-status-paused",
};

/** Most urgent first, matching how a board lists problems at the top. */
export const BOARD_STATUS_ORDER: ReadonlyArray<CheckStatus> = [
  "down",
  "grace",
  "up",
  "new",
  "paused",
];

const statusRank = (status: CheckStatus): number => BOARD_STATUS_ORDER.indexOf(status);

const deadlineMs = (check: Check): number =>
  check.nextDeadlineAt === null ? Number.POSITIVE_INFINITY : Date.parse(check.nextDeadlineAt);

/**
 * Orders checks by urgency, then by soonest deadline, then by name.
 */
export const sortChecksForBoard = (checks: ReadonlyArray<Check>): Array<Check> =>
  [...checks].sort(
    (a, b) =>
      statusRank(a.status) - statusRank(b.status) ||
      deadlineMs(a) - deadlineMs(b) ||
      a.name.localeCompare(b.name),
  );

/**
 * Upper-cases and pads or truncates `text` to exactly `width` characters for a row of tiles.
 */
export const toTileText = (text: string, width: number): string =>
  text.toUpperCase().slice(0, width).padEnd(width, " ");

/**
 * Formats the due column as a local `HH:MM`, or `--:--` when nothing is expected.
 */
export const formatDueClock = (check: Check): string => {
  if ((check.status !== "up" && check.status !== "grace") || check.nextDeadlineAt === null) {
    return "--:--";
  }
  const date = new Date(check.nextDeadlineAt);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

export type BoardRemark = {
  readonly text: string;
  readonly detail: string | null;
};

const isRunInFlight = (check: Check): boolean =>
  check.lastStartAt !== null &&
  (check.lastPingAt === null || Date.parse(check.lastStartAt) > Date.parse(check.lastPingAt));

/**
 * Builds the remarks column: what an operator needs to know about the check right now.
 */
export const buildBoardRemark = (check: Check, now: Date): BoardRemark => {
  switch (check.status) {
    case "new":
      return { text: "Awaiting first ping", detail: null };
    case "paused":
      return { text: "Paused", detail: null };
    case "down":
      return {
        text: check.lastPingAt
          ? `No word since ${formatRelativeTime(check.lastPingAt, now)}`
          : "Never arrived",
        detail: null,
      };
    case "grace":
      return {
        text: check.nextDeadlineAt
          ? `Grace ends ${formatRelativeTime(check.nextDeadlineAt, now)}`
          : "In grace",
        detail: isRunInFlight(check)
          ? `Started ${formatRelativeTime(check.lastStartAt, now)}`
          : null,
      };
    case "up":
      if (isRunInFlight(check)) {
        return {
          text: `In flight, started ${formatRelativeTime(check.lastStartAt, now)}`,
          detail: null,
        };
      }
      return {
        text: `Arrived ${formatRelativeTime(check.lastPingAt, now)}`,
        detail: check.nextDeadlineAt
          ? `Due ${formatRelativeTime(check.nextDeadlineAt, now)}`
          : null,
      };
  }
};

/**
 * Browser tab title for a page, surfacing missing checks on the overview,
 * e.g. `Arrivals · Pigeon` or `(2) Arrivals · Pigeon`.
 */
export const buildDocumentTitle = (pageTitle?: string, downCount = 0): string => {
  const base = pageTitle ? `${pageTitle} · Pigeon` : "Pigeon";
  return downCount > 0 ? `(${downCount}) ${base}` : base;
};

const RUN_OUTCOME_LABELS: Record<RunOutcome, string> = {
  ok: "On time",
  late: "Late",
  fail: "Failed",
  missed: "Missed",
};

/**
 * Tooltip text for one run, e.g. `Failed · 27 Nov 2026, 03:04:00 · exit 1 · 4.1s`.
 */
export const describeRun = (run: RunHistoryEntry): string => {
  const parts = [RUN_OUTCOME_LABELS[run.outcome]];
  if (run.at !== null) {
    parts.push(formatTimestamp(run.at));
  }
  if (run.exitCode !== null && run.exitCode !== 0) {
    parts.push(`exit ${run.exitCode}`);
  }
  if (run.durationMs !== null) {
    parts.push(formatDurationMs(run.durationMs));
  }
  return parts.join(" · ");
};

/**
 * Screen-reader summary of a run strip, e.g. `Last 14 runs: 12 on time, 1 late, 1 missed`.
 */
export const summarizeRuns = (runs: ReadonlyArray<RunHistoryEntry>): string => {
  if (runs.length === 0) {
    return "No runs yet";
  }
  const counts = (["ok", "late", "fail", "missed"] as const).flatMap((outcome) => {
    const count = runs.filter((run) => run.outcome === outcome).length;
    return count > 0 ? [`${count} ${RUN_OUTCOME_LABELS[outcome].toLowerCase()}`] : [];
  });
  return `Last ${runs.length} runs: ${counts.join(", ")}`;
};

export type PingEventTone = "arrived" | "late" | "departed" | "failed";

export interface PingEventDescription {
  readonly label: string;
  readonly tone: PingEventTone;
}

const ARRIVED: PingEventDescription = { label: "ARRIVED", tone: "arrived" };
const ARRIVED_LATE: PingEventDescription = { label: "LATE", tone: "late" };

/**
 * Flight-log wording for a ping: a start departs, a success or exit 0 arrives (late when the
 * check was already in its grace window), and anything else fails.
 */
export const describePingEvent = (
  ping: Pick<Ping, "kind" | "exitCode" | "priorStatus">,
): PingEventDescription => {
  const arrived = ping.priorStatus === "grace" ? ARRIVED_LATE : ARRIVED;
  switch (ping.kind) {
    case "start":
      return { label: "DEPARTED", tone: "departed" };
    case "success":
      return arrived;
    case "fail":
      return { label: "FAILED", tone: "failed" };
    case "exit_code":
      return ping.exitCode === 0
        ? arrived
        : { label: `EXIT ${ping.exitCode ?? "?"}`, tone: "failed" };
  }
};
