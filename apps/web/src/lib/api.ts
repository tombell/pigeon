import type { PigeonAuthClient, PigeonClient } from "@pigeon/contract";
import {
  makePigeonAuthClientFromHttpClient,
  makePigeonClientFromHttpClient,
} from "@pigeon/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { getApiBaseUrl } from "./config.ts";

/**
 * A failed API call, reduced to what the dashboard shows. `reason` is the API's error tag
 * (e.g. `CheckNotFound`, `InvalidSchedule`) when the server sent one, `Unreachable` when the
 * request never got a response, and `InvalidResponse` when the response did not decode.
 */
export class ApiError extends Schema.TaggedError<ApiError>()("ApiError", {
  message: Schema.String,
  reason: Schema.String,
  /** The schedule field an `InvalidSchedule` error is about. */
  field: Schema.NullOr(Schema.String),
  /** The HTTP status, or `null` when the request never got a response. */
  status: Schema.NullOr(Schema.Number),
}) {}

const UNEXPECTED_RESPONSE = "Unexpected response from the Pigeon API.";

const statusOf = (error: unknown): number | null =>
  Predicate.isObject(error) &&
  "response" in error &&
  Predicate.isObject(error.response) &&
  "status" in error.response &&
  Predicate.isNumber(error.response.status)
    ? error.response.status
    : null;

const issuesMessage = (
  issues: ReadonlyArray<{ readonly path: string; readonly message: string }>,
) =>
  issues
    .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
    .join("; ");

/**
 * Turns anything an API client call fails with into an {@link ApiError}: the contract's tagged
 * errors keep their tag and message, transport failures and undecodable responses get a fixed
 * message.
 */
export const toApiError = (error: unknown): ApiError => {
  if (!Predicate.isObject(error) || !("_tag" in error) || !Predicate.isString(error._tag)) {
    return new ApiError({
      message: UNEXPECTED_RESPONSE,
      reason: "Unknown",
      field: null,
      status: null,
    });
  }
  if (error._tag === "HttpClientError" && "reason" in error && Predicate.isObject(error.reason)) {
    const reason = "_tag" in error.reason ? error.reason._tag : undefined;
    const status = statusOf(error.reason);
    if (reason === "StatusCodeError" && status !== null) {
      return new ApiError({
        message: status === 401 ? "Authentication required." : `Request failed (${status}).`,
        reason: status === 401 ? "Unauthorized" : "HttpError",
        field: null,
        status,
      });
    }
    if (reason === "DecodeError" || reason === "EmptyBodyError") {
      return new ApiError({
        message: UNEXPECTED_RESPONSE,
        reason: "InvalidResponse",
        field: null,
        status,
      });
    }
    return new ApiError({
      message: "Unable to reach the Pigeon API.",
      reason: "Unreachable",
      field: null,
      status: null,
    });
  }
  if (error._tag === "SchemaError") {
    return new ApiError({
      message: UNEXPECTED_RESPONSE,
      reason: "InvalidResponse",
      field: null,
      status: null,
    });
  }
  const message =
    "message" in error && Predicate.isString(error.message) ? error.message.trim() : "";
  const issues =
    "issues" in error && Array.isArray(error.issues) && error.issues.length > 0
      ? issuesMessage(error.issues)
      : "";
  return new ApiError({
    message: issues || message || "An unexpected API error occurred.",
    reason: error._tag,
    field: "field" in error && Predicate.isString(error.field) ? error.field : null,
    status: null,
  });
};

/** The message to show for a failed call. */
export const formatApiError = (error: unknown): string => toApiError(error).message;

/**
 * Typed clients for the Pigeon API, built from the contract shared with the Worker. Requires the
 * platform `HttpClient`, which the entry module provides.
 */
export class PigeonApi extends Context.Service<
  PigeonApi,
  {
    readonly client: PigeonClient;
    readonly auth: PigeonAuthClient;
  }
>()("pigeon/web/PigeonApi") {
  static readonly layer = Layer.effect(
    PigeonApi,
    Effect.gen(function* () {
      const baseUrl = getApiBaseUrl();
      return PigeonApi.of({
        client: yield* makePigeonClientFromHttpClient({ baseUrl }),
        auth: yield* makePigeonAuthClientFromHttpClient({ baseUrl }),
      });
    }),
  );
}
