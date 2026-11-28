/**
 * Runtime schemas for API responses, written with zod/mini so the dashboard bundle does not
 * carry Effect. The Worker's source of truth stays in `@pigeon/contract` (Effect Schema); the
 * `Conforms` checks at the bottom of this file fail `tsc` if a schema here drifts from the
 * contract's JSON shape. They cover field names and types, not refinements such as length
 * limits or cron syntax, which the API enforces and reports as validation errors.
 */
import type * as Contract from "@pigeon/contract";
import * as z from "zod/mini";

export const CheckStatus = z.enum(["new", "up", "grace", "down", "paused"]);
export type CheckStatus = z.infer<typeof CheckStatus>;

export const PingKind = z.enum(["success", "start", "fail", "exit_code"]);
export type PingKind = z.infer<typeof PingKind>;

export const WebhookPreset = z.enum(["generic", "discord", "slack", "ntfy"]);
export type WebhookPreset = z.infer<typeof WebhookPreset>;

export interface CheckListFilters {
  readonly status: CheckStatus | undefined;
  readonly search: string | undefined;
  readonly tag: string | undefined;
}

export const CheckSchedule = z.discriminatedUnion("scheduleType", [
  z.object({
    scheduleType: z.literal("period"),
    periodSeconds: z.number(),
    graceSeconds: z.number(),
  }),
  z.object({
    scheduleType: z.literal("cron"),
    cronExpr: z.string(),
    timezone: z.string(),
    graceSeconds: z.number(),
  }),
]);
export type CheckSchedule = z.infer<typeof CheckSchedule>;

export const Check = z.object({
  id: z.string(),
  pingKey: z.string(),
  name: z.string(),
  description: z.nullable(z.string()),
  tags: z.array(z.string()),
  schedule: CheckSchedule,
  status: CheckStatus,
  lastPingAt: z.nullable(z.string()),
  lastStartAt: z.nullable(z.string()),
  nextDeadlineAt: z.nullable(z.string()),
  channelIds: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Check = z.infer<typeof Check>;

export const CheckListResponse = z.object({ checks: z.array(Check) });
export type CheckListResponse = z.infer<typeof CheckListResponse>;

export const Ping = z.object({
  id: z.string(),
  checkId: z.string(),
  kind: PingKind,
  receivedAt: z.string(),
  body: z.nullable(z.string()),
  remoteIp: z.nullable(z.string()),
  userAgent: z.nullable(z.string()),
  exitCode: z.nullable(z.number()),
  durationMs: z.nullable(z.number()),
  priorStatus: z.nullable(CheckStatus),
});
export type Ping = z.infer<typeof Ping>;

export const PingListResponse = z.object({
  pings: z.array(Ping),
  nextCursor: z.nullable(z.string()),
});
export type PingListResponse = z.infer<typeof PingListResponse>;

export const ChannelConfig = z.discriminatedUnion("type", [
  z.object({ type: z.literal("email"), address: z.string() }),
  z.object({
    type: z.literal("webhook"),
    url: z.string(),
    preset: WebhookPreset,
    headers: z.optional(z.record(z.string(), z.string())),
  }),
]);

export const Channel = z.object({
  id: z.string(),
  name: z.string(),
  config: ChannelConfig,
  enabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Channel = z.infer<typeof Channel>;

export const ChannelListResponse = z.object({ channels: z.array(Channel) });
export type ChannelListResponse = z.infer<typeof ChannelListResponse>;

export const Notification = z.object({
  id: z.string(),
  checkId: z.nullable(z.string()),
  channelId: z.string(),
  event: z.enum(["down", "fail", "recovery", "test"]),
  status: z.enum(["pending", "sent", "failed"]),
  attemptedAt: z.string(),
  deliveredAt: z.nullable(z.string()),
  error: z.nullable(z.string()),
});

export const TestChannelResponse = z.object({ notification: Notification });

export const DashboardSummary = z.object({
  counts: z.object({
    total: z.number(),
    new: z.number(),
    up: z.number(),
    grace: z.number(),
    down: z.number(),
    paused: z.number(),
  }),
  recentlyDown: z.array(Check),
  upcomingDeadlines: z.array(Check),
  recentNotifications: z.array(Notification),
  generatedAt: z.string(),
});
export type DashboardSummary = z.infer<typeof DashboardSummary>;

export const RunHistoryEntry = z.object({
  outcome: z.enum(["ok", "late", "fail", "missed"]),
  at: z.nullable(z.string()),
  exitCode: z.nullable(z.number()),
  durationMs: z.nullable(z.number()),
});
export type RunHistoryEntry = z.infer<typeof RunHistoryEntry>;
export type RunOutcome = RunHistoryEntry["outcome"];

export const RunHistoryResponse = z.object({
  histories: z.array(z.object({ checkId: z.string(), runs: z.array(RunHistoryEntry) })),
});
export type RunHistoryResponse = z.infer<typeof RunHistoryResponse>;

export const HealthResponse = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string(),
  database: z.enum(["ok", "error"]),
  schemaVersion: z.nullable(z.string()),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

export const SchedulePreviewResponse = z.object({
  occurrences: z.array(z.object({ expectedAt: z.string(), graceEndsAt: z.string() })),
});
export type SchedulePreviewResponse = z.infer<typeof SchedulePreviewResponse>;

/** Body of an API error response, e.g. `{ _tag: "InvalidSchedule", message, field }`. */
export const ApiErrorBody = z.object({
  _tag: z.string(),
  message: z.optional(z.string()),
  field: z.optional(z.string()),
  issues: z.optional(z.array(z.object({ path: z.optional(z.string()), message: z.string() }))),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

// Request payloads are only sent, never parsed, so they use the contract's JSON types directly.
export type CreateCheckPayload = typeof Contract.CreateCheckPayload.Encoded;
export type UpdateCheckPayload = typeof Contract.UpdateCheckPayload.Encoded;
export type CreateChannelPayload = typeof Contract.CreateChannelPayload.Encoded;
export type UpdateChannelPayload = typeof Contract.UpdateChannelPayload.Encoded;
export type TestChannelPayload = typeof Contract.TestChannelPayload.Encoded;
export type SchedulePreviewPayload = typeof Contract.SchedulePreviewPayload.Encoded;

// ---------------------------------------------------------------------------
// Drift checks against @pigeon/contract (type-level only, no runtime cost)
// ---------------------------------------------------------------------------

type DeepReadonly<T> =
  T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<DeepReadonly<Item>>
    : T extends object
      ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
      : T;

type Same<A, B> =
  (<T>() => T extends DeepReadonly<A> ? 1 : 2) extends <T>() => T extends DeepReadonly<B> ? 1 : 2
    ? true
    : false;

/** Compiles only when the zod schema's output matches the contract's encoded (JSON) type. */
type Conforms<
  Schema extends z.ZodMiniType,
  ContractSchema extends { readonly Encoded: unknown },
> = Same<z.infer<Schema>, ContractSchema["Encoded"]>;

type Expect<T extends true> = T;

export type ContractConformance = [
  Expect<Conforms<typeof Check, typeof Contract.Check>>,
  Expect<Conforms<typeof CheckListResponse, typeof Contract.CheckListResponse>>,
  Expect<Conforms<typeof Ping, typeof Contract.Ping>>,
  Expect<Conforms<typeof PingListResponse, typeof Contract.PingListResponse>>,
  Expect<Conforms<typeof Channel, typeof Contract.Channel>>,
  Expect<Conforms<typeof ChannelListResponse, typeof Contract.ChannelListResponse>>,
  Expect<Conforms<typeof TestChannelResponse, typeof Contract.TestChannelResponse>>,
  Expect<Conforms<typeof DashboardSummary, typeof Contract.DashboardSummary>>,
  Expect<Conforms<typeof RunHistoryResponse, typeof Contract.RunHistoryResponse>>,
  Expect<Conforms<typeof HealthResponse, typeof Contract.HealthResponse>>,
  Expect<Conforms<typeof SchedulePreviewResponse, typeof Contract.SchedulePreviewResponse>>,
];
