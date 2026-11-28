import type { CheckId, CheckStatus, PingKind } from "@pigeon/contract";
import type { QueryClient } from "@tanstack/react-query";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

import type { PigeonApiRunner } from "./api.ts";
import { ApiCallError } from "./api.ts";

export interface CheckListFilters {
  readonly status: CheckStatus | undefined;
  readonly search: string | undefined;
}

/**
 * Query keys are hierarchical so one invalidation covers everything beneath it: invalidating
 * `checks` refreshes lists, details, and ping history; `dashboard` refreshes summary and runs.
 */
export const queryKeys = {
  checks: ["checks"] as const,
  checkLists: ["checks", "list"] as const,
  checkList: (filters: CheckListFilters) => ["checks", "list", filters] as const,
  check: (id: CheckId) => ["checks", "detail", id] as const,
  pings: (id: CheckId, kind: PingKind | undefined) =>
    ["checks", "detail", id, "pings", kind ?? "all"] as const,
  channels: ["channels"] as const,
  dashboard: ["dashboard"] as const,
  dashboardSummary: ["dashboard", "summary"] as const,
  runHistory: (limit: number) => ["dashboard", "runs", limit] as const,
  health: ["health"] as const,
};

const PING_PAGE_SIZE = 25;

export const checkListQuery = (api: PigeonApiRunner, filters: CheckListFilters) =>
  queryOptions({
    queryKey: queryKeys.checkList(filters),
    queryFn: () => api.run((client) => client.checks.list({ query: filters })),
  });

export const checkQuery = (api: PigeonApiRunner, id: CheckId) =>
  queryOptions({
    queryKey: queryKeys.check(id),
    queryFn: () => api.run((client) => client.checks.get({ params: { id } })),
  });

export const pingHistoryQuery = (api: PigeonApiRunner, id: CheckId, kind: PingKind | undefined) =>
  infiniteQueryOptions({
    queryKey: queryKeys.pings(id, kind),
    queryFn: ({ pageParam }) =>
      api.run((client) =>
        client.pings.list({
          params: { id },
          query: { limit: PING_PAGE_SIZE, kind, cursor: pageParam },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

export const channelsQuery = (api: PigeonApiRunner) =>
  queryOptions({
    queryKey: queryKeys.channels,
    queryFn: () => api.run((client) => client.channels.list()),
  });

export const dashboardSummaryQuery = (api: PigeonApiRunner) =>
  queryOptions({
    queryKey: queryKeys.dashboardSummary,
    queryFn: () => api.run((client) => client.dashboard.summary()),
  });

export const runHistoryQuery = (api: PigeonApiRunner, limit: number) =>
  queryOptions({
    queryKey: queryKeys.runHistory(limit),
    queryFn: () => api.run((client) => client.dashboard.runs({ query: { limit } })),
  });

export const healthQuery = (api: PigeonApiRunner) =>
  queryOptions({
    queryKey: queryKeys.health,
    queryFn: () => api.run((client) => client.health.check()),
  });

/**
 * Refreshes everything derived from checks after a check is created, changed, or deleted.
 */
export const invalidateCheckData = (queryClient: QueryClient): Promise<void> =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.checks }),
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
  ]).then(() => undefined);

const MAX_RETRIES = 2;

/** API errors a retry cannot fix: signed out, missing, or rejected input. */
const PERMANENT_ERROR_TAGS: ReadonlySet<string> = new Set([
  "Unauthorized",
  "CheckNotFound",
  "ChannelNotFound",
  "ValidationError",
  "InvalidSchedule",
]);

/**
 * Retries transient failures (network errors, 5xx) up to twice, but never permanent API errors.
 */
export const shouldRetryQuery = (failureCount: number, error: unknown): boolean => {
  if (
    error instanceof ApiCallError &&
    (error.unauthorized || (error.tag !== null && PERMANENT_ERROR_TAGS.has(error.tag)))
  ) {
    return false;
  }
  return failureCount < MAX_RETRIES;
};
