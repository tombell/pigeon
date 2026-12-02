import * as Schema from "effect/Schema";

import {
  ChannelId,
  CheckId,
  CronExpression,
  EmailAddress,
  HttpUrl,
  IanaTimezone,
  IsoTimestamp,
  NonEmptyString,
  NonNegativeInt,
  NotificationId,
  PingId,
  PingKey,
  PositiveInt,
} from "./primitives.ts";

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

export const HealthResponse = Schema.Struct({
  status: Schema.Literals(["ok", "degraded"]),
  service: Schema.String,
  database: Schema.Literals(["ok", "error"]),
  schemaVersion: Schema.NullOr(Schema.String),
  timestamp: IsoTimestamp,
}).annotate({ identifier: "HealthResponse" });
export type HealthResponse = typeof HealthResponse.Type;

// ---------------------------------------------------------------------------
// Checks & Schedules
// ---------------------------------------------------------------------------

export const CheckStatus = Schema.Literals(["new", "up", "grace", "down", "paused"]).annotate({
  identifier: "CheckStatus",
});
export type CheckStatus = typeof CheckStatus.Type;

export const ScheduleType = Schema.Literals(["period", "cron"]);
export type ScheduleType = typeof ScheduleType.Type;

/**
 * Period-based schedule: check must ping at least once every `periodSeconds`,
 * with `graceSeconds` of additional leeway before transitioning to `down`.
 */
export const PeriodSchedule = Schema.Struct({
  scheduleType: Schema.Literal("period"),
  periodSeconds: PositiveInt,
  graceSeconds: NonNegativeInt,
});
export type PeriodSchedule = typeof PeriodSchedule.Type;

/**
 * Cron-based schedule: check follows a 5-field `cronExpr` evaluated in an IANA `timezone`,
 * with `graceSeconds` of additional leeway after each scheduled occurrence.
 */
export const CronSchedule = Schema.Struct({
  scheduleType: Schema.Literal("cron"),
  cronExpr: CronExpression,
  timezone: IanaTimezone,
  graceSeconds: NonNegativeInt,
});
export type CronSchedule = typeof CronSchedule.Type;

/**
 * Discriminated union of the two supported check schedule styles.
 */
export const CheckSchedule = Schema.Union([PeriodSchedule, CronSchedule]).annotate({
  identifier: "CheckSchedule",
});
export type CheckSchedule = typeof CheckSchedule.Type;

export const CheckTag = Schema.String.check(
  Schema.makeFilter((value) => value.trim().length > 0 && value.length <= 64, {
    message: "Tag must be a non-empty string up to 64 characters",
  }),
);
export type CheckTag = typeof CheckTag.Type;

export const CheckName = NonEmptyString.check(
  Schema.isMaxLength(120, {
    message: "Check name must be at most 120 characters",
  }),
);
export type CheckName = typeof CheckName.Type;

export const CheckDescription = Schema.String.check(
  Schema.isMaxLength(1000, {
    message: "Check description must be at most 1000 characters",
  }),
);
export type CheckDescription = typeof CheckDescription.Type;

/**
 * Monitored check domain model matching the D1 `checks` table and linked `check_channels`.
 *
 * `nextDeadlineAt` is `null` when a check is `paused` or still `new` before its first ping.
 */
export const Check = Schema.Struct({
  id: CheckId,
  pingKey: PingKey,
  name: CheckName,
  description: Schema.NullOr(CheckDescription),
  tags: Schema.Array(CheckTag),
  schedule: CheckSchedule,
  status: CheckStatus,
  lastPingAt: Schema.NullOr(IsoTimestamp),
  lastStartAt: Schema.NullOr(IsoTimestamp),
  nextDeadlineAt: Schema.NullOr(IsoTimestamp),
  channelIds: Schema.Array(ChannelId),
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).annotate({ identifier: "Check" });
export type Check = typeof Check.Type;

/**
 * A schedule as typed into a form. Only its shape is checked here, so the preview endpoint can
 * report which field is invalid (as `InvalidSchedule`) instead of rejecting the whole request.
 */
export const DraftSchedule = Schema.Union([
  Schema.Struct({
    scheduleType: Schema.Literal("period"),
    periodSeconds: Schema.Int,
    graceSeconds: Schema.Int,
  }),
  Schema.Struct({
    scheduleType: Schema.Literal("cron"),
    cronExpr: Schema.String,
    timezone: Schema.String,
    graceSeconds: Schema.Int,
  }),
]);
export type DraftSchedule = typeof DraftSchedule.Type;

/**
 * Request to preview a schedule's upcoming deadlines before saving it.
 */
export const SchedulePreviewPayload = Schema.Struct({
  schedule: DraftSchedule,
  /** Preview occurrences strictly after this instant; defaults to now. */
  from: Schema.optional(IsoTimestamp),
  count: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))),
});
export type SchedulePreviewPayload = typeof SchedulePreviewPayload.Type;

export const ScheduleOccurrence = Schema.Struct({
  expectedAt: IsoTimestamp,
  graceEndsAt: IsoTimestamp,
});
export type ScheduleOccurrence = typeof ScheduleOccurrence.Type;

export const SchedulePreviewResponse = Schema.Struct({
  occurrences: Schema.Array(ScheduleOccurrence),
}).annotate({ identifier: "SchedulePreviewResponse" });
export type SchedulePreviewResponse = typeof SchedulePreviewResponse.Type;

export const CheckListResponse = Schema.Struct({
  checks: Schema.Array(Check),
}).annotate({ identifier: "CheckListResponse" });
export type CheckListResponse = typeof CheckListResponse.Type;

/**
 * Payload for creating a new check. Accepts either `PeriodSchedule` or `CronSchedule`.
 */
export const CreateCheckPayload = Schema.Struct({
  name: CheckName,
  description: Schema.optional(Schema.NullOr(CheckDescription)),
  tags: Schema.optional(Schema.Array(CheckTag)),
  schedule: CheckSchedule,
  channelIds: Schema.optional(Schema.Array(ChannelId)),
});
export type CreateCheckPayload = typeof CreateCheckPayload.Type;

/**
 * Payload for updating an existing check. When `schedule` is supplied, it must be a complete
 * valid `PeriodSchedule` or `CronSchedule`.
 */
export const UpdateCheckPayload = Schema.Struct({
  name: Schema.optional(CheckName),
  description: Schema.optional(Schema.NullOr(CheckDescription)),
  tags: Schema.optional(Schema.Array(CheckTag)),
  schedule: Schema.optional(CheckSchedule),
  channelIds: Schema.optional(Schema.Array(ChannelId)),
});
export type UpdateCheckPayload = typeof UpdateCheckPayload.Type;

// ---------------------------------------------------------------------------
// Pings
// ---------------------------------------------------------------------------

export const PingKind = Schema.Literals(["success", "start", "fail", "exit_code"]).annotate({
  identifier: "PingKind",
});
export type PingKind = typeof PingKind.Type;

/**
 * Maximum body snippet size stored per ping (~10 KB, matching the D1 retention budget).
 */
export const MAX_PING_BODY_BYTES = 10_240 as const;

export const Ping = Schema.Struct({
  id: PingId,
  checkId: CheckId,
  kind: PingKind,
  receivedAt: IsoTimestamp,
  body: Schema.NullOr(Schema.String),
  remoteIp: Schema.NullOr(Schema.String),
  userAgent: Schema.NullOr(Schema.String),
  exitCode: Schema.NullOr(Schema.Int),
  durationMs: Schema.NullOr(NonNegativeInt),
  /** Check status when the ping arrived (`grace` means it arrived late); `null` for older pings. */
  priorStatus: Schema.NullOr(CheckStatus),
}).annotate({ identifier: "Ping" });
export type Ping = typeof Ping.Type;

export const PingListResponse = Schema.Struct({
  pings: Schema.Array(Ping),
  nextCursor: Schema.NullOr(Schema.String),
}).annotate({ identifier: "PingListResponse" });
export type PingListResponse = typeof PingListResponse.Type;

/**
 * Response returned by public `/ping/:key` ingestion endpoints.
 */
export const PingResponse = Schema.Struct({
  ok: Schema.Boolean,
  pingKey: Schema.String,
  kind: PingKind,
  exitCode: Schema.optional(Schema.NullOr(Schema.Int)),
  receivedAt: IsoTimestamp,
});
export type PingResponse = typeof PingResponse.Type;

// ---------------------------------------------------------------------------
// Run History
// ---------------------------------------------------------------------------

/**
 * Outcome of one run in a check's recent history:
 * - `ok`     : finished successfully while the check was on time
 * - `late`   : finished successfully during the grace window
 * - `fail`   : reported failure (`/fail` or a non-zero exit code)
 * - `missed` : the check went `down` without the job reporting in
 */
export const RunOutcome = Schema.Literals(["ok", "late", "fail", "missed"]);
export type RunOutcome = typeof RunOutcome.Type;

/**
 * One run in a check's history. `at` is when the run reported in, or when the check went
 * down for a `missed` run (`null` when that time is no longer known).
 */
export const RunHistoryEntry = Schema.Struct({
  outcome: RunOutcome,
  at: Schema.NullOr(IsoTimestamp),
  exitCode: Schema.NullOr(Schema.Int),
  durationMs: Schema.NullOr(NonNegativeInt),
}).annotate({ identifier: "RunHistoryEntry" });
export type RunHistoryEntry = typeof RunHistoryEntry.Type;

export const CheckRunHistory = Schema.Struct({
  checkId: CheckId,
  /** Oldest first, at most the requested number of runs. */
  runs: Schema.Array(RunHistoryEntry),
});
export type CheckRunHistory = typeof CheckRunHistory.Type;

export const RunHistoryResponse = Schema.Struct({
  histories: Schema.Array(CheckRunHistory),
}).annotate({ identifier: "RunHistoryResponse" });
export type RunHistoryResponse = typeof RunHistoryResponse.Type;

// ---------------------------------------------------------------------------
// Notification Channels
// ---------------------------------------------------------------------------

export const ChannelType = Schema.Literals(["email", "webhook"]);
export type ChannelType = typeof ChannelType.Type;

export const WebhookPreset = Schema.Literals(["generic", "discord", "slack", "ntfy"]).annotate({
  identifier: "WebhookPreset",
});
export type WebhookPreset = typeof WebhookPreset.Type;

export const EmailChannelConfig = Schema.Struct({
  type: Schema.Literal("email"),
  address: EmailAddress,
});
export type EmailChannelConfig = typeof EmailChannelConfig.Type;

export const WebhookChannelConfig = Schema.Struct({
  type: Schema.Literal("webhook"),
  url: HttpUrl,
  preset: WebhookPreset,
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
export type WebhookChannelConfig = typeof WebhookChannelConfig.Type;

export const ChannelConfig = Schema.Union([EmailChannelConfig, WebhookChannelConfig]).annotate({
  identifier: "ChannelConfig",
});
export type ChannelConfig = typeof ChannelConfig.Type;

export const ChannelName = NonEmptyString.check(
  Schema.isMaxLength(120, {
    message: "Channel name must be at most 120 characters",
  }),
);
export type ChannelName = typeof ChannelName.Type;

export const Channel = Schema.Struct({
  id: ChannelId,
  name: ChannelName,
  config: ChannelConfig,
  enabled: Schema.Boolean,
  createdAt: IsoTimestamp,
  updatedAt: IsoTimestamp,
}).annotate({ identifier: "Channel" });
export type Channel = typeof Channel.Type;

export const ChannelListResponse = Schema.Struct({
  channels: Schema.Array(Channel),
}).annotate({ identifier: "ChannelListResponse" });
export type ChannelListResponse = typeof ChannelListResponse.Type;

export const CreateChannelPayload = Schema.Struct({
  name: ChannelName,
  config: ChannelConfig,
  enabled: Schema.optional(Schema.Boolean),
});
export type CreateChannelPayload = typeof CreateChannelPayload.Type;

export const UpdateChannelPayload = Schema.Struct({
  name: Schema.optional(ChannelName),
  config: Schema.optional(ChannelConfig),
  enabled: Schema.optional(Schema.Boolean),
});
export type UpdateChannelPayload = typeof UpdateChannelPayload.Type;

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export const NotificationEvent = Schema.Literals(["down", "fail", "recovery", "test"]);
export type NotificationEvent = typeof NotificationEvent.Type;

export const NotificationStatus = Schema.Literals(["pending", "sent", "failed"]);
export type NotificationStatus = typeof NotificationStatus.Type;

export const Notification = Schema.Struct({
  id: NotificationId,
  checkId: Schema.NullOr(CheckId),
  channelId: ChannelId,
  event: NotificationEvent,
  status: NotificationStatus,
  attemptedAt: IsoTimestamp,
  deliveredAt: Schema.NullOr(IsoTimestamp),
  error: Schema.NullOr(Schema.String),
}).annotate({ identifier: "Notification" });
export type Notification = typeof Notification.Type;

export const TestChannelPayload = Schema.Struct({
  message: Schema.optional(
    Schema.String.check(
      Schema.isMaxLength(500, {
        message: "Test message must be at most 500 characters",
      }),
    ),
  ),
});
export type TestChannelPayload = typeof TestChannelPayload.Type;

export const TestChannelResponse = Schema.Struct({
  notification: Notification,
}).annotate({ identifier: "TestChannelResponse" });
export type TestChannelResponse = typeof TestChannelResponse.Type;

// ---------------------------------------------------------------------------
// Dashboard Summary
// ---------------------------------------------------------------------------

export const CheckStatusCounts = Schema.Struct({
  total: NonNegativeInt,
  new: NonNegativeInt,
  up: NonNegativeInt,
  grace: NonNegativeInt,
  down: NonNegativeInt,
  paused: NonNegativeInt,
});
export type CheckStatusCounts = typeof CheckStatusCounts.Type;

export const DashboardSummary = Schema.Struct({
  counts: CheckStatusCounts,
  recentlyDown: Schema.Array(Check),
  upcomingDeadlines: Schema.Array(Check),
  recentNotifications: Schema.Array(Notification),
  generatedAt: IsoTimestamp,
}).annotate({ identifier: "DashboardSummary" });
export type DashboardSummary = typeof DashboardSummary.Type;
