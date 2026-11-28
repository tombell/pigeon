import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { SQLInputValue } from "node:sqlite";
import { DatabaseSync } from "node:sqlite";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

import type { DownAlertEvent } from "./alerts.ts";
import { AlertDispatcher } from "./alerts.ts";
import type { SqlRow, SweepDatabase, SweepPreparedStatement } from "./sweep.ts";
import { DUE_CHECKS_QUERY, PRUNE_NOTIFICATIONS_BY_AGE_DELETE, runDueCheckSweep } from "./sweep.ts";

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../../../migrations");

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
    value === undefined ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint"
  ) {
    return value ?? null;
  }
  throw new Error(`Unsupported SQL bind parameter: ${String(value)}`);
};

class SqliteSweepStatement implements SweepPreparedStatement<SqliteSweepStatement, never> {
  private readonly db: DatabaseSync;
  private readonly query: string;
  private readonly params: ReadonlyArray<SQLInputValue>;

  constructor(db: DatabaseSync, query: string, params: ReadonlyArray<SQLInputValue> = []) {
    this.db = db;
    this.query = query;
    this.params = params;
  }

  bind(...values: ReadonlyArray<unknown>): SqliteSweepStatement {
    return new SqliteSweepStatement(this.db, this.query, values.map(toSqlInputValue));
  }

  all(): Effect.Effect<{ readonly results: ReadonlyArray<SqlRow> }> {
    return Effect.sync(() => {
      const results = this.db.prepare(this.query).all(...this.params);
      return { results };
    });
  }

  run(): Effect.Effect<{ readonly meta: { readonly changes?: number } }> {
    return Effect.sync(() => {
      const info = this.db.prepare(this.query).run(...this.params);
      return { meta: { changes: Number(info.changes) } };
    });
  }

  executeSync() {
    const info = this.db.prepare(this.query).run(...this.params);
    return { meta: { changes: Number(info.changes) } };
  }
}

function makeSqliteSweepDb(db: DatabaseSync): SweepDatabase<SqliteSweepStatement, never> {
  return {
    prepare: (query: string) => new SqliteSweepStatement(db, query),
    batch: (statements: Array<SqliteSweepStatement>) =>
      Effect.sync(() => {
        db.exec("BEGIN");
        try {
          const results = statements.map((stmt) => stmt.executeSync());
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }),
  };
}

function makeRecordingDispatcher(options?: { readonly failForCheckId?: string }) {
  const events: Array<DownAlertEvent> = [];
  const layer = Layer.succeed(AlertDispatcher, {
    dispatchDownAlert: (event) => {
      if (options?.failForCheckId === event.checkId) {
        return Effect.fail(new Error(`Simulated delivery failure for ${event.checkId}`));
      }
      events.push(event);
      return Effect.void;
    },
  });
  return { events, layer };
}

describe("due-check Cron Trigger sweep", () => {
  it("uses idx_checks_due_sweep for the due-check query (no full scan)", () => {
    const rawDb = openMigratedDb();
    const rows = rawDb
      .prepare(`EXPLAIN QUERY PLAN ${DUE_CHECKS_QUERY}`)
      .all("2026-11-27T12:00:00.000Z", 50);
    const plan = rows.map((row) => String(row.detail)).join("\n");
    expect(plan).toContain("idx_checks_due_sweep");
    rawDb.close();
  });

  it("transitions up -> grace -> down idempotently and alerts exactly once per incident", async () => {
    const rawDb = openMigratedDb();
    const sweepDb = makeSqliteSweepDb(rawDb);
    const { events, layer } = makeRecordingDispatcher();

    // Active `up` check due at 12:00:00 with 300s grace (expires 12:05:00).
    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status, last_ping_at, next_deadline_at)
         VALUES ('chk-1', 'key_check_1', 'Nightly Backup', 'period', 3600, 300, 'up', '2026-11-27T11:00:00.000Z', '2026-11-27T12:00:00.000Z')`,
      )
      .run();

    // `new` and `paused` checks must never transition or alert.
    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status)
         VALUES ('chk-new', 'key_check_new', 'New Check', 'period', 60, 60, 'new')`,
      )
      .run();
    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status)
         VALUES ('chk-paused', 'key_check_paused', 'Paused Check', 'period', 60, 60, 'paused')`,
      )
      .run();

    // 1. Exactly on the expected deadline -> no transition.
    const atDeadline = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:00:00.000Z",
        generateIncidentId: () => "inc-1",
      }).pipe(Effect.provide(layer)),
    );
    expect(atDeadline.inspected).toBe(0);
    expect(atDeadline.transitionedToGrace).toBe(0);
    expect(atDeadline.transitionedToDown).toBe(0);
    expect(events).toHaveLength(0);

    // 2. One minute after expected deadline -> up -> grace (no alert yet).
    const toGrace = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:01:00.000Z",
        generateIncidentId: () => "inc-1",
      }).pipe(Effect.provide(layer)),
    );
    expect(toGrace.transitionedToGrace).toBe(1);
    expect(toGrace.transitionedToDown).toBe(0);
    expect(events).toHaveLength(0);

    const rowAfterGrace = rawDb
      .prepare(
        "SELECT status, next_deadline_at, current_incident_id FROM checks WHERE id = 'chk-1'",
      )
      .get();
    expect(rowAfterGrace).toEqual({
      status: "grace",
      next_deadline_at: "2026-11-27T12:05:00.000Z",
      current_incident_id: null,
    });

    // 3. Re-running sweep in the same minute is idempotent.
    const reentrantGrace = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:01:00.000Z",
        generateIncidentId: () => "inc-1",
      }).pipe(Effect.provide(layer)),
    );
    expect(reentrantGrace.inspected).toBe(0);
    expect(reentrantGrace.transitionedToGrace).toBe(0);
    expect(reentrantGrace.transitionedToDown).toBe(0);

    // 4. Exactly on the grace deadline -> still in grace.
    const atGraceBoundary = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:05:00.000Z",
        generateIncidentId: () => "inc-1",
      }).pipe(Effect.provide(layer)),
    );
    expect(atGraceBoundary.transitionedToDown).toBe(0);
    expect(events).toHaveLength(0);

    // 5. After grace expires -> grace -> down + exactly one down alert.
    const toDown = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:06:00.000Z",
        generateIncidentId: () => "inc-1",
      }).pipe(Effect.provide(layer)),
    );
    expect(toDown.transitionedToDown).toBe(1);
    expect(toDown.alertsDispatched).toBe(1);
    expect(events).toEqual([
      {
        checkId: "chk-1",
        checkName: "Nightly Backup",
        pingKey: "key_check_1",
        incidentId: "inc-1",
        previousStatus: "grace",
        transitionedAt: "2026-11-27T12:06:00.000Z",
        lastPingAt: "2026-11-27T11:00:00.000Z",
        lastStartAt: null,
      },
    ]);

    const rowAfterDown = rawDb
      .prepare(
        "SELECT status, next_deadline_at, current_incident_id FROM checks WHERE id = 'chk-1'",
      )
      .get();
    expect(rowAfterDown).toEqual({
      status: "down",
      next_deadline_at: null,
      current_incident_id: "inc-1",
    });

    // 6. Re-running sweep in the same minute AND on subsequent minutes never re-alerts.
    const sameMinuteAgain = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:06:00.000Z",
        generateIncidentId: () => "inc-2",
      }).pipe(Effect.provide(layer)),
    );
    const nextMinute = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:07:00.000Z",
        generateIncidentId: () => "inc-3",
      }).pipe(Effect.provide(layer)),
    );
    expect(sameMinuteAgain.transitionedToDown).toBe(0);
    expect(nextMinute.transitionedToDown).toBe(0);
    expect(events).toHaveLength(1);

    // Verify `new` and `paused` checks remained untouched.
    const untouched = rawDb
      .prepare(
        "SELECT id, status, next_deadline_at FROM checks WHERE id IN ('chk-new', 'chk-paused') ORDER BY id",
      )
      .all();
    expect(untouched).toEqual([
      { id: "chk-new", status: "new", next_deadline_at: null },
      { id: "chk-paused", status: "paused", next_deadline_at: null },
    ]);

    rawDb.close();
  });

  it("isolates AlertDispatcher errors per check and respects batch bounds", async () => {
    const rawDb = openMigratedDb();
    const sweepDb = makeSqliteSweepDb(rawDb);
    const { events, layer } = makeRecordingDispatcher({ failForCheckId: "chk-1" });

    for (let i = 1; i <= 3; i += 1) {
      rawDb
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status, next_deadline_at)
           VALUES (?, ?, ?, 'period', 60, 0, 'up', ?)`,
        )
        .run(
          `chk-${String(i)}`,
          `key_batch_${String(i)}`,
          `Check ${String(i)}`,
          `2026-11-27T12:0${String(i)}:00.000Z`,
        );
    }

    // Bound to 1 batch of 2 checks: chk-1 (alert fails) and chk-2 (alert succeeds).
    const firstTick = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:10:00.000Z",
        batchSize: 2,
        maxBatches: 1,
      }).pipe(Effect.provide(layer)),
    );
    expect(firstTick.inspected).toBe(2);
    expect(firstTick.transitionedToDown).toBe(2);
    expect(firstTick.alertsDispatched).toBe(1);
    expect(firstTick.alertErrors).toBe(1);
    expect(events.map((e) => e.checkId)).toEqual(["chk-2"]);

    // Next tick picks up chk-3.
    const secondTick = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:11:00.000Z",
        batchSize: 2,
        maxBatches: 1,
      }).pipe(Effect.provide(layer)),
    );
    expect(secondTick.inspected).toBe(1);
    expect(secondTick.transitionedToDown).toBe(1);
    expect(secondTick.alertsDispatched).toBe(1);
    expect(events.map((e) => e.checkId)).toEqual(["chk-2", "chk-3"]);

    rawDb.close();
  });

  it("prunes pings by 30-day global age cap and 100-per-check count cap", async () => {
    const rawDb = openMigratedDb();
    const sweepDb = makeSqliteSweepDb(rawDb);
    const { layer } = makeRecordingDispatcher();

    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status)
         VALUES ('chk-age', 'key_age_prune', 'Age Prune', 'period', 3600, 300, 'new')`,
      )
      .run();
    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status)
         VALUES ('chk-count', 'key_count_prune', 'Count Prune', 'period', 60, 60, 'new')`,
      )
      .run();

    // Insert 3 expired pings (> 30 days before 2026-11-27T12:00:00.000Z) and 1 recent ping.
    const insertPing = rawDb.prepare(
      `INSERT INTO pings (id, check_id, received_at, kind) VALUES (?, ?, ?, 'success')`,
    );
    insertPing.run("old-1", "chk-age", "2026-10-01T00:00:00.000Z");
    insertPing.run("old-2", "chk-age", "2026-10-15T00:00:00.000Z");
    insertPing.run("old-3", "chk-age", "2026-10-28T11:59:59.000Z");
    insertPing.run("fresh-1", "chk-age", "2026-11-27T11:00:00.000Z");

    // Insert 105 recent pings for `chk-count` (5 above the 100-ping retention cap).
    for (let i = 1; i <= 105; i += 1) {
      const minute = String(Math.floor(i / 60)).padStart(2, "0");
      const second = String(i % 60).padStart(2, "0");
      insertPing.run(
        `cnt-${String(i).padStart(3, "0")}`,
        "chk-count",
        `2026-11-27T10:${minute}:${second}.000Z`,
      );
    }

    // Run sweep at minute 0 with bounded age batch of 2 so we verify batching too.
    const firstSweep = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:00:00.000Z",
        pruneAgeBatchSize: 2,
      }).pipe(Effect.provide(layer)),
    );
    expect(firstSweep.prunedByAge).toBe(2);
    expect(firstSweep.prunedByCount).toBe(5);

    // Non-zero minute skips retention pruning (hourly cadence).
    const skippedSweep = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:01:00.000Z",
        pruneAgeBatchSize: 2,
      }).pipe(Effect.provide(layer)),
    );
    expect(skippedSweep.prunedByAge).toBe(0);
    expect(skippedSweep.prunedByCount).toBe(0);

    // Remaining 1 expired ping is cleaned up on the next hourly tick (minute 0).
    const secondSweep = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T13:00:00.000Z",
        pruneAgeBatchSize: 2,
      }).pipe(Effect.provide(layer)),
    );
    expect(secondSweep.prunedByAge).toBe(1);
    expect(secondSweep.prunedByCount).toBe(0);

    // Verify `chk-age` kept only `fresh-1`.
    const remainingAge = rawDb.prepare("SELECT id FROM pings WHERE check_id = 'chk-age'").all();
    expect(remainingAge).toEqual([{ id: "fresh-1" }]);

    // Verify `chk-count` kept exactly the latest 100 pings (`cnt-006` .. `cnt-105`).
    const countRows = rawDb
      .prepare("SELECT id FROM pings WHERE check_id = 'chk-count' ORDER BY received_at ASC, id ASC")
      .all();
    expect(countRows).toHaveLength(100);
    expect(countRows[0]?.id).toBe("cnt-006");
    expect(countRows[99]?.id).toBe("cnt-105");

    rawDb.close();
  });

  it("transitions an in-flight /start check that never finishes directly to down", async () => {
    const rawDb = openMigratedDb();
    const sweepDb = makeSqliteSweepDb(rawDb);
    const { events, layer } = makeRecordingDispatcher();

    // Job started at 12:00:00 with 300s grace -> deadline tightened to 12:05:00.
    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status, last_ping_at, last_start_at, next_deadline_at)
         VALUES ('chk-start', 'key_start_timeout', 'Hung Job', 'period', 86400, 300, 'up', '2026-11-26T12:00:00.000Z', '2026-11-27T12:00:00.000Z', '2026-11-27T12:05:00.000Z')`,
      )
      .run();

    const result = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:06:00.000Z",
        generateIncidentId: () => "inc-hung-1",
      }).pipe(Effect.provide(layer)),
    );

    expect(result.transitionedToDown).toBe(1);
    expect(result.alertsDispatched).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.checkId).toBe("chk-start");
    expect(events[0]?.incidentId).toBe("inc-hung-1");
    expect(events[0]?.lastStartAt).toBe("2026-11-27T12:00:00.000Z");

    rawDb.close();
  });

  it("uses idx_notifications_created_at and prunes old notifications in bounded batches on hourly cadence", async () => {
    const rawDb = openMigratedDb();
    const sweepDb = makeSqliteSweepDb(rawDb);
    const { layer } = makeRecordingDispatcher();

    // Verify query plan uses idx_notifications_created_at
    const planRows = rawDb
      .prepare(`EXPLAIN QUERY PLAN ${PRUNE_NOTIFICATIONS_BY_AGE_DELETE}`)
      .all("2026-10-28T12:00:00.000Z", 200);
    const plan = planRows.map((row) => String(row.detail)).join("\n");
    expect(plan).toContain("idx_notifications_created_at");

    rawDb
      .prepare(
        `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status)
         VALUES ('chk-notif', 'key_notif_prune', 'Notif Prune', 'period', 3600, 300, 'new')`,
      )
      .run();
    rawDb
      .prepare(
        `INSERT INTO channels (id, name, type, preset, config, enabled)
         VALUES ('chn-notif', 'Ops', 'email', NULL, '{"address":"ops@example.com"}', 1)`,
      )
      .run();

    const insertNotif = rawDb.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status, created_at)
       VALUES (?, 'chk-notif', 'chn-notif', ?, 'down', 'sent', ?)`,
    );
    insertNotif.run("ntf-old-1", "inc-old-1", "2026-10-01T00:00:00.000Z");
    insertNotif.run("ntf-old-2", "inc-old-2", "2026-10-15T00:00:00.000Z");
    insertNotif.run("ntf-old-3", "inc-old-3", "2026-10-28T11:59:59.000Z");
    insertNotif.run("ntf-fresh-1", "inc-fresh-1", "2026-11-27T11:00:00.000Z");

    // Non-zero minute skips pruning by default.
    const skipped = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:15:00.000Z",
        pruneNotificationsBatchSize: 2,
      }).pipe(Effect.provide(layer)),
    );
    expect(skipped.prunedNotifications).toBe(0);

    // `forcePrune: true` runs pruning on a non-zero minute with bounded batch size 2.
    const forced = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T12:15:00.000Z",
        pruneNotificationsBatchSize: 2,
        forcePrune: true,
      }).pipe(Effect.provide(layer)),
    );
    expect(forced.prunedNotifications).toBe(2);

    // Next hourly tick (minute 0) prunes the remaining 1 expired notification.
    const hourly = await Effect.runPromise(
      runDueCheckSweep(sweepDb, {
        now: "2026-11-27T13:00:00.000Z",
        pruneNotificationsBatchSize: 2,
      }).pipe(Effect.provide(layer)),
    );
    expect(hourly.prunedNotifications).toBe(1);

    const remaining = rawDb.prepare("SELECT id FROM notifications ORDER BY id").all();
    expect(remaining).toEqual([{ id: "ntf-fresh-1" }]);

    rawDb.close();
  });
});
