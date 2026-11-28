import * as z from "zod/mini";

import { getApiBaseUrl } from "./config.ts";
import type {
  CheckListFilters,
  CreateChannelPayload,
  CreateCheckPayload,
  PingKind,
  SchedulePreviewPayload,
  TestChannelPayload,
  UpdateChannelPayload,
  UpdateCheckPayload,
} from "./schemas.ts";
import {
  ApiErrorBody,
  Channel,
  ChannelListResponse,
  Check,
  CheckListResponse,
  DashboardSummary,
  HealthResponse,
  PingListResponse,
  RunHistoryResponse,
  SchedulePreviewResponse,
  TestChannelResponse,
} from "./schemas.ts";

export type UnauthorizedHandler = () => void;

/**
 * A failed API call. `tag` is the API's error type (e.g. `CheckNotFound`, `InvalidSchedule`)
 * when the server sent one; `status` is `null` when the request never got a response.
 */
export class ApiCallError extends Error {
  readonly status: number | null;
  readonly tag: string | null;
  readonly field: string | null;

  constructor(options: {
    readonly message: string;
    readonly status: number | null;
    readonly tag?: string | null;
    readonly field?: string | null;
    readonly cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "ApiCallError";
    this.status = options.status;
    this.tag = options.tag ?? null;
    this.field = options.field ?? null;
  }

  get unauthorized(): boolean {
    return this.status === 401 || this.tag === "Unauthorized";
  }
}

const describeErrorBody = (body: ApiErrorBody): string | null => {
  const issues = body.issues?.map((issue) =>
    issue.path ? `${issue.path}: ${issue.message}` : issue.message,
  );
  if (issues && issues.length > 0) {
    return issues.join("; ");
  }
  return body.message?.trim() || null;
};

export const formatApiError = (error: unknown): string => {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "An unexpected API error occurred.";
};

const toApiError = async (response: Response): Promise<ApiCallError> => {
  const raw: unknown = await response.json().catch(() => null);
  const parsed = z.safeParse(ApiErrorBody, raw);
  const body = parsed.success ? parsed.data : null;
  return new ApiCallError({
    message:
      (body && describeErrorBody(body)) ??
      (response.status === 401
        ? "Authentication required."
        : `Request failed (${[response.status, response.statusText].filter(Boolean).join(" ")}).`),
    status: response.status,
    tag: body?._tag ?? null,
    field: body?.field ?? null,
  });
};

type QueryValue = string | number | undefined;

interface RequestOptions {
  readonly query?: Readonly<Record<string, QueryValue>>;
  readonly body?: unknown;
}

const buildUrl = (baseUrl: string, path: string, query?: RequestOptions["query"]): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) {
      params.set(key, String(value));
    }
  }
  const search = params.toString();
  return `${baseUrl}${path}${search ? `?${search}` : ""}`;
};

const sameOriginFetch: typeof globalThis.fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: init?.credentials ?? "same-origin" });

/**
 * Typed client for the Pigeon dashboard API. Responses are validated with zod/mini so a
 * mismatched server fails loudly instead of rendering partial data.
 */
export const createPigeonApi = (options?: {
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly onUnauthorized?: UnauthorizedHandler;
}) => {
  const baseUrl = options?.baseUrl ?? getApiBaseUrl();
  const fetchImpl = options?.fetch ?? sameOriginFetch;

  const send = async (
    method: string,
    path: string,
    requestOptions: RequestOptions = {},
  ): Promise<Response> => {
    let response: Response;
    try {
      response = await fetchImpl(buildUrl(baseUrl, path, requestOptions.query), {
        method,
        headers:
          requestOptions.body === undefined ? undefined : { "content-type": "application/json" },
        body: requestOptions.body === undefined ? undefined : JSON.stringify(requestOptions.body),
      });
    } catch (error) {
      throw new ApiCallError({
        message: "Unable to reach the Pigeon API.",
        status: null,
        cause: error,
      });
    }

    if (!response.ok) {
      const error = await toApiError(response);
      if (error.unauthorized) {
        options?.onUnauthorized?.();
      }
      throw error;
    }
    return response;
  };

  const request = async <Schema extends z.ZodMiniType>(
    method: string,
    path: string,
    schema: Schema,
    requestOptions?: RequestOptions,
  ): Promise<z.infer<Schema>> => {
    const response = await send(method, path, requestOptions);
    const raw: unknown = await response.json().catch(() => undefined);
    const parsed = z.safeParse(schema, raw);
    if (!parsed.success) {
      throw new ApiCallError({
        message: `Unexpected response from ${method} ${path}.`,
        status: response.status,
        tag: "InvalidResponse",
        cause: parsed.error,
      });
    }
    return parsed.data;
  };

  const requestNoContent = async (method: string, path: string): Promise<void> => {
    await send(method, path);
  };

  const segment = encodeURIComponent;

  return {
    health: () => request("GET", "/api/health", HealthResponse),
    checks: {
      list: (filters: CheckListFilters) =>
        request("GET", "/api/checks", CheckListResponse, { query: { ...filters } }),
      get: (id: string) => request("GET", `/api/checks/${segment(id)}`, Check),
      create: (payload: CreateCheckPayload) =>
        request("POST", "/api/checks", Check, { body: payload }),
      update: (id: string, payload: UpdateCheckPayload) =>
        request("PATCH", `/api/checks/${segment(id)}`, Check, { body: payload }),
      pause: (id: string) => request("POST", `/api/checks/${segment(id)}/pause`, Check),
      resume: (id: string) => request("POST", `/api/checks/${segment(id)}/resume`, Check),
      delete: (id: string) => requestNoContent("DELETE", `/api/checks/${segment(id)}`),
      previewSchedule: (payload: SchedulePreviewPayload) =>
        request("POST", "/api/schedule/preview", SchedulePreviewResponse, { body: payload }),
    },
    pings: {
      list: (
        id: string,
        query: { readonly limit?: number; readonly cursor?: string; readonly kind?: PingKind },
      ) => request("GET", `/api/checks/${segment(id)}/pings`, PingListResponse, { query }),
    },
    channels: {
      list: () => request("GET", "/api/channels", ChannelListResponse),
      create: (payload: CreateChannelPayload) =>
        request("POST", "/api/channels", Channel, { body: payload }),
      update: (id: string, payload: UpdateChannelPayload) =>
        request("PATCH", `/api/channels/${segment(id)}`, Channel, { body: payload }),
      delete: (id: string) => requestNoContent("DELETE", `/api/channels/${segment(id)}`),
      test: (id: string, payload: TestChannelPayload) =>
        request("POST", `/api/channels/${segment(id)}/test`, TestChannelResponse, {
          body: payload,
        }),
    },
    dashboard: {
      summary: () => request("GET", "/api/dashboard", DashboardSummary),
      runs: (limit: number) =>
        request("GET", "/api/dashboard/runs", RunHistoryResponse, { query: { limit } }),
    },
  };
};

export type PigeonApi = ReturnType<typeof createPigeonApi>;
