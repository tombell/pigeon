import {
  AuthSession,
  Check,
  CheckId,
  CheckListResponse,
  CheckStatus,
  ChannelListResponse,
  DashboardSummary,
  DraftSchedule,
  PingKind,
  PingListResponse,
  RunHistoryResponse,
  SchedulePreviewResponse,
} from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { AsyncResult } from "effect/reactivity";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Query } from "effect/ui";

import { ApiError, PigeonApi, toApiError } from "./api.ts";
import { errorOf, valueOf } from "./results.ts";

/** How often the board refreshes while it is on screen. */
export const BOARD_REFRESH = "30 seconds";

/** Number of recent runs shown in each board row's history strip. */
export const RUN_HISTORY_LENGTH = 14;

export const PING_PAGE_SIZE = 25;

/** Show cached data at once and refetch it once it is older than this. */
const STALE_TIME = "10 seconds";

/** Everything derived from checks: lists, details, ping history and the dashboard. */
export const ChecksTag = Query.Tag("checks");
export const ChannelsTag = Query.Tag("channels");

/**
 * Runs a client call, turning its failure into an {@link ApiError}. A 401 means the session
 * ended, so it also refetches the session, which sends the app back to sign in.
 */
export const request = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catch((error_) => {
      const error = toApiError(error_);
      return error.reason === "Unauthorized"
        ? Effect.andThen(GetSession.invalidate(), Effect.fail(error))
        : Effect.fail(error);
    }),
  );

/** Failures that may be transient: no response, or a 5xx. A 4xx fails the same way every time. */
const isTransient = (error: ApiError): boolean =>
  error.reason === "Unreachable" || (error.status !== null && error.status >= 500);

/** Reads retry transient failures with backoff; writes never retry. */
const read = <A, R>(effect: Effect.Effect<A, ApiError, R>) =>
  effect.pipe(
    Effect.retry({
      while: isTransient,
      times: 3,
      schedule: Schedule.exponential("1 second"),
    }),
  );

export class GetSession extends Query.Service<GetSession>()("pigeon/GetSession", {
  success: AuthSession,
  error: ApiError,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { auth } = yield* PigeonApi;
      return () => read(auth.session().pipe(Effect.mapError(toApiError)));
    }),
  );
}

/** Overview filters, as the URL holds them. */
export const CheckListFilters = Schema.Struct({
  status: Schema.optional(CheckStatus),
  search: Schema.optional(Schema.String),
  tag: Schema.optional(Schema.String),
});
export type CheckListFilters = typeof CheckListFilters.Type;

export class ListChecks extends Query.Service<ListChecks>()("pigeon/ListChecks", {
  args: CheckListFilters,
  success: CheckListResponse,
  error: ApiError,
  staleTime: STALE_TIME,
  refetchInterval: BOARD_REFRESH,
  tags: [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return (query) => read(request(client.checks.list({ query })));
    }),
  );
}

export class GetDashboardSummary extends Query.Service<GetDashboardSummary>()(
  "pigeon/GetDashboardSummary",
  {
    success: DashboardSummary,
    error: ApiError,
    staleTime: STALE_TIME,
    refetchInterval: BOARD_REFRESH,
    tags: [ChecksTag],
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return () => read(request(client.dashboard.summary()));
    }),
  );
}

export class GetRunHistory extends Query.Service<GetRunHistory>()("pigeon/GetRunHistory", {
  success: RunHistoryResponse,
  error: ApiError,
  staleTime: STALE_TIME,
  refetchInterval: BOARD_REFRESH,
  tags: [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return () => read(request(client.dashboard.runs({ query: { limit: RUN_HISTORY_LENGTH } })));
    }),
  );
}

export class GetCheck extends Query.Service<GetCheck>()("pigeon/GetCheck", {
  args: { id: CheckId },
  success: Check,
  error: ApiError,
  staleTime: STALE_TIME,
  tags: [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id }) => read(request(client.checks.get({ params: { id } })));
    }),
  );
}

/** A transient refetch failure keeps the check, but a confirmed deletion supersedes it. */
export const loadedCheck = (result: AsyncResult.AsyncResult<Check, ApiError>) =>
  errorOf(result)?.reason === "CheckNotFound" ? undefined : valueOf(result);

/** A check's ping history, newest first; older pages load on request. */
export class ListPings extends Query.InfiniteService<ListPings>()("pigeon/ListPings", {
  args: { checkId: CheckId, kind: Schema.optional(PingKind) },
  page: PingListResponse,
  items: (page) => page.pings,
  key: (ping) => ping.id,
  error: ApiError,
  cursor: Schema.String,
  next: (lastPage) => Option.fromNullishOr(lastPage.nextCursor),
  staleTime: STALE_TIME,
  tags: [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ checkId, kind }, cursor) =>
        read(
          request(
            client.pings.list({
              params: { id: checkId },
              query: { limit: PING_PAGE_SIZE, kind, cursor: Option.getOrUndefined(cursor) },
            }),
          ),
        );
    }),
  );
}

export class ListChannels extends Query.Service<ListChannels>()("pigeon/ListChannels", {
  success: ChannelListResponse,
  error: ApiError,
  staleTime: STALE_TIME,
  tags: [ChannelsTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return () => read(request(client.channels.list()));
    }),
  );
}

/** Upcoming deadlines shown under the schedule being edited. */
export const SCHEDULE_PREVIEW_COUNT = 3;

/**
 * Previews a draft schedule through the API, which evaluates it with the same code as the sweep,
 * so the preview matches when alerts would fire and reports cron or timezone values the browser
 * cannot check.
 */
export class PreviewSchedule extends Query.Service<PreviewSchedule>()("pigeon/PreviewSchedule", {
  args: { schedule: DraftSchedule },
  success: SchedulePreviewResponse,
  error: ApiError,
  staleTime: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ schedule }) =>
        request(
          client.checks.previewSchedule({ payload: { schedule, count: SCHEDULE_PREVIEW_COUNT } }),
        );
    }),
  );
}
