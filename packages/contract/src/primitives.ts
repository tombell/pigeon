import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

/**
 * Branded identifier for a monitored check (`checks.id`).
 */
export const CheckId = Schema.String.check(Schema.isNonEmpty()).pipe(Schema.brand("CheckId"));
export type CheckId = typeof CheckId.Type;

/**
 * Branded identifier for a recorded ping (`pings.id`).
 */
export const PingId = Schema.String.check(Schema.isNonEmpty()).pipe(Schema.brand("PingId"));
export type PingId = typeof PingId.Type;

/**
 * Branded identifier for a notification channel (`channels.id`).
 */
export const ChannelId = Schema.String.check(Schema.isNonEmpty()).pipe(Schema.brand("ChannelId"));
export type ChannelId = typeof ChannelId.Type;

/**
 * Branded identifier for a notification delivery log entry (`notifications.id`).
 */
export const NotificationId = Schema.String.check(Schema.isNonEmpty()).pipe(
  Schema.brand("NotificationId"),
);
export type NotificationId = typeof NotificationId.Type;

/**
 * URL-safe unlisted token used on public `/ping/:key` routes (`checks.ping_key`).
 */
const PING_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export const PingKey = Schema.String.check(
  Schema.isPattern(PING_KEY_PATTERN, {
    message: "Ping key must be 8-128 URL-safe characters (A-Z, a-z, 0-9, _, -)",
  }),
).pipe(Schema.brand("PingKey"));
export type PingKey = typeof PingKey.Type;

/**
 * Non-empty trimmed display string helper.
 */
export const NonEmptyString = Schema.String.check(
  Schema.makeFilter((value) => value.trim().length > 0, {
    message: "Must be a non-empty string",
  }),
);
export type NonEmptyString = typeof NonEmptyString.Type;

/**
 * Strictly positive integer (`>= 1`), used for period/grace durations and page limits.
 */
export const PositiveInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1, {
    message: "Must be a positive integer (>= 1)",
  }),
);
export type PositiveInt = typeof PositiveInt.Type;

/**
 * Non-negative integer (`>= 0`), used for counts and durations in milliseconds.
 */
export const NonNegativeInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, {
    message: "Must be a non-negative integer (>= 0)",
  }),
);
export type NonNegativeInt = typeof NonNegativeInt.Type;

/**
 * Wire date encoding: ISO-8601 date-time string with explicit timezone offset or `Z`
 * (e.g. `2026-11-27T21:00:00.000Z`).
 *
 * All API timestamps use explicit ISO-8601 strings on the wire so JSON serialization
 * stays unambiguous across Cloudflare Workers, D1, and browser clients.
 */
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export const IsoTimestamp = Schema.String.check(
  Schema.makeFilter(
    (value) => ISO_TIMESTAMP_PATTERN.test(value) && !Number.isNaN(Date.parse(value)),
    {
      message: "Must be a valid ISO-8601 timestamp with timezone (e.g. 2026-11-27T21:00:00.000Z)",
    },
  ),
);
export type IsoTimestamp = typeof IsoTimestamp.Type;

/**
 * Parses a validated IANA timezone name (e.g. `UTC`, `America/New_York`, `Europe/London`)
 * into an Effect `DateTime.TimeZone.Named`.
 */
export const parseIanaTimezone = (value: string): Option.Option<DateTime.TimeZone.Named> => {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed !== value) {
    return Option.none();
  }
  return DateTime.zoneMakeNamed(trimmed);
};

/**
 * Validated IANA timezone name (e.g. `UTC`, `America/New_York`, `Europe/London`).
 */
export const isValidIanaTimezone = (value: string): boolean =>
  Option.isSome(parseIanaTimezone(value));

export const IanaTimezone = Schema.String.check(
  Schema.makeFilter(isValidIanaTimezone, {
    message: "Must be a valid IANA timezone (e.g. UTC, America/New_York, Europe/London)",
  }),
);
export type IanaTimezone = typeof IanaTimezone.Type;

export interface CronParseFailure {
  readonly message: string;
  readonly cause?: unknown;
}

/**
 * Parses a 5-field cron expression (`minute hour day-of-month month day-of-week`)
 * using Effect's built-in `Cron.parse` so the contract and evaluator agree on syntax.
 */
export const parseFiveFieldCron = (
  value: string,
  zone: DateTime.TimeZone | string = "UTC",
  options?: { readonly onDstOverlap?: Cron.DstOverlapPolicy },
): Result.Result<Cron.Cron, CronParseFailure> => {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return Result.fail({ message: "Cron expression must not be empty" });
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    return Result.fail({
      message: `Cron expression must have exactly 5 fields (minute hour day-of-month month day-of-week), received ${String(fields.length)}`,
    });
  }
  const parsed = Cron.parse(trimmed, zone, options);
  if (Result.isFailure(parsed)) {
    return Result.fail({ message: parsed.failure.message, cause: parsed.failure });
  }
  return Result.succeed(parsed.success);
};

/**
 * Validated 5-field cron expression (`minute hour day-of-month month day-of-week`).
 */
export const isValidCronExpression = (value: string): boolean =>
  Result.isSuccess(parseFiveFieldCron(value));

export const CronExpression = Schema.String.check(
  Schema.makeFilter(isValidCronExpression, {
    message: "Must be a valid 5-field cron expression (minute hour day-of-month month day-of-week)",
  }),
);
export type CronExpression = typeof CronExpression.Type;

/**
 * Basic email address validation for email notification channels.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const EmailAddress = Schema.String.check(
  Schema.isPattern(EMAIL_PATTERN, {
    message: "Must be a valid email address",
  }),
);
export type EmailAddress = typeof EmailAddress.Type;

/**
 * HTTP(S) URL validation for webhook notification channels.
 */
export const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

export const HttpUrl = Schema.String.check(
  Schema.makeFilter(isValidHttpUrl, {
    message: "Must be a valid http:// or https:// URL",
  }),
);
export type HttpUrl = typeof HttpUrl.Type;
