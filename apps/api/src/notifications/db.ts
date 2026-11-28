import type * as Effect from "effect/Effect";

/**
 * Minimal subset of Cloudflare D1's `D1Result` needed by the notification
 * repository and channel store.
 */
export interface DbResult<T = unknown> {
  readonly results: ReadonlyArray<T>;
  readonly success: boolean;
  readonly meta?: {
    readonly changes?: number;
  };
}

/**
 * Minimal prepared-statement interface structurally compatible with
 * `@alchemy.run/cloudflare`'s `D1.PreparedStatement`.
 */
export interface DbPreparedStatement<R = never> {
  bind(...values: ReadonlyArray<unknown>): DbPreparedStatement<R>;
  all<T = unknown>(): Effect.Effect<DbResult<T>, never, R>;
  first<T = unknown>(): Effect.Effect<T | null, never, R>;
  run<T = unknown>(): Effect.Effect<DbResult<T>, never, R>;
}

/**
 * Minimal database interface structurally compatible with
 * `@alchemy.run/cloudflare`'s `D1.QueryDatabaseClient`.
 */
export interface DbClient<R = never> {
  prepare(query: string): DbPreparedStatement<R>;
  batch<T = unknown>(
    statements: Array<DbPreparedStatement<R>>,
  ): Effect.Effect<ReadonlyArray<DbResult<T>>, never, R>;
}
