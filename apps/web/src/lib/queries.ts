import type { QueryClient } from "@tanstack/react-query";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";

import type { PigeonApi } from "./api.ts";
import { ApiCallError } from "./api.ts";
import type { CheckListFilters, PingKind } from "./schemas.ts";

export type { CheckListFilters } from "./schemas.ts";

/**
 * Query keys are hierarchical so one invalidation covers everything beneath it: invalidating
 * `checks` refreshes lists, details, and ping history; `dashboard` refreshes summary and runs.
 */
export const queryKeys = {
  checks: ["checks"] as const,
  checkLists: ["checks", "list"] as const,
  checkList: (filters: CheckListFilters) => ["checks", "list", filters] as const,
  check: (id: string) => ["checks", "detail", id] as const,
  pings: (id: string, kind: PingKind | undefined) =>
    ["checks", "detail", id, "pings", kind ?? "all"] as const,
  channels: ["channels"] as const,
  dashboard: ["dashboard"] as const,
  dashboardSummary: ["dashboard", "summary"] as const,
  runHistory: (limit: number) => ["dashboard", "runs", limit] as const,
  health: ["health"] as const,
};

const PING_PAGE_SIZE = 25;

export const checkListQuery = (api: PigeonApi, filters: CheckListFilters) =>
  queryOptions({
    queryKey: queryKeys.checkList(filters),
    queryFn: () => api.checks.list(filters),
  });

export const checkQuery = (api: PigeonApi, id: string) =>
  queryOptions({
    queryKey: queryKeys.check(id),
    queryFn: () => api.checks.get(id),
  });

export const pingHistoryQuery = (api: PigeonApi, id: string, kind: PingKind | undefined) =>
  infiniteQueryOptions({
    queryKey: queryKeys.pings(id, kind),
    queryFn: ({ pageParam }) =>
      api.pings.list(id, { limit: PING_PAGE_SIZE, kind, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

export const channelsQuery = (api: PigeonApi) =>
  queryOptions({
    queryKey: queryKeys.channels,
    queryFn: () => api.channels.list(),
  });

export const dashboardSummaryQuery = (api: PigeonApi) =>
  queryOptions({
    queryKey: queryKeys.dashboardSummary,
    queryFn: () => api.dashboard.summary(),
  });

export const runHistoryQuery = (api: PigeonApi, limit: number) =>
  queryOptions({
    queryKey: queryKeys.runHistory(limit),
    queryFn: () => api.dashboard.runs(limit),
  });

export const healthQuery = (api: PigeonApi) =>
  queryOptions({
    queryKey: queryKeys.health,
    queryFn: () => api.health(),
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

/**
 * Retries failures that may be transient (no response, or a 5xx) up to twice. Anything else,
 * such as a 4xx or a malformed response, fails the same way on every attempt.
 */
export const shouldRetryQuery = (failureCount: number, error: unknown): boolean => {
  if (error instanceof ApiCallError && error.status !== null && error.status < 500) {
    return false;
  }
  return failureCount < MAX_RETRIES;
};
