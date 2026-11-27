import type { CheckSchedule, CreateCheckPayload } from "@pigeon/contract";
import {
  CreateCheckPayload as CreateCheckPayloadSchema,
  isValidCronExpression,
  isValidIanaTimezone,
} from "@pigeon/contract";
import { computeNextDeadlines, formatUtcTimestamp } from "@pigeon/core";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

export type DurationUnit = "seconds" | "minutes" | "hours" | "days";

export const parseDurationUnit = (value: string): DurationUnit => {
  if (value === "seconds" || value === "minutes" || value === "hours" || value === "days") {
    return value;
  }
  return "minutes";
};

export const DURATION_UNIT_SECONDS: Record<DurationUnit, number> = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
  days: 86_400,
};

export interface SplitDuration {
  readonly value: string;
  readonly unit: DurationUnit;
}

export const splitDuration = (totalSeconds: number): SplitDuration => {
  if (totalSeconds > 0 && totalSeconds % 86_400 === 0) {
    return { value: String(totalSeconds / 86_400), unit: "days" };
  }
  if (totalSeconds > 0 && totalSeconds % 3600 === 0) {
    return { value: String(totalSeconds / 3600), unit: "hours" };
  }
  if (totalSeconds > 0 && totalSeconds % 60 === 0) {
    return { value: String(totalSeconds / 60), unit: "minutes" };
  }
  return { value: String(totalSeconds), unit: "seconds" };
};

export const toDurationSeconds = (rawValue: string, unit: DurationUnit): number => {
  const parsed = Number(rawValue.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return Number.NaN;
  }
  const seconds = parsed * DURATION_UNIT_SECONDS[unit];
  return Number.isInteger(seconds) ? seconds : Math.round(seconds);
};

export interface CheckFormValues {
  readonly name: string;
  readonly description: string;
  readonly tagsText: string;
  readonly scheduleType: "period" | "cron";
  readonly periodValue: string;
  readonly periodUnit: DurationUnit;
  readonly cronExpr: string;
  readonly timezone: string;
  readonly graceValue: string;
  readonly graceUnit: DurationUnit;
  readonly channelIds: ReadonlyArray<string>;
}

export interface CheckFormValidation {
  readonly errors: Partial<
    Record<"name" | "description" | "tags" | "period" | "cronExpr" | "timezone" | "grace", string>
  >;
  readonly schedule: CheckSchedule | null;
  readonly payload: CreateCheckPayload | null;
}

export const parseTagsText = (tagsText: string): Array<string> => {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const part of tagsText.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
};

export const validateCheckForm = (values: CheckFormValues): CheckFormValidation => {
  const errors: Partial<
    Record<"name" | "description" | "tags" | "period" | "cronExpr" | "timezone" | "grace", string>
  > = {};

  const trimmedName = values.name.trim();
  if (trimmedName.length === 0) {
    errors.name = "Check name is required.";
  } else if (trimmedName.length > 120) {
    errors.name = "Check name must be at most 120 characters.";
  }

  const trimmedDescription = values.description.trim();
  if (trimmedDescription.length > 1000) {
    errors.description = "Description must be at most 1000 characters.";
  }

  const tags = parseTagsText(values.tagsText);
  const invalidTag = tags.find((tag) => tag.length > 64);
  if (invalidTag) {
    errors.tags = `Tag "${invalidTag.slice(0, 20)}..." exceeds 64 characters.`;
  }

  const graceSeconds = toDurationSeconds(values.graceValue, values.graceUnit);
  if (!Number.isInteger(graceSeconds) || graceSeconds < 1) {
    errors.grace = "Grace period must be a positive duration (>= 1 second).";
  }

  let schedule: CheckSchedule | null = null;
  if (values.scheduleType === "period") {
    const periodSeconds = toDurationSeconds(values.periodValue, values.periodUnit);
    if (!Number.isInteger(periodSeconds) || periodSeconds < 1) {
      errors.period = "Period must be a positive duration (>= 1 second).";
    } else if (!errors.grace) {
      schedule = {
        scheduleType: "period",
        periodSeconds,
        graceSeconds,
      };
    }
  } else {
    const trimmedCron = values.cronExpr.trim();
    const trimmedTz = values.timezone.trim();
    if (trimmedCron.length === 0) {
      errors.cronExpr = "Cron expression is required.";
    } else if (!isValidCronExpression(trimmedCron)) {
      errors.cronExpr =
        "Must be a valid 5-field cron expression (minute hour day-of-month month day-of-week).";
    }

    if (trimmedTz.length === 0) {
      errors.timezone = "IANA timezone is required (e.g. UTC, America/New_York, Europe/London).";
    } else if (!isValidIanaTimezone(trimmedTz)) {
      errors.timezone = `Unknown IANA timezone "${trimmedTz}".`;
    }

    if (!errors.cronExpr && !errors.timezone && !errors.grace) {
      schedule = {
        scheduleType: "cron",
        cronExpr: trimmedCron,
        timezone: trimmedTz,
        graceSeconds,
      };
    }
  }

  if (Object.keys(errors).length > 0 || !schedule) {
    return { errors, schedule, payload: null };
  }

  const candidate = {
    name: trimmedName,
    description: trimmedDescription.length > 0 ? trimmedDescription : null,
    tags,
    schedule,
    channelIds: [...values.channelIds],
  };

  try {
    const decoded = Schema.decodeUnknownSync(CreateCheckPayloadSchema)(candidate);
    return { errors, schedule, payload: decoded };
  } catch (error) {
    return {
      errors: {
        ...errors,
        name: error instanceof Error ? error.message : "Invalid check configuration.",
      },
      schedule,
      payload: null,
    };
  }
};

export interface SchedulePreviewOccurrence {
  readonly expectedAt: string;
  readonly graceEndsAt: string;
}

export type SchedulePreviewResult =
  | { readonly ok: true; readonly occurrences: ReadonlyArray<SchedulePreviewOccurrence> }
  | { readonly ok: false; readonly message: string };

/**
 * Computes upcoming expected ping times and grace deadlines using `@pigeon/core`
 * so operators can verify period or timezone-aware cron schedules before saving.
 */
export const computeSchedulePreview = (
  schedule: CheckSchedule,
  from: Date = new Date(),
  count = 3,
): SchedulePreviewResult => {
  const occurrences: Array<SchedulePreviewOccurrence> = [];
  let cursor = from;

  for (let i = 0; i < count; i += 1) {
    const exit = Effect.runSyncExit(computeNextDeadlines(schedule, cursor));
    if (Exit.isFailure(exit)) {
      return {
        ok: false,
        message: "Unable to evaluate schedule preview.",
      };
    }
    const expectedIso = formatUtcTimestamp(exit.value.expectedAt);
    const graceIso = formatUtcTimestamp(exit.value.graceEndsAt);
    occurrences.push({
      expectedAt: expectedIso,
      graceEndsAt: graceIso,
    });
    cursor = new Date(exit.value.expectedAt.epochMilliseconds);
  }

  return { ok: true, occurrences };
};

export const COMMON_TIMEZONES: ReadonlyArray<string> = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Europe/Amsterdam",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Pacific/Auckland",
];

export const detectLocalTimezone = (): string => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && isValidIanaTimezone(tz)) {
      return tz;
    }
  } catch {
    // Fallback to UTC
  }
  return "UTC";
};
