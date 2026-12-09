import type { CheckSchedule } from "@pigeon/contract";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";

import type { CheckState } from "./index.ts";
import { applyPing, evaluateSweep, formatUtcTimestamp } from "./index.ts";
import { computeRunDurationMs } from "./state-machine.ts";

const utc = (iso: string): DateTime.Utc => DateTime.makeUnsafe(iso);

const periodSchedule: CheckSchedule = {
  scheduleType: "period",
  periodSeconds: 3600,
  graceSeconds: 300,
};

describe("@pigeon/core state machine", () => {
  describe("evaluateSweep boundary and lifecycle transitions", () => {
    it("keeps `up` checks up on the exact expected deadline and moves to `grace` one second after", async () => {
      const state: CheckState = {
        status: "up",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T12:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: utc("2026-11-27T13:00:00.000Z"),
        currentIncidentId: null,
      };

      // Exactly on the expected deadline -> still up.
      const atBoundary = await Effect.runPromise(evaluateSweep(state, "2026-11-27T13:00:00.000Z"));
      expect(atBoundary.changed).toBe(false);
      expect(atBoundary.nextStatus).toBe("up");
      expect(atBoundary.alert).toBeNull();

      // One second after expected deadline -> enters grace with deadline = expectedAt + 300s.
      const oneSecondAfter = await Effect.runPromise(
        evaluateSweep(state, "2026-11-27T13:00:01.000Z"),
      );
      expect(oneSecondAfter.changed).toBe(true);
      expect(oneSecondAfter.previousStatus).toBe("up");
      expect(oneSecondAfter.nextStatus).toBe("grace");
      expect(oneSecondAfter.alert).toBeNull();
      expect(formatUtcTimestamp(oneSecondAfter.nextDeadlineAt!)).toBe("2026-11-27T13:05:00.000Z");
    });

    it("keeps `grace` checks in grace on the exact grace deadline and moves to `down` one second after", async () => {
      const graceState: CheckState = {
        status: "grace",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T12:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: utc("2026-11-27T13:05:00.000Z"),
        currentIncidentId: null,
      };

      // Exactly on the grace deadline -> still in grace.
      const atBoundary = await Effect.runPromise(
        evaluateSweep(graceState, "2026-11-27T13:05:00.000Z"),
      );
      expect(atBoundary.changed).toBe(false);
      expect(atBoundary.nextStatus).toBe("grace");
      expect(atBoundary.alert).toBeNull();

      // One second after grace deadline -> transitions to down with alert.
      const oneSecondAfter = await Effect.runPromise(
        evaluateSweep(graceState, "2026-11-27T13:05:01.000Z"),
      );
      expect(oneSecondAfter.changed).toBe(true);
      expect(oneSecondAfter.previousStatus).toBe("grace");
      expect(oneSecondAfter.nextStatus).toBe("down");
      expect(oneSecondAfter.nextDeadlineAt).toBeNull();
      expect(oneSecondAfter.alert).toBe("down");
    });

    it("transitions directly from `up` to `down` when grace is 0 or already expired", async () => {
      const zeroGraceState: CheckState = {
        status: "up",
        schedule: { scheduleType: "period", periodSeconds: 60, graceSeconds: 0 },
        lastPingAt: utc("2026-11-27T12:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: utc("2026-11-27T12:01:00.000Z"),
        currentIncidentId: null,
      };

      const zeroGraceResult = await Effect.runPromise(
        evaluateSweep(zeroGraceState, "2026-11-27T12:01:01.000Z"),
      );
      expect(zeroGraceResult.changed).toBe(true);
      expect(zeroGraceResult.nextStatus).toBe("down");
      expect(zeroGraceResult.nextDeadlineAt).toBeNull();
      expect(zeroGraceResult.alert).toBe("down");

      // Sweep delayed past both expectedAt and graceEndsAt.
      const delayedSweepState: CheckState = {
        status: "up",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T12:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: utc("2026-11-27T13:00:00.000Z"),
        currentIncidentId: null,
      };
      const delayedResult = await Effect.runPromise(
        evaluateSweep(delayedSweepState, "2026-11-27T13:10:00.000Z"),
      );
      expect(delayedResult.changed).toBe(true);
      expect(delayedResult.nextStatus).toBe("down");
      expect(delayedResult.nextDeadlineAt).toBeNull();
      expect(delayedResult.alert).toBe("down");
    });

    it("never transitions or alerts `new`, `paused`, or already-`down` checks", async () => {
      for (const status of ["new", "paused", "down"] as const) {
        const state: CheckState = {
          status,
          schedule: periodSchedule,
          lastPingAt: status === "new" ? null : utc("2026-11-27T10:00:00.000Z"),
          lastStartAt: null,
          nextDeadlineAt: null,
          currentIncidentId: status === "down" ? "inc-existing" : null,
        };

        const result = await Effect.runPromise(evaluateSweep(state, "2026-11-27T20:00:00.000Z"));
        expect(result.changed).toBe(false);
        expect(result.nextStatus).toBe(status);
        expect(result.nextDeadlineAt).toBeNull();
        expect(result.alert).toBeNull();
      }
    });
  });

  describe("/start, success, /fail, and exit_code transitions", () => {
    it("measures duration for /start followed by success and schedules next deadline", async () => {
      const initial: CheckState = {
        status: "up",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T11:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: utc("2026-11-27T12:00:00.000Z"),
        currentIncidentId: null,
      };

      const started = await Effect.runPromise(
        applyPing(initial, { kind: "start" }, "2026-11-27T11:58:00.000Z"),
      );
      expect(started.nextStatus).toBe("up");
      expect(formatUtcTimestamp(started.lastStartAt!)).toBe("2026-11-27T11:58:00.000Z");
      expect(formatUtcTimestamp(started.nextDeadlineAt!)).toBe("2026-11-27T12:00:00.000Z");
      expect(started.durationMs).toBeNull();
      expect(started.alert).toBeNull();

      const afterStartState: CheckState = {
        ...initial,
        lastStartAt: started.lastStartAt,
        nextDeadlineAt: started.nextDeadlineAt,
      };

      const finished = await Effect.runPromise(
        applyPing(afterStartState, { kind: "success" }, "2026-11-27T12:00:45.500Z"),
      );
      expect(finished.nextStatus).toBe("up");
      expect(finished.lastStartAt).toBeNull();
      expect(finished.durationMs).toBe(165_500);
      expect(formatUtcTimestamp(finished.lastPingAt!)).toBe("2026-11-27T12:00:45.500Z");
      expect(formatUtcTimestamp(finished.nextDeadlineAt!)).toBe("2026-11-27T13:00:45.500Z");
      expect(finished.alert).toBeNull();
    });

    it("measures duration and transitions to `down` on /start followed by /fail", async () => {
      const initial: CheckState = {
        status: "up",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T11:00:00.000Z"),
        lastStartAt: utc("2026-11-27T11:59:00.000Z"),
        nextDeadlineAt: utc("2026-11-27T12:00:00.000Z"),
        currentIncidentId: null,
      };

      const failed = await Effect.runPromise(
        applyPing(initial, { kind: "fail" }, "2026-11-27T11:59:12.000Z"),
      );
      expect(failed.nextStatus).toBe("down");
      expect(failed.nextDeadlineAt).toBeNull();
      expect(failed.lastStartAt).toBeNull();
      expect(failed.durationMs).toBe(12_000);
      expect(failed.alert).toBe("down");

      // A second /fail while already `down` does NOT emit a duplicate down alert.
      const alreadyDown: CheckState = {
        ...initial,
        status: "down",
        lastPingAt: failed.lastPingAt,
        lastStartAt: null,
        nextDeadlineAt: null,
        currentIncidentId: "inc-1",
      };
      const secondFail = await Effect.runPromise(
        applyPing(alreadyDown, { kind: "fail" }, "2026-11-27T12:01:00.000Z"),
      );
      expect(secondFail.nextStatus).toBe("down");
      expect(secondFail.alert).toBeNull();
    });

    it("handles exit_code 0 as success and non-zero as failure", async () => {
      const downState: CheckState = {
        status: "down",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T11:00:00.000Z"),
        lastStartAt: utc("2026-11-27T12:00:00.000Z"),
        nextDeadlineAt: null,
        currentIncidentId: "inc-42",
      };

      const recovered = await Effect.runPromise(
        applyPing(downState, { kind: "exit_code", exitCode: 0 }, "2026-11-27T12:00:05.000Z"),
      );
      expect(recovered.nextStatus).toBe("up");
      expect(recovered.durationMs).toBe(5000);
      expect(recovered.alert).toBe("recovery");
      expect(recovered.resolvedIncidentId).toBe("inc-42");

      const upState: CheckState = {
        status: "up",
        schedule: periodSchedule,
        lastPingAt: recovered.lastPingAt,
        lastStartAt: null,
        nextDeadlineAt: recovered.nextDeadlineAt,
        currentIncidentId: null,
      };

      const nonZero = await Effect.runPromise(
        applyPing(upState, { kind: "exit_code", exitCode: 2 }, "2026-11-27T12:10:00.000Z"),
      );
      expect(nonZero.nextStatus).toBe("down");
      expect(nonZero.nextDeadlineAt).toBeNull();
      expect(nonZero.alert).toBe("down");
    });

    it("times out an in-flight /start that never finishes after graceSeconds", async () => {
      // Check is `up` with expectedAt far in the future (15:00), grace = 300s.
      const initial: CheckState = {
        status: "up",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T14:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: utc("2026-11-27T15:00:00.000Z"),
        currentIncidentId: null,
      };

      // Job starts early at 14:10:00 -> tightens nextDeadlineAt to 14:15:00.
      const started = await Effect.runPromise(
        applyPing(initial, { kind: "start" }, "2026-11-27T14:10:00.000Z"),
      );
      expect(formatUtcTimestamp(started.nextDeadlineAt!)).toBe("2026-11-27T14:15:00.000Z");

      const runningState: CheckState = {
        ...initial,
        lastStartAt: started.lastStartAt,
        nextDeadlineAt: started.nextDeadlineAt,
      };

      // Exactly at start + graceSeconds (14:15:00) -> still running / up.
      const atStartGrace = await Effect.runPromise(
        evaluateSweep(runningState, "2026-11-27T14:15:00.000Z"),
      );
      expect(atStartGrace.changed).toBe(false);
      expect(atStartGrace.nextStatus).toBe("up");

      // One second after start + graceSeconds (14:15:01) -> times out directly to `down`.
      const timedOut = await Effect.runPromise(
        evaluateSweep(runningState, "2026-11-27T14:15:01.000Z"),
      );
      expect(timedOut.changed).toBe(true);
      expect(timedOut.nextStatus).toBe("down");
      expect(timedOut.nextDeadlineAt).toBeNull();
      expect(timedOut.alert).toBe("down");
    });

    it("activates a `new` check on its first success ping and leaves `paused` checks untouched", async () => {
      const newCheck: CheckState = {
        status: "new",
        schedule: periodSchedule,
        lastPingAt: null,
        lastStartAt: null,
        nextDeadlineAt: null,
        currentIncidentId: null,
      };

      const firstPing = await Effect.runPromise(
        applyPing(newCheck, { kind: "success" }, "2026-11-27T12:00:00.000Z"),
      );
      expect(firstPing.nextStatus).toBe("up");
      expect(formatUtcTimestamp(firstPing.nextDeadlineAt!)).toBe("2026-11-27T13:00:00.000Z");
      expect(firstPing.alert).toBeNull();

      const pausedCheck: CheckState = {
        status: "paused",
        schedule: periodSchedule,
        lastPingAt: utc("2026-11-27T10:00:00.000Z"),
        lastStartAt: null,
        nextDeadlineAt: null,
        currentIncidentId: null,
      };

      const pausedPing = await Effect.runPromise(
        applyPing(pausedCheck, { kind: "fail" }, "2026-11-27T12:00:00.000Z"),
      );
      expect(pausedPing.changed).toBe(false);
      expect(pausedPing.nextStatus).toBe("paused");
      expect(pausedPing.nextDeadlineAt).toBeNull();
      expect(pausedPing.alert).toBeNull();
    });

    it("clamps negative clock-skew durations to 0", () => {
      expect(computeRunDurationMs(null, utc("2026-11-27T12:00:00.000Z"))).toBeNull();
      expect(
        computeRunDurationMs(utc("2026-11-27T12:00:05.000Z"), utc("2026-11-27T12:00:00.000Z")),
      ).toBe(0);
    });
  });
});
