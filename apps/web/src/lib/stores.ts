import type { OnErrorRetry } from "@nanostores/query";
import { nanoquery, onErrorRetry } from "@nanostores/query";
import { atom, computed } from "nanostores";
import * as z from "zod/mini";

import { ApiCallError, createPigeonApi } from "./api.ts";
import { buildLoginRedirectUrl, fetchAuthSession } from "./auth.ts";
import type { SessionResponse } from "./auth.ts";
import { getApiBaseUrl } from "./config.ts";
import { $currentCheckId, $router } from "./router.ts";
import type {
  ChannelListResponse,
  Check,
  CheckListFilters,
  CheckListResponse,
  DashboardSummary,
  PingListResponse,
  RunHistoryResponse,
} from "./schemas.ts";
import { CheckStatus, PingKind } from "./schemas.ts";

// ---------------------------------------------------------------------------
// Query context
// ---------------------------------------------------------------------------

/**
 * Retries failures that may be transient (no response, or a 5xx) with nanoquery's backoff.
 * Anything else, such as a 4xx or a malformed response, fails the same way every time.
 */
export const retryTransientErrors: OnErrorRetry = (options) =>
  options.error instanceof ApiCallError &&
  options.error.status !== null &&
  options.error.status < 500
    ? undefined
    : onErrorRetry(options);

export const [createFetcherStore, createMutatorStore, { invalidateKeys, revalidateKeys }] =
  nanoquery({
    // Show cached data immediately and refetch it once it is older than 10s.
    dedupeTime: 10_000,
    revalidateOnFocus: true,
    revalidateOnReconnect: true,
    onErrorRetry: retryTransientErrors,
  });

/**
 * Keys are slash-separated paths, so one prefix covers everything beneath it: `checks/`
 * includes lists, details, and ping history; `dashboard/` the summary.
 */
export const keyPrefixes = {
  checks: "checks/",
  checkLists: "checks/list/",
  checkDetail: (id: string) => `checks/detail/${id}`,
  channels: "channels",
  dashboard: "dashboard/",
};

const startsWith =
  (prefix: string) =>
  (key: string): boolean =>
    key.startsWith(prefix);

/**
 * True while a fetcher store has neither data nor an error yet.
 *
 * `@nanostores/query` initializes stores with `{ loading: false }` and only flips `loading` to
 * `true` once `useStore`'s `useEffect` subscribes, so checking `result.loading` alone briefly
 * renders empty states on the first frame.
 */
export const isQueryPending = (result: {
  readonly data?: unknown;
  readonly error?: unknown;
}): boolean => result.data === undefined && result.error === undefined;

/** Refreshes everything derived from checks after a check is created, changed, or deleted. */
export const revalidateCheckData = (): void => {
  revalidateKeys(startsWith(keyPrefixes.checks));
  revalidateKeys(startsWith(keyPrefixes.dashboard));
};

// ---------------------------------------------------------------------------
// Session and API client
// ---------------------------------------------------------------------------

export const $session = createFetcherStore<SessionResponse, unknown>("auth/session", {
  fetcher: () => fetchAuthSession(),
  dedupeTime: Number.POSITIVE_INFINITY,
  revalidateOnFocus: false,
});

const handleUnauthorized = (): void => {
  const session = $session.get().data;
  if (session?.mode === "password") {
    window.location.assign(buildLoginRedirectUrl(window.location.pathname, window.location.search));
  } else if (session) {
    $session.mutate({ ...session, authenticated: false });
  }
};

export const api = createPigeonApi({
  baseUrl: getApiBaseUrl(),
  onUnauthorized: handleUnauthorized,
});

// ---------------------------------------------------------------------------
// Checks overview
// ---------------------------------------------------------------------------

/** How often the overview refreshes while it is on screen. */
export const BOARD_REFRESH_MS = 30_000;

const OverviewSearch = z.object({
  status: z.optional(z.string()),
  q: z.optional(z.string()),
  tag: z.optional(z.string()),
});

/** Overview filters live in the URL (`?status=down&q=backup&tag=prod`), so they survive navigation. */
export const $checkListFilters = computed($router, (page): CheckListFilters => {
  const search = z.safeParse(OverviewSearch, page?.route === "overview" ? page.search : {});
  const status = z.safeParse(CheckStatus, search.data?.status);
  const query = search.data?.q?.trim();
  const tag = search.data?.tag?.trim();
  return {
    status: status.success ? status.data : undefined,
    search: query && query.length > 0 ? query : undefined,
    tag: tag && tag.length > 0 ? tag : undefined,
  };
});

const encodeFilters = (filters: CheckListFilters): string => {
  const params = new URLSearchParams();
  if (filters.status) {
    params.set("status", filters.status);
  }
  if (filters.search) {
    params.set("q", filters.search);
  }
  if (filters.tag) {
    params.set("tag", filters.tag);
  }
  return params.toString();
};

const decodeFilters = (encoded: string): CheckListFilters => {
  const params = new URLSearchParams(encoded);
  const status = z.safeParse(CheckStatus, params.get("status"));
  return {
    status: status.success ? status.data : undefined,
    search: params.get("q") ?? undefined,
    tag: params.get("tag") ?? undefined,
  };
};

/** `?status=…&q=…&tag=…` for the overview URL with the given filters. */
export const overviewSearch = (filters: CheckListFilters): Record<string, string> =>
  Object.fromEntries(new URLSearchParams(encodeFilters(filters)));

const $checkListKey = computed([$router, $checkListFilters], (page, filters) =>
  page?.route === "overview" ? encodeFilters(filters) : null,
);

export const $checkList = createFetcherStore<CheckListResponse, unknown>(
  [keyPrefixes.checkLists, $checkListKey],
  {
    fetcher: (_prefix, encoded) => api.checks.list(decodeFilters(String(encoded))),
    revalidateInterval: BOARD_REFRESH_MS,
  },
);

export const $dashboardSummary = createFetcherStore<DashboardSummary, unknown>(
  `${keyPrefixes.dashboard}summary`,
  {
    fetcher: () => api.dashboard.summary(),
    revalidateInterval: BOARD_REFRESH_MS,
  },
);

/** Number of recent runs shown in each board row's history strip. */
export const RUN_HISTORY_LENGTH = 14;

export const $runHistory = createFetcherStore<RunHistoryResponse, unknown>(
  `${keyPrefixes.dashboard}runs`,
  {
    fetcher: () => api.dashboard.runs(RUN_HISTORY_LENGTH),
    revalidateInterval: BOARD_REFRESH_MS,
  },
);

// ---------------------------------------------------------------------------
// Current check
// ---------------------------------------------------------------------------

export const $currentCheck = createFetcherStore<Check, unknown>(
  ["checks/detail/", $currentCheckId],
  {
    fetcher: (_prefix, id) => api.checks.get(String(id)),
  },
);

/** Ping kind filter on the check page; `all` shows every kind. */
export const $pingKindFilter = atom<PingKind | "all">("all");

export const PING_PAGE_SIZE = 25;

/** The newest page of pings for the current check; older pages are loaded on demand. */
export const $latestPings = createFetcherStore<PingListResponse, unknown>(
  ["checks/detail/", $currentCheckId, "/pings/", $pingKindFilter],
  {
    fetcher: (_prefix, id, _suffix, kind) => {
      const parsedKind = z.safeParse(PingKind, kind);
      return api.pings.list(String(id), {
        limit: PING_PAGE_SIZE,
        kind: parsedKind.success ? parsedKind.data : undefined,
      });
    },
  },
);

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export const $channels = createFetcherStore<ChannelListResponse, unknown>(keyPrefixes.channels, {
  fetcher: () => api.channels.list(),
});

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export const $togglePause = createMutatorStore<Check, Check, unknown>(async ({ data: check }) => {
  const updated = await (check.status === "paused"
    ? api.checks.resume(check.id)
    : api.checks.pause(check.id));
  revalidateCheckData();
  return updated;
});

export const $deleteCheck = createMutatorStore<Check, void, unknown>(async ({ data: check }) => {
  await api.checks.delete(check.id);
  invalidateKeys(startsWith(keyPrefixes.checkDetail(check.id)));
  revalidateCheckData();
});

export const $deleteChannel = createMutatorStore<string, void, unknown>(async ({ data: id }) => {
  await api.channels.delete(id);
  revalidateKeys(keyPrefixes.channels);
  // Deleting a channel unsubscribes every check from it.
  revalidateKeys(startsWith(keyPrefixes.checks));
});
