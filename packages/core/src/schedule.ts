import type { CronSchedule, PeriodSchedule } from "@pigeon/contract";
import * as Cron from "effect/Cron";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

/**
 * Pure schedule configuration accepted by `@pigeon/core`.
 *
 * Compatible with `@pigeon/contract`'s `CheckSchedule` while also allowing
 * `graceSeconds: 0` (which is permitted by the D1 schema for immediate
 * `up -> down` transitions with no grace window).
 */
export interface PeriodScheduleConfig {
  readonly scheduleType: PeriodSchedule["scheduleType"];
  readonly periodSeconds: number;
  readonly graceSeconds: number;
}

export interface CronScheduleConfig {
  readonly scheduleType: CronSchedule["scheduleType"];
  readonly cronExpr: string;
  readonly timezone: string;
  readonly graceSeconds: number;
}

export type ScheduleConfig = PeriodScheduleConfig | CronScheduleConfig;

/**
 * Policy controlling how repeated wall-clock times during a DST fall-back
 * transition are scheduled.
 *
 * Defaults to `"earlier"` (first occurrence before the offset change).
 */
export type DstOverlapPolicy = Cron.DstOverlapPolicy;

export interface CronEvaluationOptions {
  readonly onDstOverlap?: DstOverlapPolicy | undefined;
}

/**
 * Computed deadlines for a check:
 * - `expectedAt`: when the next ping is expected (`up -> grace` boundary)
 * - `graceEndsAt`: `expectedAt + graceSeconds` (`grace -> down` boundary)
 */
export interface ScheduleDeadlines {
  readonly expectedAt: DateTime.Utc;
  readonly graceEndsAt: DateTime.Utc;
}

/**
 * Typed error raised when a schedule, cron expression, timezone, or timestamp
 * input is invalid.
 */
export class ScheduleError extends Data.TaggedError("ScheduleError")<{
  readonly message: string;
  readonly field?: "periodSeconds" | "cronExpr" | "timezone" | "graceSeconds" | "timestamp";
  readonly cause?: unknown;
}> {}

/**
 * Formats a `DateTime.Utc` as a canonical UTC RFC 3339 / ISO-8601 string with
 * fixed millisecond precision (`YYYY-MM-DDTHH:MM:SS.sssZ`), matching D1's
 * lexicographically sortable timestamp convention.
 */
export const formatUtcTimestamp = (instant: DateTime.Utc): string =>
  new Date(instant.epochMilliseconds).toISOString();

/**
 * Normalizes any `DateTime.DateTime.Input` into a `DateTime.Utc`, failing with
 * `ScheduleError` if the input cannot be parsed as a valid instant.
 */
export const toUtcDateTime = (
  input: DateTime.DateTime.Input,
): Effect.Effect<DateTime.Utc, ScheduleError> =>
  Effect.suspend(() => {
    const parsed = DateTime.make(input);
    if (Option.isNone(parsed)) {
      return Effect.fail(
        new ScheduleError({
          message: `Invalid timestamp input: ${String(input)}`,
          field: "timestamp",
        }),
      );
    }
    return Effect.succeed(DateTime.toUtc(parsed.value));
  });

const validateGraceSeconds = (graceSeconds: number): Effect.Effect<number, ScheduleError> => {
  if (!Number.isInteger(graceSeconds) || graceSeconds < 0) {
    return Effect.fail(
      new ScheduleError({
        message: `graceSeconds must be a non-negative integer, received ${String(graceSeconds)}`,
        field: "graceSeconds",
      }),
    );
  }
  return Effect.succeed(graceSeconds);
};

const validatePeriodSeconds = (periodSeconds: number): Effect.Effect<number, ScheduleError> => {
  if (!Number.isInteger(periodSeconds) || periodSeconds < 1) {
    return Effect.fail(
      new ScheduleError({
        message: `periodSeconds must be a positive integer (>= 1), received ${String(periodSeconds)}`,
        field: "periodSeconds",
      }),
    );
  }
  return Effect.succeed(periodSeconds);
};

/**
 * Parses a 5-field cron expression together with an IANA timezone name into a
 * Workers-compatible `effect/Cron` schedule.
 *
 * Uses `DateTime.zoneMakeNamed` (backed by standard `Intl.DateTimeFormat`, no
 * Node-only APIs) and rejects non-5-field expressions to stay aligned with
 * `@pigeon/contract`.
 */
export const parseCronSchedule = (
  cronExpr: string,
  timezone: string,
  options?: CronEvaluationOptions,
): Effect.Effect<Cron.Cron, ScheduleError> =>
  Effect.suspend(() => {
    const trimmedExpr = cronExpr.trim();
    if (trimmedExpr.length === 0) {
      return Effect.fail(
        new ScheduleError({
          message: "Cron expression must not be empty",
          field: "cronExpr",
        }),
      );
    }

    const fields = trimmedExpr.split(/\s+/);
    if (fields.length !== 5) {
      return Effect.fail(
        new ScheduleError({
          message: `Cron expression must have exactly 5 fields (minute hour day-of-month month day-of-week), received ${String(fields.length)}`,
          field: "cronExpr",
        }),
      );
    }

    const trimmedTz = timezone.trim();
    if (trimmedTz.length === 0 || trimmedTz !== timezone) {
      return Effect.fail(
        new ScheduleError({
          message: `Invalid IANA timezone: "${timezone}"`,
          field: "timezone",
        }),
      );
    }

    const zone = DateTime.zoneMakeNamed(trimmedTz);
    if (Option.isNone(zone)) {
      return Effect.fail(
        new ScheduleError({
          message: `Unknown IANA timezone: "${timezone}"`,
          field: "timezone",
        }),
      );
    }

    const parsed = Cron.parse(trimmedExpr, zone.value, {
      onDstOverlap: options?.onDstOverlap ?? "earlier",
    });
    if (Result.isFailure(parsed)) {
      return Effect.fail(
        new ScheduleError({
          message: parsed.failure.message,
          field: "cronExpr",
          cause: parsed.failure,
        }),
      );
    }

    return Effect.succeed(parsed.success);
  });

/**
 * Validates a `ScheduleConfig` (period or cron + IANA timezone + grace).
 */
export const validateSchedule = (schedule: ScheduleConfig): Effect.Effect<void, ScheduleError> =>
  Effect.gen(function* () {
    yield* validateGraceSeconds(schedule.graceSeconds);
    if (schedule.scheduleType === "period") {
      yield* validatePeriodSeconds(schedule.periodSeconds);
      return;
    }
    yield* parseCronSchedule(schedule.cronExpr, schedule.timezone);
  });

/**
 * Computes the next expected ping arrival time (`expectedAt`) strictly after
 * `from` for either a period schedule or a timezone-aware cron schedule.
 */
export const computeNextExpectedAt = (
  schedule: ScheduleConfig,
  from: DateTime.DateTime.Input,
  options?: CronEvaluationOptions,
): Effect.Effect<DateTime.Utc, ScheduleError> =>
  Effect.gen(function* () {
    yield* validateGraceSeconds(schedule.graceSeconds);
    const fromUtc = yield* toUtcDateTime(from);

    if (schedule.scheduleType === "period") {
      const periodSeconds = yield* validatePeriodSeconds(schedule.periodSeconds);
      return DateTime.add(fromUtc, { seconds: periodSeconds });
    }

    const cron = yield* parseCronSchedule(schedule.cronExpr, schedule.timezone, options);
    const nextDate = Cron.next(cron, fromUtc);
    return DateTime.fromDateUnsafe(nextDate);
  });

/**
 * Computes the grace window expiration timestamp (`expectedAt + graceSeconds`).
 */
export const computeGraceDeadline = (
  expectedAt: DateTime.DateTime.Input,
  graceSeconds: number,
): Effect.Effect<DateTime.Utc, ScheduleError> =>
  Effect.gen(function* () {
    const validGrace = yield* validateGraceSeconds(graceSeconds);
    const expectedUtc = yield* toUtcDateTime(expectedAt);
    return DateTime.add(expectedUtc, { seconds: validGrace });
  });

/**
 * Computes both the next expected arrival (`expectedAt`) and the grace
 * expiration (`graceEndsAt`) strictly after `from`.
 */
export const computeNextDeadlines = (
  schedule: ScheduleConfig,
  from: DateTime.DateTime.Input,
  options?: CronEvaluationOptions,
): Effect.Effect<ScheduleDeadlines, ScheduleError> =>
  Effect.gen(function* () {
    const expectedAt = yield* computeNextExpectedAt(schedule, from, options);
    const graceEndsAt = yield* computeGraceDeadline(expectedAt, schedule.graceSeconds);
    return { expectedAt, graceEndsAt };
  });
