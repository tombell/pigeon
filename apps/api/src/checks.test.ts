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

import { makeNotifierAlertDispatcherLayer } from "./alerts.ts";
import { makePigeonHttpLayer } from "./api.ts";
import { createSessionToken } from "./auth/index.ts";
import { createCheck, getRunHistories, listCheckPings, listChecks } from "./checks.ts";
import { makeNotifier } from "./notifications/index.ts";
import type { DbClient, DbPreparedStatement, EmailTransport } from "./notifications/index.ts";
import { ingestPing } from "./ping.ts";
import type { SqlRow, SweepDatabase, SweepPreparedStatement } from "./sweep.ts";
import { runDueCheckSweep } from "./sweep.ts";

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../../../migrations");
const decodeCheckId = Schema.decodeUnknownSync(CheckId);
const decodeChannelId = Schema.decodeUnknownSync(ChannelId);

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

function makeSqliteDbClient<R = never>(
  sqlite: DatabaseSync,
  options?: { readonly maxBindParams?: number },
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

interface SqliteSweepStmt extends SweepPreparedStatement<SqliteSweepStmt, never> {
  readonly query: string;
  readonly params: ReadonlyArray<SQLInputValue>;
}

function makeSqliteSweepDb(sqlite: DatabaseSync): SweepDatabase<SqliteSweepStmt, never> {
  const makeStmt = (query: string, params: ReadonlyArray<SQLInputValue> = []): SqliteSweepStmt => ({
    query,
    params,
    bind: (...values) => makeStmt(query, values.map(toSqlInputValue)),
    all: () =>
      Effect.sync(() => {
        const rawRows = sqlite.prepare(query).all(...params);
        const serialized = JSON.stringify(rawRows);
        const results: Array<SqlRow> = JSON.parse(serialized);
        return { results };
      }),
    run: () =>
      Effect.sync(() => {
        const info = sqlite.prepare(query).run(...params);
        return { meta: { changes: Number(info.changes) } };
      }),
  });

  return {
    prepare: (query) => makeStmt(query),
    batch: (statements) =>
      Effect.sync(() =>
        statements.map((stmt) => {
          const info = sqlite.prepare(stmt.query).run(...stmt.params);
          return { meta: { changes: Number(info.changes) } };
        }),
      ),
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

describe("Checks, Pings, Dashboard HTTP API & Sweep Notifier wiring", () => {
  it("supports Checks CRUD, pause/resume, ping history pagination, and dashboard summary", async () => {
    const sqlite = openMigratedDb();
    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];
    let currentTime = new Date("2026-11-27T12:00:00.000Z");

    const email: EmailTransport<RuntimeContext> = {
      send: (message) =>
        Effect.sync(() => {
          sentEmails.push(message);
        }),
    };

    const secret = "checks-api-test-secret";
    const layer = makePigeonHttpLayer({
      db: makeSqliteDbClient<RuntimeContext>(sqlite),
      email,
      fromEmail: "alerts@pigeon.test",
      alertEmail: "ops@pigeon.test",
      publicUrl: "https://pigeon.example.com",
      isDev: true,
      auth: {
        mode: "password",
        secret,
        secureCookie: false,
      },
      now: () => currentTime,
    }).pipe(
      Layer.provide(RuntimeContext.phantom),
      Layer.provide(FileSystem.layerNoop({})),
      Layer.provide(Path.layer),
    );

    const web = HttpRouter.toWebHandler(layer, { disableLogger: true });
    const runtimeContext = makeStubRuntimeContext();
    const sessionToken = await createSessionToken(secret);

    const client = await Effect.runPromise(
      makePigeonClient({
        baseUrl: "http://pigeon.test",
        fetch: (input, init) => {
          const request = new Request(input, init);
          const headers = new Headers(request.headers);
          headers.set("cookie", `pigeon_session=${sessionToken}`);
          return web.handler(new Request(request, { headers }), runtimeContext);
        },
      }),
    );

    try {
      // 1. Create a channel to link to checks
      const channel = await Effect.runPromise(
        client.channels.create({
          payload: {
            name: "Ops Email",
            config: { type: "email", address: "ops@example.com" },
          },
        }),
      );

      // 2. Create period check & cron check
      const backupCheck = await Effect.runPromise(
        client.checks.create({
          payload: {
            name: "Nightly DB Backup",
            description: "Postgres dump to R2",
            tags: ["prod", "backup", "prod"],
            schedule: { scheduleType: "period", periodSeconds: 3600, graceSeconds: 300 },
            channelIds: [channel.id],
          },
        }),
      );
      expect(backupCheck.status).toBe("new");
      expect(backupCheck.nextDeadlineAt).toBeNull();
      expect(backupCheck.tags).toEqual(["prod", "backup"]);
      expect(backupCheck.channelIds).toEqual([channel.id]);

      currentTime = new Date("2026-11-27T12:01:00.000Z");
      const cronCheck = await Effect.runPromise(
        client.checks.create({
          payload: {
            name: "Hourly Sync",
            tags: ["sync"],
            schedule: {
              scheduleType: "cron",
              cronExpr: "0 * * * *",
              timezone: "UTC",
              graceSeconds: 120,
            },
          },
        }),
      );

      // Creating with unknown channelId fails with ChannelNotFound (404)
      const missingChannelErr = await Effect.runPromise(
        client.checks
          .create({
            payload: {
              name: "Bad Channel Check",
              schedule: { scheduleType: "period", periodSeconds: 60, graceSeconds: 30 },
              channelIds: [decodeChannelId("chn_missing")],
            },
          })
          .pipe(Effect.flip),
      );
      expect(missingChannelErr._tag).toBe("ChannelNotFound");

      // 3. List checks with filters (tag, search, status)
      const allChecks = await Effect.runPromise(client.checks.list({ query: {} }));
      expect(allChecks.checks).toHaveLength(2);

      const tagged = await Effect.runPromise(client.checks.list({ query: { tag: "backup" } }));
      expect(tagged.checks.map((c) => c.id)).toEqual([backupCheck.id]);

      const searched = await Effect.runPromise(
        client.checks.list({ query: { search: "postgres" } }),
      );
      expect(searched.checks.map((c) => c.id)).toEqual([backupCheck.id]);

      // 4. Send pings to backupCheck (start -> success -> fail) and cronCheck (success)
      currentTime = new Date("2026-11-27T12:05:00.000Z");
      await web.handler(
        new Request(`http://pigeon.test/ping/${backupCheck.pingKey}/start`, { method: "POST" }),
        runtimeContext,
      );

      currentTime = new Date("2026-11-27T12:05:10.000Z");
      await web.handler(
        new Request(`http://pigeon.test/ping/${backupCheck.pingKey}`, {
          method: "POST",
          body: "backup ok",
        }),
        runtimeContext,
      );

      currentTime = new Date("2026-11-27T12:06:00.000Z");
      await web.handler(
        new Request(`http://pigeon.test/ping/${cronCheck.pingKey}`, { method: "GET" }),
        runtimeContext,
      );

      // 5. Update schedule on an `up` check recalculates nextDeadlineAt
      currentTime = new Date("2026-11-27T12:07:00.000Z");
      const updatedBackup = await Effect.runPromise(
        client.checks.update({
          params: { id: backupCheck.id },
          payload: {
            name: "Nightly DB Backup v2",
            schedule: { scheduleType: "period", periodSeconds: 7200, graceSeconds: 600 },
          },
        }),
      );
      expect(updatedBackup.name).toBe("Nightly DB Backup v2");
      // Last ping was at 12:05:10Z + 7200s = 14:05:10Z
      expect(updatedBackup.nextDeadlineAt).toBe("2026-11-27T14:05:10.000Z");

      // 6. Pause & Resume
      currentTime = new Date("2026-11-27T12:08:00.000Z");
      const paused = await Effect.runPromise(
        client.checks.pause({ params: { id: backupCheck.id } }),
      );
      expect(paused.status).toBe("paused");
      expect(paused.nextDeadlineAt).toBeNull();

      currentTime = new Date("2026-11-27T12:09:00.000Z");
      const resumed = await Effect.runPromise(
        client.checks.resume({ params: { id: backupCheck.id } }),
      );
      expect(resumed.status).toBe("up");
      // Resuming a previously pinged check starts a fresh window from resume time (12:09 + 2h)
      expect(resumed.nextDeadlineAt).toBe("2026-11-27T14:09:00.000Z");

      // 7. Fail backupCheck so dashboard shows 1 down + 1 up + 1 recent notification
      currentTime = new Date("2026-11-27T12:10:00.000Z");
      await web.handler(
        new Request(`http://pigeon.test/ping/${backupCheck.pingKey}/fail`, {
          method: "POST",
          body: "disk full",
        }),
        runtimeContext,
      );

      // 8. Paginate ping history for backupCheck (3 pings: fail, success, start)
      const page1 = await Effect.runPromise(
        client.pings.list({
          params: { id: backupCheck.id },
          query: { limit: 2 },
        }),
      );
      expect(page1.pings).toHaveLength(2);
      expect(page1.pings.map((p) => p.kind)).toEqual(["fail", "success"]);
      expect(page1.nextCursor).not.toBeNull();

      const page2 = await Effect.runPromise(
        client.pings.list({
          params: { id: backupCheck.id },
          query: { limit: 2, cursor: page1.nextCursor ?? undefined },
        }),
      );
      expect(page2.pings).toHaveLength(1);
      expect(page2.pings[0]?.kind).toBe("start");
      expect(page2.nextCursor).toBeNull();

      const onlyFails = await Effect.runPromise(
        client.pings.list({
          params: { id: backupCheck.id },
          query: { kind: "fail" },
        }),
      );
      expect(onlyFails.pings).toHaveLength(1);
      expect(onlyFails.pings[0]?.body).toBe("disk full");

      // 9. Dashboard summary reflects real counts, down checks, upcoming deadlines, notifications
      // Schedule preview uses the sweep's evaluator, including cron timezones.
      const preview = await Effect.runPromise(
        client.checks.previewSchedule({
          payload: {
            schedule: {
              scheduleType: "cron",
              cronExpr: "0 3 * * *",
              timezone: "Europe/London",
              graceSeconds: 600,
            },
            from: "2026-11-27T12:00:00.000Z",
            count: 2,
          },
        }),
      );
      expect(preview.occurrences).toEqual([
        { expectedAt: "2026-11-28T03:00:00.000Z", graceEndsAt: "2026-11-28T03:10:00.000Z" },
        { expectedAt: "2026-11-29T03:00:00.000Z", graceEndsAt: "2026-11-29T03:10:00.000Z" },
      ]);

      const badPreview = await web.handler(
        new Request("http://pigeon.test/api/schedule/preview", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: `pigeon_session=${sessionToken}`,
          },
          body: JSON.stringify({
            schedule: { scheduleType: "cron", cronExpr: "nope", timezone: "UTC", graceSeconds: 60 },
          }),
        }),
        runtimeContext,
      );
      expect(badPreview.status).toBe(400);
      expect(await badPreview.json()).toMatchObject({ _tag: "InvalidSchedule", field: "cronExpr" });

      const summary = await Effect.runPromise(client.dashboard.summary());
      expect(summary.counts).toEqual({
        total: 2,
        new: 0,
        up: 1,
        grace: 0,
        down: 1,
        paused: 0,
      });
      expect(summary.recentlyDown.map((c) => c.id)).toEqual([backupCheck.id]);
      expect(summary.upcomingDeadlines.map((c) => c.id)).toEqual([cronCheck.id]);
      expect(summary.recentNotifications).toHaveLength(1);
      expect(summary.recentNotifications[0]?.event).toBe("fail");
      expect(summary.recentNotifications[0]?.status).toBe("sent");

      // 10. Delete check
      await Effect.runPromise(client.checks.delete({ params: { id: backupCheck.id } }));
      const notFoundErr = await Effect.runPromise(
        client.checks.get({ params: { id: backupCheck.id } }).pipe(Effect.flip),
      );
      expect(notFoundErr._tag).toBe("CheckNotFound");

      const unknownGet = await Effect.runPromise(
        client.checks.get({ params: { id: decodeCheckId("chk_unknown") } }).pipe(Effect.flip),
      );
      expect(unknownGet._tag).toBe("CheckNotFound");
    } finally {
      await web.dispose();
      sqlite.close();
    }
  });

  it("dispatches real Notifier down alerts from runDueCheckSweep via makeNotifierAlertDispatcherLayer", async () => {
    const sqlite = openMigratedDb();
    const sentEmails: Array<Cloudflare.Email.SendEmailMessage> = [];

    sqlite
      .prepare(
        `INSERT INTO checks (
           id, ping_key, name, schedule_type, period_seconds, grace_seconds,
           status, last_ping_at, next_deadline_at
         ) VALUES ('chk_sweep_1', 'key_sweep_123456', 'Sweep Check', 'period', 60, 0,
           'up', '2026-11-27T10:00:00.000Z', '2026-11-27T10:01:00.000Z')`,
      )
      .run();

    const dbClient = makeSqliteDbClient<never>(sqlite);
    const notifier = makeNotifier({
      db: dbClient,
      email: {
        send: (msg) =>
          Effect.sync(() => {
            sentEmails.push(msg);
          }),
      },
      fromEmail: "alerts@pigeon.test",
      defaultAlertEmail: "ops@pigeon.test",
      now: () => "2026-11-27T10:02:00.000Z",
    });

    const summary = await Effect.runPromise(
      runDueCheckSweep(makeSqliteSweepDb(sqlite), {
        now: "2026-11-27T10:02:00.000Z",
        generateIncidentId: () => "inc_sweep_test_1",
      }).pipe(Effect.provide(makeNotifierAlertDispatcherLayer(notifier))),
    );

    expect(summary.transitionedToDown).toBe(1);
    expect(summary.alertsDispatched).toBe(1);
    expect(summary.alertErrors).toBe(0);

    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.subject).toContain("[Pigeon] DOWN:");
    expect(sentEmails[0]?.subject).toContain("Sweep Check");

    const notifRow = sqlite
      .prepare("SELECT check_id, incident_id, event, status FROM notifications")
      .get();
    expect(notifRow).toEqual({
      check_id: "chk_sweep_1",
      incident_id: "inc_sweep_test_1",
      event: "down",
      status: "sent",
    });

    sqlite.close();
  });

  it("derives run history from recorded pings and sweep outages", async () => {
    const sqlite = openMigratedDb();
    sqlite
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds)
         VALUES ('chk_runs_1', 'key_runs_123456', 'Runs Check', 'period', 3600, 300)`,
      )
      .run();

    const db = makeSqliteDbClient<never>(sqlite);
    const notifier = makeNotifier({
      db,
      email: { send: () => Effect.void },
      fromEmail: "alerts@pigeon.test",
      defaultAlertEmail: "ops@pigeon.test",
    });
    const ping = (now: string, event: Parameters<typeof ingestPing>[0]["event"]) =>
      Effect.runPromise(ingestPing({ db, notifier, pingKey: "key_runs_123456", event, now }));
    const sweep = (now: string) =>
      Effect.runPromise(
        runDueCheckSweep(makeSqliteSweepDb(sqlite), { now }).pipe(
          Effect.provide(makeNotifierAlertDispatcherLayer(notifier)),
        ),
      );

    await ping("2026-11-27T10:00:00.000Z", { kind: "success" });
    await sweep("2026-11-27T11:01:00.000Z"); // up -> grace
    await ping("2026-11-27T11:03:00.000Z", { kind: "success" }); // late
    await sweep("2026-11-27T12:04:00.000Z"); // up -> grace
    await sweep("2026-11-27T12:09:00.000Z"); // grace -> down (missed)
    await ping("2026-11-27T12:30:00.000Z", { kind: "start" });
    await ping("2026-11-27T12:31:00.000Z", { kind: "success" }); // recovery
    await ping("2026-11-27T13:30:00.000Z", { kind: "exit_code", exitCode: 3 });

    const all = await Effect.runPromise(getRunHistories(db));
    expect(all.histories).toHaveLength(1);
    expect(all.histories[0]?.runs.map((run) => run.outcome)).toEqual([
      "ok",
      "late",
      "missed",
      "ok",
      "fail",
    ]);
    expect(all.histories[0]?.runs.at(-2)?.durationMs).toBe(60_000);

    const pings = await Effect.runPromise(listCheckPings(db, decodeCheckId("chk_runs_1")));
    expect(pings.pings.map((entry) => [entry.kind, entry.priorStatus])).toEqual([
      ["exit_code", "up"],
      ["success", "down"],
      ["start", "down"],
      ["success", "grace"],
      ["success", "new"],
    ]);

    const recent = await Effect.runPromise(getRunHistories(db, 2));
    expect(recent.histories[0]?.runs.map((run) => run.outcome)).toEqual(["ok", "fail"]);

    sqlite.close();
  });

  it("handles >100 checks and >100 channels without exceeding D1's 100-parameter bind limit", async () => {
    const sqlite = openMigratedDb();
    const db = makeSqliteDbClient<never>(sqlite, { maxBindParams: 100 });

    const channelIds: Array<ChannelId> = [];
    const insertChannel = sqlite.prepare(
      `INSERT INTO channels (id, name, type, preset, config, enabled)
       VALUES (?, ?, 'email', NULL, ?, 1)`,
    );
    for (let i = 1; i <= 115; i += 1) {
      const id = decodeChannelId(`chn_bulk_${String(i).padStart(3, "0")}`);
      channelIds.push(id);
      insertChannel.run(
        id,
        `Channel ${String(i)}`,
        JSON.stringify({ address: `ops${String(i)}@example.com` }),
      );
    }

    // Creating a check with 115 channels exercises chunked `verifyChannelsExist`.
    const createdWithManyChannels = await Effect.runPromise(
      createCheck(
        db,
        {
          name: "Many Channels Check",
          tags: ["bulk"],
          schedule: { scheduleType: "period", periodSeconds: 300, graceSeconds: 0 },
          channelIds,
        },
        "2026-11-27T12:00:00.000Z",
      ),
    );
    expect(createdWithManyChannels.channelIds).toHaveLength(115);

    // Seed 114 additional checks (115 total) linked to channels to exercise `fetchChannelIdsMap`.
    const insertCheck = sqlite.prepare(
      `INSERT INTO checks (id, ping_key, name, tags, schedule_type, period_seconds, grace_seconds)
       VALUES (?, ?, ?, '["bulk"]', 'period', 60, 0)`,
    );
    const insertLink = sqlite.prepare(
      `INSERT INTO check_channels (check_id, channel_id) VALUES (?, ?)`,
    );
    for (let i = 1; i <= 114; i += 1) {
      const checkId = `chk_bulk_${String(i).padStart(3, "0")}`;
      insertCheck.run(
        checkId,
        `key_bulk_${String(i).padStart(3, "0")}_1234`,
        `Bulk Check ${String(i)}`,
      );
      insertLink.run(checkId, channelIds[i - 1]!);
    }

    // Unfiltered listChecks uses the full-table check_channels query (0 bound params).
    const allChecks = await Effect.runPromise(listChecks(db));
    expect(allChecks).toHaveLength(115);

    // Filtered listChecks passes all 115 check IDs into chunked `fetchChannelIdsMap`.
    const filteredChecks = await Effect.runPromise(listChecks(db, { tag: "bulk" }));
    expect(filteredChecks).toHaveLength(115);
    const hydratedMany = filteredChecks.find((c) => c.id === createdWithManyChannels.id);
    expect(hydratedMany?.channelIds).toHaveLength(115);
    expect(filteredChecks.every((c) => c.channelIds.length >= 1)).toBe(true);

    sqlite.close();
  });
});
