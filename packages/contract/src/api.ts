import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import * as Schema from "effect/Schema";

import {
  ChannelDeliveryError,
  ChannelNotFound,
  CheckNotFound,
  InvalidSchedule,
  PingKeyNotFound,
  Unauthorized,
  ValidationError,
} from "./errors.ts";
import {
  Channel,
  ChannelListResponse,
  Check,
  CheckListResponse,
  CheckStatus,
  CreateChannelPayload,
  CreateCheckPayload,
  DashboardSummary,
  HealthResponse,
  PingKind,
  PingListResponse,
  PingResponse,
  RunHistoryResponse,
  SchedulePreviewPayload,
  SchedulePreviewResponse,
  TestChannelPayload,
  TestChannelResponse,
  UpdateChannelPayload,
  UpdateCheckPayload,
} from "./models.ts";
import { ChannelId, CheckId } from "./primitives.ts";

// ---------------------------------------------------------------------------
// Health Group
// ---------------------------------------------------------------------------

export const HealthGroup = HttpApiGroup.make("health").add(
  HttpApiEndpoint.get("check", "/api/health", {
    success: HealthResponse,
  }),
);

// ---------------------------------------------------------------------------
// Checks Group (authenticated dashboard/management API)
// ---------------------------------------------------------------------------

export const ChecksGroup = HttpApiGroup.make("checks")
  .add(
    HttpApiEndpoint.get("list", "/api/checks", {
      query: {
        status: Schema.optional(CheckStatus),
        tag: Schema.optional(Schema.String),
        search: Schema.optional(Schema.String),
      },
      success: CheckListResponse,
      error: [Unauthorized, ValidationError],
    }),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/checks/:id", {
      params: { id: CheckId },
      success: Check,
      error: [CheckNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/checks", {
      payload: CreateCheckPayload,
      success: Check.pipe(HttpApiSchema.status(201)),
      error: [InvalidSchedule, ValidationError, ChannelNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/checks/:id", {
      params: { id: CheckId },
      payload: UpdateCheckPayload,
      success: Check,
      error: [CheckNotFound, InvalidSchedule, ValidationError, ChannelNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("pause", "/api/checks/:id/pause", {
      params: { id: CheckId },
      success: Check,
      error: [CheckNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("resume", "/api/checks/:id/resume", {
      params: { id: CheckId },
      success: Check,
      error: [CheckNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/checks/:id", {
      params: { id: CheckId },
      success: HttpApiSchema.NoContent,
      error: [CheckNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("previewSchedule", "/api/schedule/preview", {
      payload: SchedulePreviewPayload,
      success: SchedulePreviewResponse,
      error: [InvalidSchedule, ValidationError, Unauthorized],
    }),
  );

// ---------------------------------------------------------------------------
// Pings Group (authenticated ping history API)
// ---------------------------------------------------------------------------

const PingListLimit = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: 200 }),
);

export const PingsGroup = HttpApiGroup.make("pings").add(
  HttpApiEndpoint.get("list", "/api/checks/:id/pings", {
    params: { id: CheckId },
    query: {
      limit: Schema.optional(PingListLimit),
      cursor: Schema.optional(Schema.String),
      kind: Schema.optional(PingKind),
    },
    success: PingListResponse,
    error: [CheckNotFound, ValidationError, Unauthorized],
  }),
);

// ---------------------------------------------------------------------------
// Public Ping Ingestion Group (`/ping/:key` unauthenticated surface)
//
// POST handlers intentionally omit a JSON payload schema so cron jobs can send
// arbitrary text/plain log snippets (capped at MAX_PING_BODY_BYTES by the API).
// ---------------------------------------------------------------------------

const ExitCodeParam = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 0, maximum: 255 }),
);

export const PingGroup = HttpApiGroup.make("ping")
  .add(
    HttpApiEndpoint.get("get", "/ping/:key", {
      params: { key: Schema.String },
      success: PingResponse,
      error: [PingKeyNotFound],
    }),
  )
  .add(
    HttpApiEndpoint.post("post", "/ping/:key", {
      params: { key: Schema.String },
      success: PingResponse,
      error: [PingKeyNotFound],
    }),
  )
  .add(
    HttpApiEndpoint.get("startGet", "/ping/:key/start", {
      params: { key: Schema.String },
      success: PingResponse,
      error: [PingKeyNotFound],
    }),
  )
  .add(
    HttpApiEndpoint.post("start", "/ping/:key/start", {
      params: { key: Schema.String },
      success: PingResponse,
      error: [PingKeyNotFound],
    }),
  )
  .add(
    HttpApiEndpoint.get("failGet", "/ping/:key/fail", {
      params: { key: Schema.String },
      success: PingResponse,
      error: [PingKeyNotFound],
    }),
  )
  .add(
    HttpApiEndpoint.post("fail", "/ping/:key/fail", {
      params: { key: Schema.String },
      success: PingResponse,
      error: [PingKeyNotFound],
    }),
  )
  .add(
    HttpApiEndpoint.get("exitCodeGet", "/ping/:key/:exitCode", {
      params: { key: Schema.String, exitCode: ExitCodeParam },
      success: PingResponse,
      error: [PingKeyNotFound, ValidationError],
    }),
  )
  .add(
    HttpApiEndpoint.post("exitCode", "/ping/:key/:exitCode", {
      params: { key: Schema.String, exitCode: ExitCodeParam },
      success: PingResponse,
      error: [PingKeyNotFound, ValidationError],
    }),
  );

// ---------------------------------------------------------------------------
// Channels Group (authenticated notification channel management API)
// ---------------------------------------------------------------------------

export const ChannelsGroup = HttpApiGroup.make("channels")
  .add(
    HttpApiEndpoint.get("list", "/api/channels", {
      success: ChannelListResponse,
      error: [Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.get("get", "/api/channels/:id", {
      params: { id: ChannelId },
      success: Channel,
      error: [ChannelNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("create", "/api/channels", {
      payload: CreateChannelPayload,
      success: Channel.pipe(HttpApiSchema.status(201)),
      error: [ValidationError, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.patch("update", "/api/channels/:id", {
      params: { id: ChannelId },
      payload: UpdateChannelPayload,
      success: Channel,
      error: [ChannelNotFound, ValidationError, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/api/channels/:id", {
      params: { id: ChannelId },
      success: HttpApiSchema.NoContent,
      error: [ChannelNotFound, Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.post("test", "/api/channels/:id/test", {
      params: { id: ChannelId },
      payload: Schema.optional(TestChannelPayload),
      success: TestChannelResponse,
      error: [ChannelNotFound, ChannelDeliveryError, Unauthorized],
    }),
  );

// ---------------------------------------------------------------------------
// Dashboard Group (authenticated overview summary API)
// ---------------------------------------------------------------------------

const RunHistoryLimit = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: 50 }),
);

export const DashboardGroup = HttpApiGroup.make("dashboard")
  .add(
    HttpApiEndpoint.get("summary", "/api/dashboard", {
      success: DashboardSummary,
      error: [Unauthorized],
    }),
  )
  .add(
    HttpApiEndpoint.get("runs", "/api/dashboard/runs", {
      query: {
        limit: Schema.optional(RunHistoryLimit),
      },
      success: RunHistoryResponse,
      error: [ValidationError, Unauthorized],
    }),
  );

// ---------------------------------------------------------------------------
// Combined Pigeon HTTP API
// ---------------------------------------------------------------------------

export const PigeonApi = HttpApi.make("pigeon")
  .add(HealthGroup)
  .add(ChecksGroup)
  .add(PingsGroup)
  .add(PingGroup)
  .add(ChannelsGroup)
  .add(DashboardGroup);
