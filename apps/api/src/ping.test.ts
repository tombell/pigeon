import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import { MAX_PING_BODY_BYTES } from "@pigeon/contract";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it } from "vitest";

import { makePigeonHttpLayer } from "./api.ts";
import type { DbClient, DbPreparedStatement, EmailTransport } from "./notifications/index.ts";
import { makeNotifier } from "./notifications/index.ts";
import { ingestPing, truncatePingBody } from "./ping.ts";

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../../../migrations");
const textEncoder = new TextEncoder();

function openMigratedDb(): DatabaseSync {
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
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint"
  ) {
    return value;
  }
  return String(value);
};

function makeSqliteDbClient<R = RuntimeContext>(
  sqlite: DatabaseSync,
  hooks?: { readonly onBatch?: (statementCount: number) => void },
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
    const statement: DbPreparedStatement<R> = {
      bind: (...values) => makeStatement(query, values),
      all: <T>() =>
        Effect.sync(() => {
          const stmt = sqlite.prepare(query);
          const rawRows = stmt.all(...params.map(toSqlInputValue));
          const serialized = JSON.stringify(rawRows);
          const results: Array<T> = JSON.parse(serialized);
          return { results, success: true };
        }),
      first: <T>() =>
        Effect.sync(() => {
          const stmt = sqlite.prepare(query);
          const row = stmt.get(...params.map(toSqlInputValue));
          if (row === undefined) {
            return null;
          }
          const serialized = JSON.stringify(row);
          const parsed: T = JSON.parse(serialized);
          return parsed;
        }),
      run: <T>() =>
        Effect.sync(() => {
          const stmt = sqlite.prepare(query);
          const info = stmt.run(...params.map(toSqlInputValue));
          return {
            results: [] as Array<T>,
            success: true,
            meta: { changes: Number(info.changes) },
          };
        }),
    };
    runners.set(statement, () => {
      const stmt = sqlite.prepare(query);
      const info = stmt.run(...params.map(toSqlInputValue));
      return {
        results: [],
        success: true,
        meta: { changes: Number(info.changes) },
      };
    });
    return statement;
  };

  return {
    prepare: (query) => makeStatement(query),
    batch: (statements: Array<DbPreparedStatement<R>>) =>
      Effect.sync(() => {
        hooks?.onBatch?.(statements.length);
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

const makeStubRuntimeContext = (): Context.Context<RuntimeContext> =>
  Context.make(RuntimeContext, {
    Type: "test",
    id: "test",
    env: {},
    get: () => Effect.succeed(undefined),
    set: (id) => Effect.succeed(id),
  });

function createPingTestApp(options: {
  readonly sqlite: DatabaseSync;
  readonly now: () => Date;
  readonly sentEmails: Array<Cloudflare.Email.SendEmailMessage>;
}) {
  const email: EmailTransport<RuntimeContext> = {
    send: (message) =>
      Effect.sync(() => {
        options.sentEmails.push(message);
      }),
  };

  const layer = makePigeonHttpLayer({
    db: makeSqliteDbClient(options.sqlite),
    email,
    fromEmail: "alerts@pigeon.test",
    alertEmail: "ops@pigeon.test",
    publicUrl: "https://pigeon.example.com",
    isDev: false,
    auth: {
      mode: "password",
      secret: "test-secret-password",
      secureCookie: true,
    },
    now: options.now,
  }).pipe(
    Layer.provide(RuntimeContext.phantom),
    Layer.provide(FileSystem.layerNoop({})),
    Layer.provide(Path.layer),
  );

  const web = HttpRouter.toWebHandler(layer, { disableLogger: true });
  const runtimeContext = makeStubRuntimeContext();
  return {
    handler: (request: Request) => web.handler(request, runtimeContext),
    dispose: web.dispose,
  };
}

function seedCheck(
  sqlite: DatabaseSync,
  overrides: {
    readonly id?: string;
    readonly pingKey?: string;
    readonly name?: string;
    readonly scheduleType?: "period" | "cron";
    readonly periodSeconds?: number | null;
    readonly cronExpr?: string | null;
    readonly timezone?: string | null;
    readonly graceSeconds?: number;
    readonly status?: "new" | "up" | "grace" | "down" | "paused";
    readonly lastPingAt?: string | null;
    readonly lastStartAt?: string | null;
    readonly nextDeadlineAt?: string | null;
    readonly currentIncidentId?: string | null;
  } = {},
) {
  const id = overrides.id ?? "chk_ping_1";
  const pingKey = overrides.pingKey ?? "key_backup_123456";
  const name = overrides.name ?? "Nightly Backup";
  const scheduleType = overrides.scheduleType ?? "period";
  const periodSeconds = scheduleType === "period" ? (overrides.periodSeconds ?? 3600) : null;
  const cronExpr = scheduleType === "cron" ? (overrides.cronExpr ?? "0 3 * * *") : null;
  const timezone = scheduleType === "cron" ? (overrides.timezone ?? "UTC") : null;
  const graceSeconds = overrides.graceSeconds ?? 300;
  const status = overrides.status ?? "new";
  const lastPingAt = overrides.lastPingAt ?? null;
  const lastStartAt = overrides.lastStartAt ?? null;
  const nextDeadlineAt =
    overrides.nextDeadlineAt !== undefined
      ? overrides.nextDeadlineAt
      : status === "up" || status === "grace"
        ? "2026-11-27T23:00:00.000Z"
        : null;
  const currentIncidentId = overrides.currentIncidentId ?? null;

  sqlite
    .prepare(
      `INSERT INTO checks (
         id, ping_key, name, schedule_type, period_seconds, cron_expr, timezone, grace_seconds,
         status, last_ping_at, last_start_at, next_deadline_at, current_incident_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      pingKey,
      name,
      scheduleType,
      periodSeconds,
      cronExpr,
      timezone,
      graceSeconds,
      status,
      lastPingAt,
      lastStartAt,
      nextDeadlineAt,
      currentIncidentId,
    );

  return { id, pingKey };
}

describe("truncatePingBody", () => {
  it("returns null for empty input and keeps bodies within 10 KB intact", () => {
    expect(truncatePingBody(null)).toBeNull();
    expect(truncatePingBody(undefined)).toBeNull();
    expect(truncatePingBody("")).toBeNull();
    expect(truncatePingBody("ok")).toBe("ok");
  });

  it("truncates oversized ASCII and multi-byte UTF-8 payloads cleanly to <= 10,240 bytes", () => {
    const oversizedAscii = "a".repeat(MAX_PING_BODY_BYTES + 2048);
    const truncatedAscii = truncatePingBody(oversizedAscii);
    expect(truncatedAscii).not.toBeNull();
    expect(textEncoder.encode(truncatedAscii ?? "").byteLength).toBe(MAX_PING_BODY_BYTES);

    // 4-byte emoji characters must not split a UTF-16 surrogate pair
    const oversizedEmoji = "🔥".repeat(3000);
    const truncatedEmoji = truncatePingBody(oversizedEmoji);
    expect(truncatedEmoji).not.toBeNull();
    const byteLen = textEncoder.encode(truncatedEmoji ?? "").byteLength;
    expect(byteLen).toBeLessThanOrEqual(MAX_PING_BODY_BYTES);
    expect(byteLen).toBe(Math.floor(MAX_PING_BODY_BYTES / 4) * 4);
    expect(truncatedEmoji?.endsWith("🔥")).toBe(true);
  });
});

describe("Public ping ingestion endpoints (/ping/*)", () => {
  it("supports GET and POST across all ping routes, records diagnostics, duration, and truncated body", async () => {
    const sqlite = openMigratedDb();
    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    let currentTime = new Date("2026-11-27T10:00:00.000Z");

    const { id, pingKey } = seedCheck(sqlite, {
      id: "chk_cron_1",
      pingKey: "key_cron_123456",
      scheduleType: "cron",
      cronExpr: "0 12 * * *",
      timezone: "UTC",
      graceSeconds: 300,
      status: "new",
    });

    const { handler, dispose } = createPingTestApp({
      sqlite,
      now: () => currentTime,
      sentEmails,
    });

    try {
      // 1. GET /ping/:key/start opens a run
      const startRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/start`, {
          method: "GET",
          headers: {
            "cf-connecting-ip": "203.0.113.10",
            "user-agent": "curl/8.7.1",
          },
        }),
      );
      expect(startRes.status).toBe(200);
      expect(startRes.headers.get("cache-control")).toBe("no-store");
      const startJson = await startRes.json();
      expect(startJson).toEqual({
        ok: true,
        pingKey,
        kind: "start",
        receivedAt: "2026-11-27T10:00:00.000Z",
      });

      // 2. POST /ping/:key 15 seconds later with oversized (> 10 KB) body
      currentTime = new Date("2026-11-27T10:00:15.250Z");
      const oversizedBody = `${"log-line-1234567890\n".repeat(700)}END`;
      const successRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}`, {
          method: "POST",
          headers: {
            "content-type": "text/plain",
            "x-forwarded-for": "198.51.100.42, 10.0.0.1",
            "user-agent": "backup-runner/1.0",
          },
          body: oversizedBody,
        }),
      );
      expect(successRes.status).toBe(200);
      expect(successRes.headers.get("cache-control")).toBe("no-store");

      const checkRow = sqlite
        .prepare(
          "SELECT status, last_ping_at, last_start_at, next_deadline_at FROM checks WHERE id = ?",
        )
        .get(id);
      expect(checkRow).toEqual({
        status: "up",
        last_ping_at: "2026-11-27T10:00:15.250Z",
        last_start_at: null,
        // Next cron occurrence for `0 12 * * *` in UTC after 10:00:15 is 12:00:00Z
        next_deadline_at: "2026-11-27T12:00:00.000Z",
      });

      const pings = sqlite
        .prepare(
          "SELECT kind, exit_code, duration_ms, body, remote_addr, user_agent FROM pings WHERE check_id = ? ORDER BY received_at ASC",
        )
        .all(id);
      expect(pings).toHaveLength(2);
      expect(pings[0]).toMatchObject({
        kind: "start",
        exit_code: null,
        duration_ms: null,
        body: null,
        remote_addr: "203.0.113.10",
        user_agent: "curl/8.7.1",
      });
      expect(pings[1]).toMatchObject({
        kind: "success",
        exit_code: null,
        duration_ms: 15_250,
        remote_addr: "198.51.100.42",
        user_agent: "backup-runner/1.0",
      });
      const storedBody = pings[1]?.body;
      expect(typeof storedBody).toBe("string");
      expect(textEncoder.encode(typeof storedBody === "string" ? storedBody : "").byteLength).toBe(
        MAX_PING_BODY_BYTES,
      );

      // 3. GET /ping/:key and POST /ping/:key/start also work
      currentTime = new Date("2026-11-27T10:05:00.000Z");
      const getRes = await handler(new Request(`https://pigeon.example.com/ping/${pingKey}`));
      expect(getRes.status).toBe(200);

      currentTime = new Date("2026-11-27T10:06:00.000Z");
      const startPostRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/start`, { method: "POST" }),
      );
      expect(startPostRes.status).toBe(200);

      expect(sentEmails).toHaveLength(0);
    } finally {
      await dispose();
      sqlite.close();
    }
  });

  it("handles /fail and non-zero exit codes -> down alert, and exit code 0 / success -> recovery alert", async () => {
    const sqlite = openMigratedDb();
    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    let currentTime = new Date("2026-11-27T10:00:00.000Z");

    const { id, pingKey } = seedCheck(sqlite, {
      id: "chk_fail_rec",
      pingKey: "key_fail_rec_1234",
      periodSeconds: 600,
      graceSeconds: 120,
      status: "up",
      lastPingAt: "2026-11-27T09:50:00.000Z",
      nextDeadlineAt: "2026-11-27T10:00:00.000Z",
    });

    const { handler, dispose } = createPingTestApp({
      sqlite,
      now: () => currentTime,
      sentEmails,
    });

    try {
      // 1. POST /ping/:key/fail transitions up -> down and fires `fail` notification
      const failRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/fail`, {
          method: "POST",
          body: "pg_dump: connection refused",
        }),
      );
      expect(failRes.status).toBe(200);

      const afterFail = sqlite
        .prepare("SELECT status, next_deadline_at, current_incident_id FROM checks WHERE id = ?")
        .get(id);
      expect(afterFail?.status).toBe("down");
      expect(afterFail?.next_deadline_at).toBeNull();
      expect(afterFail?.current_incident_id).toBeTruthy();

      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0]?.subject).toContain("[Pigeon] FAIL:");
      expect(sentEmails[0]?.text).toContain("pg_dump: connection refused");

      // 2. Second fail while already down records ping without spamming another alert
      currentTime = new Date("2026-11-27T10:01:00.000Z");
      const failGetRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/fail`, { method: "GET" }),
      );
      expect(failGetRes.status).toBe(200);
      expect(sentEmails).toHaveLength(1);

      // 3. Exit code 0 transitions down -> up and fires `recovery` notification
      currentTime = new Date("2026-11-27T10:05:00.000Z");
      const exitZeroRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/0`, { method: "GET" }),
      );
      expect(exitZeroRes.status).toBe(200);
      const exitZeroBody = await exitZeroRes.json();
      expect(exitZeroBody).toEqual({
        ok: true,
        pingKey,
        kind: "exit_code",
        exitCode: 0,
        receivedAt: "2026-11-27T10:05:00.000Z",
      });

      const afterRecovery = sqlite
        .prepare("SELECT status, next_deadline_at, current_incident_id FROM checks WHERE id = ?")
        .get(id);
      expect(afterRecovery).toEqual({
        status: "up",
        next_deadline_at: "2026-11-27T10:15:00.000Z",
        current_incident_id: null,
      });

      expect(sentEmails).toHaveLength(2);
      expect(sentEmails[1]?.subject).toContain("[Pigeon] RECOVERED:");

      // 4. Non-zero exit code (POST /ping/:key/2) transitions up -> down and fires `fail` notification
      currentTime = new Date("2026-11-27T10:10:00.000Z");
      const exitNonZeroRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/2`, {
          method: "POST",
          body: "rsync exited with code 2",
        }),
      );
      expect(exitNonZeroRes.status).toBe(200);
      const exitNonZeroBody = await exitNonZeroRes.json();
      expect(exitNonZeroBody).toEqual({
        ok: true,
        pingKey,
        kind: "exit_code",
        exitCode: 2,
        receivedAt: "2026-11-27T10:10:00.000Z",
      });

      expect(sentEmails).toHaveLength(3);
      expect(sentEmails[2]?.subject).toContain("[Pigeon] FAIL:");
      expect(sentEmails[2]?.text).toContain("Exit code: 2");
    } finally {
      await dispose();
      sqlite.close();
    }
  });

  it("returns 404 for unknown ping keys and records paused pings without resuming", async () => {
    const sqlite = openMigratedDb();
    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    const currentTime = new Date("2026-11-27T11:00:00.000Z");

    const { id, pingKey } = seedCheck(sqlite, {
      id: "chk_paused",
      pingKey: "key_paused_123456",
      status: "paused",
      nextDeadlineAt: null,
    });

    const { handler, dispose } = createPingTestApp({
      sqlite,
      now: () => currentTime,
      sentEmails,
    });

    try {
      // Unknown key -> 404
      const missingRes = await handler(
        new Request("https://pigeon.example.com/ping/nonexistent_key_999"),
      );
      expect(missingRes.status).toBe(404);
      expect(missingRes.headers.get("cache-control")).toBe("no-store");
      const missingBody = await missingRes.json();
      expect(missingBody).toMatchObject({ _tag: "PingKeyNotFound" });

      // Paused check -> 200, ping recorded for diagnostics, status stays paused, no alerts
      const pausedRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}`, {
          method: "POST",
          body: "diagnostic ping while paused",
        }),
      );
      expect(pausedRes.status).toBe(200);

      const pausedFailRes = await handler(
        new Request(`https://pigeon.example.com/ping/${pingKey}/fail`, {
          method: "POST",
          body: "diagnostic fail while paused",
        }),
      );
      expect(pausedFailRes.status).toBe(200);

      const checkRow = sqlite
        .prepare("SELECT status, next_deadline_at, last_ping_at FROM checks WHERE id = ?")
        .get(id);
      expect(checkRow).toEqual({
        status: "paused",
        next_deadline_at: null,
        last_ping_at: null,
      });

      const pingCount = sqlite
        .prepare("SELECT count(*) AS n FROM pings WHERE check_id = ?")
        .get(id);
      expect(pingCount?.n).toBe(2);
      expect(sentEmails).toHaveLength(0);
    } finally {
      await dispose();
      sqlite.close();
    }
  });

  it("batches ping INSERT and check UPDATE atomically and offloads notifications when waitUntil is provided", async () => {
    const sqlite = openMigratedDb();
    const batchSizes: Array<number> = [];
    const db = makeSqliteDbClient<never>(sqlite, {
      onBatch: (count) => batchSizes.push(count),
    });

    const { pingKey } = seedCheck(sqlite, {
      id: "chk_batch_1",
      pingKey: "key_batch_123456",
      status: "up",
    });

    let releaseEmail: (() => void) | undefined;
    let emailDelivered = false;
    const notifier = makeNotifier({
      db,
      email: {
        send: () =>
          Effect.promise(
            () =>
              new Promise<void>((resolve) => {
                releaseEmail = () => {
                  emailDelivered = true;
                  resolve();
                };
              }),
          ),
      },
      fromEmail: "alerts@pigeon.test",
      defaultAlertEmail: "ops@pigeon.test",
    });

    const backgroundTasks: Array<Promise<unknown>> = [];
    const response = await Effect.runPromise(
      ingestPing({
        db,
        notifier,
        pingKey,
        event: { kind: "fail" },
        now: "2026-11-27T12:00:00.000Z",
        waitUntil: (effect) =>
          Effect.sync(() => {
            backgroundTasks.push(Effect.runPromise(effect));
          }),
      }),
    );

    // Ping response resolved immediately before the slow notification completed,
    // and both INSERT INTO pings + UPDATE checks ran in a single batch of 2.
    expect(response.ok).toBe(true);
    expect(batchSizes).toEqual([2]);
    expect(backgroundTasks).toHaveLength(1);
    expect(emailDelivered).toBe(false);

    releaseEmail?.();
    await Promise.all(backgroundTasks);
    expect(emailDelivered).toBe(true);

    sqlite.close();
  });
});
