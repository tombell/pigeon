import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { DbClient, DbPreparedStatement } from "./db.ts";

export const makeStubRuntimeContext = (): Context.Context<RuntimeContext> =>
  Context.make(RuntimeContext, {
    Type: "test",
    id: "test",
    env: {},
    get: () => Effect.succeed(undefined),
    set: (id) => Effect.succeed(id),
  });

export const resolveFetchUrl = (input: Parameters<typeof globalThis.fetch>[0]): string => {
  if (typeof input === "string") {
    return input;
  }
  if ("url" in input) {
    return input.url;
  }
  return input.toString();
};

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../../../migrations");

/**
 * Opens an in-memory SQLite database with foreign keys enabled and all numbered
 * D1 SQL migrations applied.
 */
export function openMigratedDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .toSorted();

  for (const file of files) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }

  return db;
}

const toSqlInputValue = (value: unknown): SQLInputValue => {
  if (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint"
  ) {
    return value ?? null;
  }
  return String(value);
};

interface SqliteDbClientOptions {
  readonly maxBindParams?: number;
  readonly onBatch?: (statementCount: number) => void;
}

/**
 * Thin `DbClient` adapter over Node's built-in `DatabaseSync` so tests exercise
 * the real SQLite migrations, CHECK constraints, foreign keys, and indexes.
 */
export function makeSqliteDbClient<R = never>(
  sqlite: DatabaseSync,
  options?: SqliteDbClientOptions,
): DbClient<R> {
  const runners = new WeakMap<
    DbPreparedStatement<R>,
    () => {
      readonly results: ReadonlyArray<never>;
      readonly success: boolean;
      readonly meta: { readonly changes: number };
    }
  >();

  const makeStatement = (
    query: string,
    params: ReadonlyArray<unknown> = [],
  ): DbPreparedStatement<R> => {
    const executeRun = <T>() => {
      const stmt = sqlite.prepare(query);
      const info = stmt.run(...params.map(toSqlInputValue));
      return {
        results: [] as Array<T>,
        success: true,
        meta: { changes: Number(info.changes) },
      };
    };

    const statement: DbPreparedStatement<R> = {
      bind: (...values) => {
        if (options?.maxBindParams !== undefined && values.length > options.maxBindParams) {
          throw new Error(
            `D1 bind limit exceeded: ${String(values.length)} > ${String(options.maxBindParams)}`,
          );
        }
        return makeStatement(query, values);
      },
      all: <T>() =>
        Effect.sync(() => {
          const stmt = sqlite.prepare(query);
          const rawRows: unknown = stmt.all(...params.map(toSqlInputValue));
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- matches D1's caller-typed `.all<T>()` contract in tests
          const results = structuredClone(rawRows) as Array<T>;
          return { results, success: true };
        }),
      first: <T>() =>
        Effect.sync(() => {
          const stmt = sqlite.prepare(query);
          const row: unknown = stmt.get(...params.map(toSqlInputValue));
          if (row === undefined) {
            return null;
          }
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- matches D1's caller-typed `.first<T>()` contract in tests
          return structuredClone(row) as T;
        }),
      run: <T>() => Effect.sync(() => executeRun<T>()),
    };
    runners.set(statement, () => executeRun<never>());
    return statement;
  };

  return {
    prepare: (query) => makeStatement(query),
    batch: (statements: Array<DbPreparedStatement<R>>) =>
      Effect.sync(() => {
        options?.onBatch?.(statements.length);
        sqlite.exec("BEGIN");
        try {
          const results = statements.map((stmt) => {
            const run = runners.get(stmt);
            if (!run) {
              throw new Error("Statement did not originate from this DbClient");
            }
            return run();
          });
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      }),
  };
}
