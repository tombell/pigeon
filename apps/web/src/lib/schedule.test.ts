import { ChannelId } from "@pigeon/contract";
import { describe, expect, it } from "vitest";

import { splitDuration, validateCheckForm } from "./schedule.ts";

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
      channelIds: [ChannelId.make("chn_1")],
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
      channelIds: [ChannelId.make("chn_1")],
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

  it("rejects durations that exceed the integer range after conversion to seconds", () => {
    const result = validateCheckForm({
      name: "Long interval",
      description: "",
      tagsText: "",
      scheduleType: "period",
      periodValue: "1000000000000000",
      periodUnit: "hours",
      cronExpr: "",
      timezone: "UTC",
      graceValue: "1000000000000000",
      graceUnit: "minutes",
      channelIds: [],
    });
    expect(result.errors.period).toBeDefined();
    expect(result.errors.grace).toBeDefined();
    expect(result.schedule).toBeNull();
    expect(result.payload).toBeNull();
  });

  it("allows 0-second grace periods while still rejecting empty or negative grace values", () => {
    const zeroGracePeriod = validateCheckForm({
      name: "Immediate alert check",
      description: "",
      tagsText: "",
      scheduleType: "period",
      periodValue: "5",
      periodUnit: "minutes",
      cronExpr: "0 3 * * *",
      timezone: "UTC",
      graceValue: "0",
      graceUnit: "seconds",
      channelIds: [],
    });
    expect(zeroGracePeriod.errors).toEqual({});
    expect(zeroGracePeriod.schedule).toEqual({
      scheduleType: "period",
      periodSeconds: 300,
      graceSeconds: 0,
    });

    const emptyGrace = validateCheckForm({
      name: "Empty grace check",
      description: "",
      tagsText: "",
      scheduleType: "period",
      periodValue: "5",
      periodUnit: "minutes",
      cronExpr: "0 3 * * *",
      timezone: "UTC",
      graceValue: "",
      graceUnit: "seconds",
      channelIds: [],
    });
    expect(emptyGrace.payload).toBeNull();
    expect(emptyGrace.errors.grace).toBeDefined();
  });

  it("splits seconds into the cleanest human duration unit", () => {
    expect(splitDuration(86_400)).toEqual({ value: "1", unit: "days" });
    expect(splitDuration(7200)).toEqual({ value: "2", unit: "hours" });
    expect(splitDuration(900)).toEqual({ value: "15", unit: "minutes" });
    expect(splitDuration(45)).toEqual({ value: "45", unit: "seconds" });
    expect(splitDuration(0)).toEqual({ value: "0", unit: "seconds" });
  });
});
