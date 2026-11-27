import { describe, expect, it } from "vitest";

import { computeSchedulePreview, splitDuration, validateCheckForm } from "./schedule.ts";

describe("web schedule validation and preview", () => {
  it("validates a period schedule matching @pigeon/contract", () => {
    const result = validateCheckForm({
      name: "Nightly backup",
      description: "pg_dump to R2",
      tagsText: "backups, prod, backups",
      scheduleType: "period",
      periodValue: "24",
      periodUnit: "hours",
      cronExpr: "0 3 * * *",
      timezone: "UTC",
      graceValue: "15",
      graceUnit: "minutes",
      channelIds: ["chn_1"],
    });

    expect(result.errors).toEqual({});
    expect(result.schedule).toEqual({
      scheduleType: "period",
      periodSeconds: 86_400,
      graceSeconds: 900,
    });
    expect(result.payload).toEqual({
      name: "Nightly backup",
      description: "pg_dump to R2",
      tags: ["backups", "prod"],
      schedule: {
        scheduleType: "period",
        periodSeconds: 86_400,
        graceSeconds: 900,
      },
      channelIds: ["chn_1"],
    });
  });

  it("rejects non-positive durations, invalid cron expressions, and unknown timezones", () => {
    const invalidPeriod = validateCheckForm({
      name: "Bad period",
      description: "",
      tagsText: "",
      scheduleType: "period",
      periodValue: "0",
      periodUnit: "minutes",
      cronExpr: "",
      timezone: "UTC",
      graceValue: "-5",
      graceUnit: "seconds",
      channelIds: [],
    });

    expect(invalidPeriod.payload).toBeNull();
    expect(invalidPeriod.errors.period).toBeDefined();
    expect(invalidPeriod.errors.grace).toBeDefined();

    const invalidCron = validateCheckForm({
      name: "Bad cron",
      description: "",
      tagsText: "",
      scheduleType: "cron",
      periodValue: "1",
      periodUnit: "hours",
      cronExpr: "0 3 * *",
      timezone: "Mars/Olympus",
      graceValue: "10",
      graceUnit: "minutes",
      channelIds: [],
    });

    expect(invalidCron.payload).toBeNull();
    expect(invalidCron.errors.cronExpr).toBeDefined();
    expect(invalidCron.errors.timezone).toBeDefined();
  });

  it("computes upcoming deadlines for cron + timezone schedules via @pigeon/core", () => {
    const preview = computeSchedulePreview(
      {
        scheduleType: "cron",
        cronExpr: "0 3 * * *",
        timezone: "UTC",
        graceSeconds: 600,
      },
      new Date("2026-11-27T01:00:00.000Z"),
      2,
    );

    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.occurrences).toEqual([
        {
          expectedAt: "2026-11-27T03:00:00.000Z",
          graceEndsAt: "2026-11-27T03:10:00.000Z",
        },
        {
          expectedAt: "2026-11-28T03:00:00.000Z",
          graceEndsAt: "2026-11-28T03:10:00.000Z",
        },
      ]);
    }
  });

  it("splits seconds into the cleanest human duration unit", () => {
    expect(splitDuration(86_400)).toEqual({ value: "1", unit: "days" });
    expect(splitDuration(7200)).toEqual({ value: "2", unit: "hours" });
    expect(splitDuration(900)).toEqual({ value: "15", unit: "minutes" });
    expect(splitDuration(45)).toEqual({ value: "45", unit: "seconds" });
  });
});
