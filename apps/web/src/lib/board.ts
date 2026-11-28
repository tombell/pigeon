import type { Check, CheckStatus } from "@pigeon/contract";

import { formatRelativeTime } from "./format.ts";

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

const pad2 = (value: number): string => String(value).padStart(2, "0");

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
 * Browser tab title that surfaces missing checks, e.g. `(2) Pigeon`.
 */
export const buildDocumentTitle = (downCount: number): string =>
  downCount > 0 ? `(${downCount}) Pigeon` : "Pigeon";
