import type { CheckSchedule, CreateCheckPayload } from "@pigeon/contract";
import { ChannelId } from "@pigeon/contract";
import * as Schema from "effect/Schema";

/**
 * Quick shape check for a cron expression. Field values are validated by the API, which the
 * form calls for its live schedule preview.
 */
export const hasFiveCronFields = (cronExpr: string): boolean =>
  cronExpr.trim().split(/\s+/).length === 5;

/** Whether the browser recognises `timezone` as an IANA zone (the API has the final say). */
export const isKnownTimezone = (timezone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
};

export const DurationUnit = Schema.Literals(["seconds", "minutes", "hours", "days"]);
export type DurationUnit = typeof DurationUnit.Type;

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

export const toDurationSeconds = (
  rawValue: string,
  unit: DurationUnit,
  options?: { readonly allowZero?: boolean },
): number => {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return Number.NaN;
  }
  const parsed = Number(trimmed);
  const allowZero = options?.allowZero ?? false;
  if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) {
    return Number.NaN;
  }
  const seconds = parsed * DURATION_UNIT_SECONDS[unit];
  const rounded = Number.isInteger(seconds) ? seconds : Math.round(seconds);
  return allowZero ? rounded : rounded >= 1 ? rounded : Number.NaN;
};

export const ScheduleType = Schema.Literals(["period", "cron"]);
export type ScheduleType = typeof ScheduleType.Type;

/** The check form as typed: numbers stay strings until validation. */
export const CheckFormValues = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  tagsText: Schema.String,
  scheduleType: ScheduleType,
  periodValue: Schema.String,
  periodUnit: DurationUnit,
  cronExpr: Schema.String,
  timezone: Schema.String,
  graceValue: Schema.String,
  graceUnit: DurationUnit,
  channelIds: Schema.Array(ChannelId),
});
export type CheckFormValues = typeof CheckFormValues.Type;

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

  const graceSeconds = toDurationSeconds(values.graceValue, values.graceUnit, { allowZero: true });
  if (graceSeconds > Number.MAX_SAFE_INTEGER) {
    errors.grace = "Grace period is too large.";
  } else if (!Number.isInteger(graceSeconds) || graceSeconds < 0) {
    errors.grace = "Grace period must be 0 or greater.";
  }

  let schedule: CheckSchedule | null = null;
  if (values.scheduleType === "period") {
    const periodSeconds = toDurationSeconds(values.periodValue, values.periodUnit);
    if (periodSeconds > Number.MAX_SAFE_INTEGER) {
      errors.period = "Period is too large.";
    } else if (!Number.isInteger(periodSeconds) || periodSeconds < 1) {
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
    } else if (!hasFiveCronFields(trimmedCron)) {
      errors.cronExpr =
        "Must be a valid 5-field cron expression (minute hour day-of-month month day-of-week).";
    }

    if (trimmedTz.length === 0) {
      errors.timezone = "IANA timezone is required (e.g. UTC, America/New_York, Europe/London).";
    } else if (!isKnownTimezone(trimmedTz)) {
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

  return {
    errors,
    schedule,
    payload: {
      name: trimmedName,
      description: trimmedDescription.length > 0 ? trimmedDescription : null,
      tags,
      schedule,
      channelIds: [...values.channelIds],
    },
  };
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
    if (tz && isKnownTimezone(tz)) {
      return tz;
    }
  } catch {
    // Fallback to UTC
  }
  return "UTC";
};
