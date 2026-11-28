import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

import type * as Cloudflare from "@alchemy.run/cloudflare";
import { ChannelId, CheckId, makePigeonClient } from "@pigeon/contract";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import { makePigeonHttpLayer } from "../api.ts";
import { createSessionToken } from "../auth/index.ts";
import { DEFAULT_EMAIL_CHANNEL_ID, createChannel, makeNotifier, updateChannel } from "./index.ts";
import type {
  DbClient,
  DbPreparedStatement,
  EmailTransport,
  NotificationCheckContext,
} from "./index.ts";

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../../../../migrations");

const decodeCheckId = Schema.decodeUnknownSync(CheckId);
const decodeChannelId = Schema.decodeUnknownSync(ChannelId);

function openMigratedDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .toSorted();

  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    db.exec(sql);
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

const requestUrlToString = (input: Parameters<typeof globalThis.fetch>[0]): string => {
  if (typeof input === "string") {
    return input;
  }
  if ("url" in input) {
    return input.url;
  }
  return input.toString();
};

const slowFetch: typeof globalThis.fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(init.signal?.reason ?? new Error("Aborted"));
    });
  });

const makeStubRuntimeContext = (): Context.Context<RuntimeContext> =>
  Context.make(RuntimeContext, {
    Type: "test",
    id: "test",
    env: {},
    get: () => Effect.succeed(undefined),
    set: (id) => Effect.succeed(id),
  });

/**
 * Thin `DbClient` adapter over Node's built-in `DatabaseSync` so tests exercise
 * the real SQLite migrations, CHECK constraints, foreign keys, and partial
 * unique indexes.
 */
function makeSqliteDbClient(sqlite: DatabaseSync): DbClient<never> {
  const runners = new WeakMap<
    DbPreparedStatement<never>,
    () => {
      readonly results: ReadonlyArray<never>;
      readonly success: boolean;
      readonly meta: { readonly changes: number };
    }
  >();

  const makeStatement = (
    query: string,
    params: ReadonlyArray<unknown> = [],
  ): DbPreparedStatement<never> => {
    const statement: DbPreparedStatement<never> = {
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
          const results: Array<T> = [];
          return {
            results,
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
    batch: (statements: Array<DbPreparedStatement<never>>) =>
      Effect.sync(() => {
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

function seedCheck(
  sqlite: DatabaseSync,
  id = "chk_1",
  name = "Nightly Backup",
): NotificationCheckContext {
  sqlite
    .prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status, last_ping_at, next_deadline_at)
       VALUES (?, ?, ?, 'period', 3600, 300, 'down', ?, NULL)`,
    )
    .run(id, `key_${id}_1234`, name, "2026-11-27T20:00:00.000Z");

  return {
    id: decodeCheckId(id),
    name,
    status: "down",
    lastPingAt: "2026-11-27T20:00:00.000Z",
    nextDeadlineAt: null,
  };
}

describe("Notifier service", () => {
  it("delivers down, fail, recovery, and test events to email and webhook channels and logs attempts", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient(sqlite);
    const check = seedCheck(sqlite);

    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    const email: EmailTransport<never> = {
      send: (message) =>
        Effect.sync(() => {
          sentEmails.push(message);
          return { messageId: `msg_${sentEmails.length}` };
        }),
    };

    const webhookCalls: Array<{ url: string; headers: Headers; body: string }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      webhookCalls.push({
        url: requestUrlToString(input),
        headers: new Headers(init?.headers),
        body: String(init?.body ?? ""),
      });
      return new Response("ok", { status: 200 });
    };

    const emailCh = await Effect.runPromise(
      createChannel(db, {
        name: "Ops Email",
        config: { type: "email", address: "ops@example.com" },
      }),
    );
    const discordCh = await Effect.runPromise(
      createChannel(db, {
        name: "Discord Ops",
        config: {
          type: "webhook",
          preset: "discord",
          url: "https://discord.com/api/webhooks/1/secret",
          headers: { "X-Custom": "pigeon" },
        },
      }),
    );
    const slackCh = await Effect.runPromise(
      createChannel(db, {
        name: "Slack Ops",
        config: {
          type: "webhook",
          preset: "slack",
          url: "https://hooks.slack.com/services/T00/B00/XXXX",
        },
      }),
    );
    const ntfyCh = await Effect.runPromise(
      createChannel(db, {
        name: "ntfy Ops",
        config: {
          type: "webhook",
          preset: "ntfy",
          url: "https://ntfy.sh/pigeon-ops-topic",
        },
      }),
    );
    const genericCh = await Effect.runPromise(
      createChannel(db, {
        name: "Generic Hook",
        config: {
          type: "webhook",
          preset: "generic",
          url: "https://hooks.example.com/pigeon",
        },
      }),
    );

    for (const ch of [emailCh, discordCh, slackCh, ntfyCh, genericCh]) {
      sqlite
        .prepare("INSERT INTO check_channels (check_id, channel_id) VALUES (?, ?)")
        .run(check.id, ch.id);
    }

    const notifier = makeNotifier({
      db,
      email,
      fromEmail: "alerts@example.com",
      publicUrl: "https://pigeon.example.com",
      fetch: mockFetch,
      now: () => "2026-11-27T21:00:00.000Z",
    });

    // 1. `down` event
    const downResults = await Effect.runPromise(
      notifier.notifyCheck({
        check,
        event: "down",
        incidentId: "inc_1",
      }),
    );
    expect(downResults).toHaveLength(5);
    expect(downResults.every((r) => !r.skipped && r.notification?.status === "sent")).toBe(true);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toBe("ops@example.com");
    expect(sentEmails[0]?.from).toBe("alerts@example.com");
    expect(sentEmails[0]?.subject).toBe("[Pigeon] DOWN: Nightly Backup");
    expect(webhookCalls).toHaveLength(4);
    const discordCall = webhookCalls.find((call) => call.url.includes("discord.com"));
    const ntfyCall = webhookCalls.find((call) => call.url.includes("ntfy.sh"));
    expect(discordCall?.headers.get("x-custom")).toBe("pigeon");
    expect(ntfyCall?.headers.get("priority")).toBe("urgent");

    // 2. Duplicate `down` for the same incident is deduplicated
    const duplicateDown = await Effect.runPromise(
      notifier.notifyCheck({
        check,
        event: "down",
        incidentId: "inc_1",
      }),
    );
    expect(duplicateDown).toHaveLength(5);
    expect(duplicateDown.every((r) => r.skipped && r.skipReason === "duplicate_incident")).toBe(
      true,
    );
    expect(sentEmails).toHaveLength(1);
    expect(webhookCalls).toHaveLength(4);

    // 3. `fail` event
    const failResults = await Effect.runPromise(
      notifier.notifyCheck({
        check,
        event: "fail",
        exitCode: 1,
        pingSnippet: "backup script failed",
      }),
    );
    expect(failResults.every((r) => !r.skipped && r.notification?.status === "sent")).toBe(true);
    expect(sentEmails).toHaveLength(2);
    expect(webhookCalls).toHaveLength(8);

    // 4. `recovery` event for `inc_1`
    const recoveryResults = await Effect.runPromise(
      notifier.notifyCheck({
        check: { ...check, status: "up", nextDeadlineAt: "2026-11-27T22:00:00.000Z" },
        event: "recovery",
        incidentId: "inc_1",
      }),
    );
    expect(recoveryResults.every((r) => !r.skipped && r.notification?.status === "sent")).toBe(
      true,
    );
    expect(sentEmails).toHaveLength(3);
    expect(webhookCalls).toHaveLength(12);

    // 5. Duplicate `recovery` for `inc_1` is deduplicated
    const dupRecovery = await Effect.runPromise(
      notifier.notifyCheck({
        check: { ...check, status: "up", nextDeadlineAt: "2026-11-27T22:00:00.000Z" },
        event: "recovery",
        incidentId: "inc_1",
      }),
    );
    expect(dupRecovery.every((r) => r.skipped && r.skipReason === "duplicate_incident")).toBe(true);

    // 6. `test` event
    const testNotif = await Effect.runPromise(
      notifier.sendTest({ channel: emailCh, message: "Hello from test" }),
    );
    expect(testNotif.event).toBe("test");
    expect(testNotif.status).toBe("sent");
    expect(testNotif.checkId).toBeNull();
    expect(sentEmails).toHaveLength(4);

    // Verify audit rows persisted in SQLite (5 down + 5 fail + 5 recovery + 1 test = 16 rows)
    const countRow = sqlite.prepare("SELECT count(*) AS n FROM notifications").get();
    expect(countRow?.n).toBe(16);

    sqlite.close();
  });

  it("does not send recovery for a check that was never down", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient(sqlite);
    const check = seedCheck(sqlite);

    let sendCount = 0;
    const email: EmailTransport<never> = {
      send: () =>
        Effect.sync(() => {
          sendCount += 1;
          return { messageId: "m1" };
        }),
    };

    const notifier = makeNotifier({
      db,
      email,
      fromEmail: "alerts@example.com",
      defaultAlertEmail: "ops@example.com",
    });

    // Recovery without incidentId
    const withoutIncident = await Effect.runPromise(
      notifier.notifyCheck({
        check: { ...check, status: "up" },
        event: "recovery",
      }),
    );
    expect(withoutIncident.every((r) => r.skipped && r.skipReason === "not_down")).toBe(true);

    // Recovery with an incidentId that never alerted `down`
    const withoutPriorDown = await Effect.runPromise(
      notifier.notifyCheck({
        check: { ...check, status: "up" },
        event: "recovery",
        incidentId: "inc_never_down",
      }),
    );
    expect(withoutPriorDown.every((r) => r.skipped && r.skipReason === "not_down")).toBe(true);

    expect(sendCount).toBe(0);
    const rows = sqlite.prepare("SELECT count(*) AS n FROM notifications").get();
    expect(rows?.n).toBe(0);

    sqlite.close();
  });

  it("records webhook non-2xx failures and timeouts with redacted error snippets", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient(sqlite);
    const check = seedCheck(sqlite);

    const secretUrl = "https://hooks.example.com/secret-token-999";
    const secretHeader = "Bearer super-secret-key";

    const webhookCh = await Effect.runPromise(
      createChannel(db, {
        name: "Failing Hook",
        config: {
          type: "webhook",
          preset: "generic",
          url: secretUrl,
          headers: { Authorization: secretHeader },
        },
      }),
    );
    sqlite
      .prepare("INSERT INTO check_channels (check_id, channel_id) VALUES (?, ?)")
      .run(check.id, webhookCh.id);

    const failingFetch: typeof globalThis.fetch = async () =>
      new Response(`Rejected request to ${secretUrl} with ${secretHeader}`, {
        status: 502,
        statusText: "Bad Gateway",
      });

    const notifier = makeNotifier({
      db,
      email: { send: () => Effect.void },
      fromEmail: "alerts@example.com",
      fetch: failingFetch,
    });

    const results = await Effect.runPromise(
      notifier.notifyCheck({ check, event: "down", incidentId: "inc_err" }),
    );
    expect(results).toHaveLength(1);
    expect(results[0]?.notification?.status).toBe("failed");
    expect(results[0]?.notification?.error).toContain("HTTP 502 Bad Gateway");
    expect(results[0]?.notification?.error).not.toContain("secret-token-999");
    expect(results[0]?.notification?.error).not.toContain("super-secret-key");

    const timeoutNotifier = makeNotifier({
      db,
      email: { send: () => Effect.void },
      fromEmail: "alerts@example.com",
      webhookTimeoutMs: 25,
      fetch: slowFetch,
    });

    const timeoutError = await Effect.runPromise(
      timeoutNotifier.sendTest({ channel: webhookCh }).pipe(Effect.flip),
    );
    expect(timeoutError._tag).toBe("ChannelDeliveryError");
    expect(timeoutError.message).toContain("timed out");

    sqlite.close();
  });

  it("falls back to the default single-owner email channel when no channels are linked and respects disabling it", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient(sqlite);
    const check = seedCheck(sqlite);

    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    const notifier = makeNotifier({
      db,
      email: {
        send: (msg) =>
          Effect.sync(() => {
            sentEmails.push(msg);
          }),
      },
      fromEmail: "alerts@example.com",
      defaultAlertEmail: "owner@example.com",
    });

    const first = await Effect.runPromise(
      notifier.notifyCheck({ check, event: "down", incidentId: "inc_default_1" }),
    );
    expect(first).toHaveLength(1);
    expect(first[0]?.channelId).toBe(DEFAULT_EMAIL_CHANNEL_ID);
    expect(first[0]?.notification?.status).toBe("sent");
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toBe("owner@example.com");

    // Disable default email channel and trigger a new incident
    await Effect.runPromise(updateChannel(db, DEFAULT_EMAIL_CHANNEL_ID, { enabled: false }));
    const second = await Effect.runPromise(
      notifier.notifyCheck({ check, event: "down", incidentId: "inc_default_2" }),
    );
    expect(second).toHaveLength(0);
    expect(sentEmails).toHaveLength(1);

    sqlite.close();
  });

  it("delivers across channels concurrently so a slow webhook does not block other channels", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient(sqlite);
    const check = seedCheck(sqlite, "chk_concurrent", "Concurrent Check");

    const slowCh = await Effect.runPromise(
      createChannel(db, {
        name: "Slow Hook",
        config: {
          type: "webhook",
          preset: "generic",
          url: "https://hooks.example.com/slow",
        },
      }),
    );
    const fastCh = await Effect.runPromise(
      createChannel(db, {
        name: "Fast Hook",
        config: {
          type: "webhook",
          preset: "generic",
          url: "https://hooks.example.com/fast",
        },
      }),
    );

    for (const ch of [slowCh, fastCh]) {
      sqlite
        .prepare("INSERT INTO check_channels (check_id, channel_id) VALUES (?, ?)")
        .run(check.id, ch.id);
    }

    const events: Array<string> = [];
    const concurrentFetch: typeof globalThis.fetch = async (input, init) => {
      const url = requestUrlToString(input);
      if (url.endsWith("/slow")) {
        events.push("slow:start");
        return await slowFetch(input, init).finally(() => {
          events.push("slow:end");
        });
      }
      events.push("fast:start", "fast:end");
      return new Response("ok", { status: 200 });
    };

    const notifier = makeNotifier({
      db,
      email: { send: () => Effect.void },
      fromEmail: "alerts@example.com",
      webhookTimeoutMs: 40,
      fetch: concurrentFetch,
    });

    const results = await Effect.runPromise(
      notifier.notifyCheck({ check, event: "down", incidentId: "inc_concurrent" }),
    );

    expect(results).toHaveLength(2);
    expect(results.find((r) => r.channelId === slowCh.id)?.notification?.status).toBe("failed");
    expect(results.find((r) => r.channelId === fastCh.id)?.notification?.status).toBe("sent");
    // Fast webhook completed before the slow webhook timed out.
    expect(events.indexOf("fast:end")).toBeLessThan(events.indexOf("slow:end"));

    sqlite.close();
  });
});

describe("Channels HTTP API & test notification endpoint", () => {
  it("supports channel CRUD and POST /api/channels/:id/test end-to-end", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient(sqlite);

    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    let shouldFailEmail = false;

    const testSecret = "test-notifier-secret";
    const sessionToken = await createSessionToken(testSecret);

    const apiLayer = makePigeonHttpLayer({
      db,
      email: {
        send: (msg) =>
          shouldFailEmail
            ? Effect.fail(new Error("Destination address not verified"))
            : Effect.sync(() => {
                sentEmails.push(msg);
                return { messageId: "em_1" };
              }),
      },
      fromEmail: "alerts@example.com",
      alertEmail: "ops@example.com",
      publicUrl: "https://pigeon.example.com",
      isDev: false,
      auth: {
        mode: "password",
        secret: testSecret,
        secureCookie: false,
      },
    }).pipe(
      Layer.provide(RuntimeContext.phantom),
      Layer.provide(FileSystem.layerNoop({})),
      Layer.provide(Path.layer),
    );

    const { handler, dispose } = HttpRouter.toWebHandler(apiLayer);

    try {
      const testRuntimeContext = makeStubRuntimeContext();
      const mockFetch: typeof globalThis.fetch = (input, init) => {
        const baseRequest =
          typeof input === "object" && "method" in input ? input : new Request(input, init);
        const headers = new Headers(baseRequest.headers);
        headers.set("cookie", `pigeon_session=${sessionToken}`);
        const request = new Request(baseRequest, { headers });
        return handler(request, testRuntimeContext);
      };

      const outcome = await Effect.runPromise(
        Effect.gen(function* () {
          const client = yield* makePigeonClient({
            baseUrl: "https://pigeon.test",
            fetch: mockFetch,
          });

          const created = yield* client.channels.create({
            payload: {
              name: "Primary Email",
              config: { type: "email", address: "ops@example.com" },
            },
          });

          const listed = yield* client.channels.list();
          const fetched = yield* client.channels.get({ params: { id: created.id } });

          const updated = yield* client.channels.update({
            params: { id: created.id },
            payload: { name: "On-Call Email" },
          });

          const testSuccess = yield* client.channels.test({
            params: { id: created.id },
            payload: { message: "Smoke test alert" },
          });

          shouldFailEmail = true;
          const testFailure = yield* client.channels
            .test({
              params: { id: created.id },
              payload: { message: "Should fail" },
            })
            .pipe(Effect.flip);

          const missingTest = yield* client.channels
            .test({
              params: { id: decodeChannelId("chn_missing") },
              payload: {},
            })
            .pipe(Effect.flip);

          yield* client.channels.delete({ params: { id: created.id } });
          const afterDelete = yield* client.channels.list();

          return {
            created,
            listed,
            fetched,
            updated,
            testSuccess,
            testFailure,
            missingTest,
            afterDelete,
          };
        }),
      );

      expect(outcome.listed.channels).toHaveLength(1);
      expect(outcome.fetched.name).toBe("Primary Email");
      expect(outcome.updated.name).toBe("On-Call Email");
      expect(outcome.testSuccess.notification.event).toBe("test");
      expect(outcome.testSuccess.notification.status).toBe("sent");
      expect(outcome.testSuccess.notification.checkId).toBeNull();
      expect(outcome.testFailure._tag).toBe("ChannelDeliveryError");
      expect(outcome.testFailure.message).toContain("not verified");
      expect(outcome.missingTest._tag).toBe("ChannelNotFound");
      expect(outcome.afterDelete.channels).toHaveLength(0);
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0]?.text).toContain("Smoke test alert");
    } finally {
      await dispose();
      sqlite.close();
    }
  });
});
