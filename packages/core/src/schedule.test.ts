import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";

import type { ScheduleConfig } from "./index.ts";
import {
  computeGraceDeadline,
  computeNextDeadlines,
  computeNextExpectedAt,
  computePingRetentionCutoff,
  formatUtcTimestamp,
  PING_RETENTION_POLICY,
  validateSchedule,
} from "./index.ts";

describe("@pigeon/core schedule evaluator", () => {
  describe("period schedules", () => {
    it("computes next expected arrival and grace deadline for period + grace", async () => {
      const schedule: ScheduleConfig = {
        scheduleType: "period",
        periodSeconds: 3600,
        graceSeconds: 300,
      };

      const deadlines = await Effect.runPromise(
        computeNextDeadlines(schedule, "2026-11-27T12:00:00.000Z"),
      );

      expect(formatUtcTimestamp(deadlines.expectedAt)).toBe("2026-11-27T13:00:00.000Z");
      expect(formatUtcTimestamp(deadlines.graceEndsAt)).toBe("2026-11-27T13:05:00.000Z");
    });

    it("supports zero grace seconds", async () => {
      const schedule: ScheduleConfig = {
        scheduleType: "period",
        periodSeconds: 60,
        graceSeconds: 0,
      };

      const deadlines = await Effect.runPromise(
        computeNextDeadlines(schedule, "2026-11-27T12:00:00.000Z"),
      );

      expect(formatUtcTimestamp(deadlines.expectedAt)).toBe("2026-11-27T12:01:00.000Z");
      expect(formatUtcTimestamp(deadlines.graceEndsAt)).toBe("2026-11-27T12:01:00.000Z");
    });
  });

  describe("cron schedules with IANA timezones", () => {
    it("computes next occurrence in UTC and named IANA timezones", async () => {
      const londonSchedule: ScheduleConfig = {
        scheduleType: "cron",
        cronExpr: "0 9 * * 1-5",
        timezone: "Europe/London",
        graceSeconds: 600,
      };

      // 2026-07-03 is Friday in BST (UTC+1). 09:00 BST = 08:00 UTC.
      // Starting at 08:00 UTC (exact occurrence), next must be strictly after -> Monday 2026-07-06 08:00 UTC.
      const deadlines = await Effect.runPromise(
        computeNextDeadlines(londonSchedule, "2026-07-03T08:00:00.000Z"),
      );
      expect(formatUtcTimestamp(deadlines.expectedAt)).toBe("2026-07-06T08:00:00.000Z");
      expect(formatUtcTimestamp(deadlines.graceEndsAt)).toBe("2026-07-06T08:10:00.000Z");
    });

    it("handles winter vs summer offset in America/New_York", async () => {
      const nySchedule: ScheduleConfig = {
        scheduleType: "cron",
        cronExpr: "0 9 * * *",
        timezone: "America/New_York",
        graceSeconds: 300,
      };

      // January (EST = UTC-5): 09:00 local = 14:00 UTC.
      const winter = await Effect.runPromise(
        computeNextExpectedAt(nySchedule, "2026-01-15T12:00:00.000Z"),
      );
      expect(formatUtcTimestamp(winter)).toBe("2026-01-15T14:00:00.000Z");

      // July (EDT = UTC-4): 09:00 local = 13:00 UTC.
      const summer = await Effect.runPromise(
        computeNextExpectedAt(nySchedule, "2026-07-15T12:00:00.000Z"),
      );
      expect(formatUtcTimestamp(summer)).toBe("2026-07-15T13:00:00.000Z");
    });
  });

  describe("DST transitions", () => {
    it("handles DST spring-forward when a scheduled local time is skipped (America/New_York)", async () => {
      // On 2026-03-08 in America/New_York, clocks spring forward from 01:59:59 EST (-05:00)
      // to 03:00:00 EDT (-04:00). Local 02:30 does not exist.
      const schedule: ScheduleConfig = {
        scheduleType: "cron",
        cronExpr: "30 2 * * *",
        timezone: "America/New_York",
        graceSeconds: 300,
      };

      // Starting just before midnight EST on 2026-03-08 (2026-03-08T04:00:00Z = 23:00 EST Mar 7)
      const nextOnSpringDay = await Effect.runPromise(
        computeNextExpectedAt(schedule, "2026-03-08T04:00:00.000Z"),
      );
      // Effect Cron resolves a skipped gap time (02:30) to the shifted instant after the gap:
      // 03:30 EDT = 07:30:00.000Z.
      expect(formatUtcTimestamp(nextOnSpringDay)).toBe("2026-03-08T07:30:00.000Z");

      // The next day (2026-03-09) returns to normal 02:30 EDT = 06:30:00.000Z.
      const nextDay = await Effect.runPromise(computeNextExpectedAt(schedule, nextOnSpringDay));
      expect(formatUtcTimestamp(nextDay)).toBe("2026-03-09T06:30:00.000Z");
    });

    it("handles DST spring-forward in Europe/London", async () => {
      // On 2026-03-29 in Europe/London, clocks spring forward from 00:59:59 GMT (+00:00)
      // to 02:00:00 BST (+01:00). Local 01:15 is skipped.
      const schedule: ScheduleConfig = {
        scheduleType: "cron",
        cronExpr: "15 1 * * *",
        timezone: "Europe/London",
        graceSeconds: 60,
      };

      const nextOnSpringDay = await Effect.runPromise(
        computeNextExpectedAt(schedule, "2026-03-29T00:00:00.000Z"),
      );
      // Shifted past the gap: 02:15 BST = 01:15:00.000Z.
      expect(formatUtcTimestamp(nextOnSpringDay)).toBe("2026-03-29T01:15:00.000Z");

      // Next day: 01:15 BST = 00:15:00.000Z.
      const nextDay = await Effect.runPromise(computeNextExpectedAt(schedule, nextOnSpringDay));
      expect(formatUtcTimestamp(nextDay)).toBe("2026-03-30T00:15:00.000Z");
    });

    it("handles DST fall-back when a scheduled local time is repeated (Europe/Berlin)", async () => {
      // On 2026-10-25 in Europe/Berlin, 02:00-02:59 occurs twice:
      //   1st occurrence (CEST +02:00): 02:30 = 2026-10-25T00:30:00.000Z
      //   2nd occurrence (CET  +01:00): 02:30 = 2026-10-25T01:30:00.000Z
      const schedule: ScheduleConfig = {
        scheduleType: "cron",
        cronExpr: "30 2 * * *",
        timezone: "Europe/Berlin",
        graceSeconds: 300,
      };

      // Default policy ("earlier") picks the first occurrence, then jumps to the next day.
      const first = await Effect.runPromise(
        computeNextExpectedAt(schedule, "2026-10-25T00:00:00.000Z"),
      );
      expect(formatUtcTimestamp(first)).toBe("2026-10-25T00:30:00.000Z");

      const afterFirstDefault = await Effect.runPromise(computeNextExpectedAt(schedule, first));
      expect(formatUtcTimestamp(afterFirstDefault)).toBe("2026-10-26T01:30:00.000Z");

      // "later" policy picks only the second occurrence (post-fallback).
      const laterOnly = await Effect.runPromise(
        computeNextExpectedAt(schedule, "2026-10-25T00:00:00.000Z", { onDstOverlap: "later" }),
      );
      expect(formatUtcTimestamp(laterOnly)).toBe("2026-10-25T01:30:00.000Z");

      // "both" policy fires on both the earlier and later occurrences in order.
      const bothSecond = await Effect.runPromise(
        computeNextExpectedAt(schedule, first, { onDstOverlap: "both" }),
      );
      expect(formatUtcTimestamp(bothSecond)).toBe("2026-10-25T01:30:00.000Z");
    });

    it("handles DST fall-back in America/New_York", async () => {
      // On 2026-11-01 in America/New_York, 01:00-01:59 occurs twice:
      //   1st occurrence (EDT -04:00): 01:30 = 2026-11-01T05:30:00.000Z
      //   2nd occurrence (EST -05:00): 01:30 = 2026-11-01T06:30:00.000Z
      const schedule: ScheduleConfig = {
        scheduleType: "cron",
        cronExpr: "30 1 * * *",
        timezone: "America/New_York",
        graceSeconds: 300,
      };

      const first = await Effect.runPromise(
        computeNextExpectedAt(schedule, "2026-11-01T05:00:00.000Z"),
      );
      expect(formatUtcTimestamp(first)).toBe("2026-11-01T05:30:00.000Z");

      const nextDay = await Effect.runPromise(computeNextExpectedAt(schedule, first));
      expect(formatUtcTimestamp(nextDay)).toBe("2026-11-02T06:30:00.000Z");
    });
  });

  describe("validation and error handling", () => {
    it("rejects invalid period, grace, cron expression, timezone, and timestamp inputs", async () => {
      const badPeriod = await Effect.runPromise(
        Effect.flip(
          validateSchedule({
            scheduleType: "period",
            periodSeconds: 0,
            graceSeconds: 60,
          }),
        ),
      );
      expect(badPeriod._tag).toBe("ScheduleError");
      expect(badPeriod.field).toBe("periodSeconds");

      const badGrace = await Effect.runPromise(
        Effect.flip(computeGraceDeadline("2026-11-27T12:00:00.000Z", -1)),
      );
      expect(badGrace._tag).toBe("ScheduleError");
      expect(badGrace.field).toBe("graceSeconds");

      const sixFieldCron = await Effect.runPromise(
        Effect.flip(
          validateSchedule({
            scheduleType: "cron",
            cronExpr: "0 0 * * * *",
            timezone: "UTC",
            graceSeconds: 60,
          }),
        ),
      );
      expect(sixFieldCron._tag).toBe("ScheduleError");
      expect(sixFieldCron.field).toBe("cronExpr");

      const badTz = await Effect.runPromise(
        Effect.flip(
          validateSchedule({
            scheduleType: "cron",
            cronExpr: "0 * * * *",
            timezone: "Mars/Olympus_Mons",
            graceSeconds: 60,
          }),
        ),
      );
      expect(badTz._tag).toBe("ScheduleError");
      expect(badTz.field).toBe("timezone");

      const badTimestamp = await Effect.runPromise(
        Effect.flip(
          computeNextExpectedAt(
            { scheduleType: "period", periodSeconds: 60, graceSeconds: 60 },
            "not-a-timestamp",
          ),
        ),
      );
      expect(badTimestamp._tag).toBe("ScheduleError");
      expect(badTimestamp.field).toBe("timestamp");
    });
  });

  describe("retention policy helper", () => {
    it("computes the 30-day UTC retention cutoff", async () => {
      expect(PING_RETENTION_POLICY.maxAgeDays).toBe(30);
      expect(PING_RETENTION_POLICY.maxPingsPerCheck).toBe(100);
      expect(PING_RETENTION_POLICY.maxBodyBytes).toBe(10_240);

      const cutoff = await Effect.runPromise(
        computePingRetentionCutoff("2026-11-27T21:00:00.000Z"),
      );
      expect(formatUtcTimestamp(cutoff)).toBe("2026-10-28T21:00:00.000Z");
    });
  });
});
