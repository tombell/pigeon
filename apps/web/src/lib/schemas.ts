import type * as Contract from "@pigeon/contract";
import * as z from "zod/mini";

import type { CheckStatus, RunHistoryEntry } from "./schemas.generated.ts";
export {
  CheckStatus,
  PingKind,
  WebhookPreset,
  CheckSchedule,
  Check,
  CheckListResponse,
  Ping,
  PingListResponse,
  ChannelConfig,
  Channel,
  ChannelListResponse,
  Notification,
  TestChannelResponse,
  DashboardSummary,
  RunHistoryEntry,
  RunHistoryResponse,
  HealthResponse,
  SchedulePreviewResponse,
} from "./schemas.generated.ts";
export interface CheckListFilters {
  readonly status: CheckStatus | undefined;
  readonly search: string | undefined;
  readonly tag: string | undefined;
}

export type RunOutcome = RunHistoryEntry["outcome"];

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
