import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { PigeonApi } from "./api.ts";
import { AuthGroup } from "./auth.ts";

/**
 * Typed HTTP client interface derived from {@link PigeonApi}.
 */
export type PigeonClient = HttpApiClient.ForApi<typeof PigeonApi>;

/**
 * Typed HTTP client for the dashboard session endpoints in {@link AuthGroup}.
 */
export type PigeonAuthClient = HttpApiClient.Client.Group<typeof AuthGroup, never, never>;

export interface PigeonClientOptions {
  /**
   * Base URL for API requests (e.g. `""` for same-origin browser calls or
   * `"https://pigeon.example.com"`).
   */
  readonly baseUrl?: string | URL | undefined;
  /**
   * Optional custom `fetch` implementation (defaults to `globalThis.fetch`).
   */
  readonly fetch?: typeof globalThis.fetch | undefined;
  /**
   * Optional request/client middleware transform (for example, attaching auth headers).
   */
  readonly transformClient?: ((client: HttpClient.HttpClient) => HttpClient.HttpClient) | undefined;
}

/**
 * Constructs a typed {@link PigeonClient} using the ambient `HttpClient` service.
 * Useful in Effect programs and tests that supply their own `HttpClient` layer.
 */
export const makePigeonClientFromHttpClient = (
  options?: Pick<PigeonClientOptions, "baseUrl" | "transformClient">,
): Effect.Effect<PigeonClient, never, HttpClient.HttpClient> =>
  HttpApiClient.make(PigeonApi, {
    baseUrl: options?.baseUrl,
    transformClient: options?.transformClient,
  });

/**
 * Constructs a typed {@link PigeonAuthClient} using the ambient `HttpClient` service.
 */
export const makePigeonAuthClientFromHttpClient = (
  options?: Pick<PigeonClientOptions, "baseUrl" | "transformClient">,
): Effect.Effect<PigeonAuthClient, never, HttpClient.HttpClient> =>
  HttpApiClient.fromGroup(AuthGroup, {
    baseUrl: options?.baseUrl,
    transformClient: options?.transformClient,
  });

/**
 * Constructs a ready-to-run typed {@link PigeonClient} backed by `FetchHttpClient`.
 *
 * Accepts either a base URL string or a {@link PigeonClientOptions} object with an
 * optional custom `fetch` implementation and `transformClient` hook.
 */
export const makePigeonClient = (
  options?: string | PigeonClientOptions,
): Effect.Effect<PigeonClient> => {
  const normalized: PigeonClientOptions =
    typeof options === "string" ? { baseUrl: options } : (options ?? {});

  const fetchLayer = normalized.fetch
    ? FetchHttpClient.layer.pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, normalized.fetch)),
      )
    : FetchHttpClient.layer;

  return makePigeonClientFromHttpClient({
    baseUrl: normalized.baseUrl,
    transformClient: normalized.transformClient,
  }).pipe(Effect.provide(fetchLayer));
};
