import { Check } from "@pigeon/contract";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import {
  buildBoardRemark,
  buildDocumentTitle,
  describePingEvent,
  sortChecksForBoard,
  toTileText,
} from "./board.ts";

const now = new Date("2026-11-27T12:00:00.000Z");

const makeCheck = (overrides: Partial<typeof Check.Encoded>): Check =>
  Schema.decodeUnknownSync(Check)({
    id: "chk_1",
    pingKey: "pingkey123",
    name: "Backup",
    description: null,
    tags: [],
    schedule: { scheduleType: "period", periodSeconds: 3600, graceSeconds: 600 },
    status: "up",
    lastPingAt: null,
    lastStartAt: null,
    nextDeadlineAt: null,
    channelIds: [],
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  });

describe("departures board", () => {
  it("lists missing and delayed checks first, then by soonest deadline", () => {
    const sorted = sortChecksForBoard([
      makeCheck({ id: "paused", name: "A", status: "paused" }),
      makeCheck({ id: "up-late", name: "B", nextDeadlineAt: "2026-11-27T14:00:00.000Z" }),
      makeCheck({ id: "up-soon", name: "C", nextDeadlineAt: "2026-11-27T12:05:00.000Z" }),
      makeCheck({ id: "grace", name: "D", status: "grace", nextDeadlineAt: now.toISOString() }),
      makeCheck({ id: "down", name: "E", status: "down" }),
    ]);

    expect(sorted.map((check) => check.id)).toEqual([
      "down",
      "grace",
      "up-soon",
      "up-late",
      "paused",
    ]);
  });

  it("pads and truncates tile text to a fixed width", () => {
    expect(toTileText("Log rotate", 12)).toBe("LOG ROTATE  ");
    expect(toTileText("Postgres nightly dump", 8)).toBe("POSTGRES");
  });

  it("reports a run that has started but not finished as in flight", () => {
    const remark = buildBoardRemark(
      makeCheck({
        lastPingAt: "2026-11-27T10:00:00.000Z",
        lastStartAt: "2026-11-27T11:50:00.000Z",
        nextDeadlineAt: "2026-11-27T13:00:00.000Z",
      }),
      now,
    );

    expect(remark.text).toBe("In flight, started 10m ago");
  });

  it("counts down the remaining grace window", () => {
    const remark = buildBoardRemark(
      makeCheck({ status: "grace", nextDeadlineAt: "2026-11-27T12:06:00.000Z" }),
      now,
    );

    expect(remark.text).toBe("Grace ends in 6m");
  });

  it("marks runs that finished during the grace window as late, but never failures", () => {
    expect(describePingEvent({ kind: "success", exitCode: null, priorStatus: "grace" })).toEqual({
      label: "LATE",
      tone: "late",
    });
    expect(describePingEvent({ kind: "exit_code", exitCode: 0, priorStatus: "grace" }).label).toBe(
      "LATE",
    );
    expect(describePingEvent({ kind: "exit_code", exitCode: 3, priorStatus: "grace" }).label).toBe(
      "EXIT 3",
    );
    expect(describePingEvent({ kind: "success", exitCode: null, priorStatus: null }).label).toBe(
      "ARRIVED",
    );
  });

  it("formats page titles with optional down count prefix", () => {
    expect(buildDocumentTitle()).toBe("Pigeon");
    expect(buildDocumentTitle("Arrivals")).toBe("Arrivals · Pigeon");
    expect(buildDocumentTitle("Arrivals", 2)).toBe("(2) Arrivals · Pigeon");
    expect(buildDocumentTitle("Channels")).toBe("Channels · Pigeon");
  });
});
