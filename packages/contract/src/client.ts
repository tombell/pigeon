import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { PigeonApi } from "./api.ts";
import { AuthGroup } from "./auth.ts";

export type PigeonClient = HttpApiClient.ForApi<typeof PigeonApi>;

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
}

/**
 * Constructs a typed {@link PigeonClient} using the ambient `HttpClient` service.
 * Useful in Effect programs and tests that supply their own `HttpClient` layer.
 */
export const makePigeonClientFromHttpClient = (
  options?: Pick<PigeonClientOptions, "baseUrl">,
): Effect.Effect<PigeonClient, never, HttpClient.HttpClient> =>
  HttpApiClient.make(PigeonApi, {
    baseUrl: options?.baseUrl,
  });

export const makePigeonAuthClientFromHttpClient = (
  options?: Pick<PigeonClientOptions, "baseUrl">,
): Effect.Effect<PigeonAuthClient, never, HttpClient.HttpClient> =>
  HttpApiClient.fromGroup(AuthGroup, {
    baseUrl: options?.baseUrl,
  });

/**
 * Constructs a ready-to-run typed {@link PigeonClient} backed by `FetchHttpClient`.
 */
export const makePigeonClient = (options?: PigeonClientOptions): Effect.Effect<PigeonClient> => {
  const fetchLayer = options?.fetch
    ? FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, options.fetch)))
    : FetchHttpClient.layer;

  return makePigeonClientFromHttpClient({
    baseUrl: options?.baseUrl,
  }).pipe(Effect.provide(fetchLayer));
};
