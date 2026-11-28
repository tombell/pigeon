import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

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

describe("D1 SQL migrations", () => {
  it("applies all numbered migrations cleanly and creates expected tables and indexes", () => {
    const db = openMigratedDb();

    const meta = db.prepare("SELECT value FROM _pigeon_meta WHERE key = ?").get("schema_version");
    expect(meta?.value).toBe("0004");

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all();
    expect(tables.map((row) => row.name)).toEqual([
      "_pigeon_meta",
      "channels",
      "check_channels",
      "checks",
      "notifications",
      "pings",
    ]);

    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    expect(indexes.map((row) => row.name)).toEqual([
      "idx_channels_enabled_type",
      "idx_check_channels_channel_id",
      "idx_checks_due_sweep",
      "idx_checks_ping_key",
      "idx_notifications_channel_created",
      "idx_notifications_check_created",
      "idx_notifications_created_at",
      "idx_notifications_dedupe",
      "idx_pings_check_received",
      "idx_pings_received_at",
    ]);

    db.close();
  });

  it("enforces schedule_type, status, next_deadline_at, and unique ping_key on checks", () => {
    const db = openMigratedDb();

    // Valid period check in `new` status (next_deadline_at = NULL).
    db.prepare(
      `INSERT INTO checks (id, ping_key, name, description, tags, schedule_type, period_seconds, grace_seconds)
       VALUES (?, ?, ?, ?, ?, 'period', ?, ?)`,
    ).run("chk-1", "key-1", "Nightly DB Backup", "pg_dump", '["db","prod"]', 86_400, 600);

    // Valid cron check in `up` status (next_deadline_at != NULL).
    db.prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, cron_expr, timezone, grace_seconds, status, last_ping_at, next_deadline_at)
       VALUES (?, ?, ?, 'cron', ?, ?, ?, 'up', ?, ?)`,
    ).run(
      "chk-2",
      "key-2",
      "Hourly Sync",
      "0 * * * *",
      "Europe/London",
      300,
      "2026-11-27T20:00:00.000Z",
      "2026-11-27T21:00:00.000Z",
    );

    // Valid `grace`, `down`, and `paused` statuses.
    db.prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status, next_deadline_at)
       VALUES (?, ?, ?, 'period', 300, 60, 'grace', ?)`,
    ).run("chk-3", "key-3", "In Grace", "2026-11-27T21:05:00.000Z");

    db.prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status, current_incident_id)
       VALUES (?, ?, ?, 'period', 300, 60, 'down', ?)`,
    ).run("chk-4", "key-4", "Currently Down", "inc-1");

    db.prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, grace_seconds, status)
       VALUES (?, ?, ?, 'period', 300, 60, 'paused')`,
    ).run("chk-5", "key-5", "Paused Check");

    // Duplicate ping_key fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds)
           VALUES ('chk-dup', 'key-1', 'Duplicate Key', 'period', 60)`,
        )
        .run(),
    ).toThrow();

    // Mixed period + cron fields fail.
    expect(() =>
      db
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, cron_expr, timezone)
           VALUES ('chk-bad-1', 'key-bad-1', 'Hybrid', 'period', 60, '* * * * *', 'UTC')`,
        )
        .run(),
    ).toThrow();

    // Cron check without timezone fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, cron_expr)
           VALUES ('chk-bad-2', 'key-bad-2', 'Missing TZ', 'cron', '0 * * * *')`,
        )
        .run(),
    ).toThrow();

    // `up` check without next_deadline_at fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, status, next_deadline_at)
           VALUES ('chk-bad-3', 'key-bad-3', 'Up Without Deadline', 'period', 60, 'up', NULL)`,
        )
        .run(),
    ).toThrow();

    // `paused` check with non-null next_deadline_at fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, status, next_deadline_at)
           VALUES ('chk-bad-4', 'key-bad-4', 'Paused With Deadline', 'period', 60, 'paused', '2026-11-27T21:00:00.000Z')`,
        )
        .run(),
    ).toThrow();

    // Invalid status fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds, status)
           VALUES ('chk-bad-5', 'key-bad-5', 'Unknown Status', 'period', 60, 'unknown')`,
        )
        .run(),
    ).toThrow();

    db.close();
  });

  it("enforces ping kinds, exit_code requirement, 10 KB body cap, and cascade deletes", () => {
    const db = openMigratedDb();

    db.prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds)
       VALUES ('chk-1', 'key-1', 'Backup', 'period', 3600)`,
    ).run();

    // Valid success, start, fail, and exit_code pings (including exact 10,240-byte body).
    const maxBody = "a".repeat(10_240);
    db.prepare(
      `INSERT INTO pings (id, check_id, kind, duration_ms, body, remote_addr, user_agent)
       VALUES ('p-1', 'chk-1', 'success', 420, ?, '203.0.113.1', 'curl/8.7.1')`,
    ).run(maxBody);
    db.prepare(`INSERT INTO pings (id, check_id, kind) VALUES ('p-2', 'chk-1', 'start')`).run();
    db.prepare(`INSERT INTO pings (id, check_id, kind) VALUES ('p-3', 'chk-1', 'fail')`).run();
    db.prepare(
      `INSERT INTO pings (id, check_id, kind, exit_code, duration_ms)
       VALUES ('p-4', 'chk-1', 'exit_code', 1, 1500)`,
    ).run();

    // Body exceeding 10,240 UTF-8 bytes fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO pings (id, check_id, kind, body) VALUES ('p-big', 'chk-1', 'success', ?)`,
        )
        .run("a".repeat(10_241)),
    ).toThrow();

    // `exit_code` kind without exit_code value fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO pings (id, check_id, kind) VALUES ('p-no-code', 'chk-1', 'exit_code')`,
        )
        .run(),
    ).toThrow();

    // Deleting check cascades to pings.
    db.prepare("DELETE FROM checks WHERE id = 'chk-1'").run();
    const remaining = db.prepare("SELECT count(*) AS n FROM pings").get();
    expect(remaining?.n).toBe(0);

    db.close();
  });

  it("enforces channel types, webhook presets, check_channels links, and notification deduplication", () => {
    const db = openMigratedDb();

    db.prepare(
      `INSERT INTO checks (id, ping_key, name, schedule_type, period_seconds)
       VALUES ('chk-1', 'key-1', 'Backup', 'period', 3600)`,
    ).run();

    // Valid email and webhook channels.
    db.prepare(
      `INSERT INTO channels (id, name, type, preset, config, enabled)
       VALUES ('ch-email', 'Ops Email', 'email', NULL, '{"to":"ops@example.com"}', 1)`,
    ).run();
    db.prepare(
      `INSERT INTO channels (id, name, type, preset, config, enabled)
       VALUES ('ch-discord', 'Discord Ops', 'webhook', 'discord', '{"url":"https://discord.com/api/webhooks/1/abc"}', 1)`,
    ).run();

    // Email channel with webhook preset fails; webhook without preset fails; non-object JSON fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO channels (id, name, type, preset, config)
           VALUES ('ch-bad-1', 'Bad Email', 'email', 'slack', '{"to":"a@b.com"}')`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO channels (id, name, type, preset, config)
           VALUES ('ch-bad-2', 'Bad Webhook', 'webhook', NULL, '{"url":"https://example.com"}')`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO channels (id, name, type, preset, config)
           VALUES ('ch-bad-3', 'Bad JSON', 'email', NULL, '[]')`,
        )
        .run(),
    ).toThrow();

    // Many-to-many link.
    db.prepare(
      `INSERT INTO check_channels (check_id, channel_id) VALUES ('chk-1', 'ch-email')`,
    ).run();
    db.prepare(
      `INSERT INTO check_channels (check_id, channel_id) VALUES ('chk-1', 'ch-discord')`,
    ).run();
    expect(() =>
      db
        .prepare(`INSERT INTO check_channels (check_id, channel_id) VALUES ('chk-1', 'ch-email')`)
        .run(),
    ).toThrow();

    // Notification log: down + recovery allowed once per incident; duplicate down for same incident blocked.
    db.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status, attempt_count, sent_at)
       VALUES ('n-1', 'chk-1', 'ch-email', 'inc-1', 'down', 'sent', 1, '2026-11-27T21:00:00.000Z')`,
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
           VALUES ('n-1-dup', 'chk-1', 'ch-email', 'inc-1', 'down', 'pending')`,
        )
        .run(),
    ).toThrow();

    // Recovery for the same incident and down for a new incident both succeed.
    db.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
       VALUES ('n-2', 'chk-1', 'ch-email', 'inc-1', 'recovery', 'sent')`,
    ).run();
    db.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
       VALUES ('n-3', 'chk-1', 'ch-email', 'inc-2', 'down', 'sent')`,
    ).run();

    // Repeated test notifications (incident_id = NULL) and channel-only test notifications (check_id = NULL) are allowed.
    db.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
       VALUES ('n-test-1', 'chk-1', 'ch-discord', NULL, 'test', 'sent')`,
    ).run();
    db.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
       VALUES ('n-test-2', NULL, 'ch-discord', NULL, 'test', 'sent')`,
    ).run();
    db.prepare(
      `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status, error)
       VALUES ('n-fail-1', 'chk-1', 'ch-discord', NULL, 'fail', 'failed', 'HTTP 502 Bad Gateway')`,
    ).run();

    // `down` without incident_id fails; `test` with incident_id fails; `fail` without check_id fails.
    expect(() =>
      db
        .prepare(
          `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
           VALUES ('n-bad-1', 'chk-1', 'ch-email', NULL, 'down', 'pending')`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
           VALUES ('n-bad-2', 'chk-1', 'ch-email', 'inc-1', 'test', 'pending')`,
        )
        .run(),
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO notifications (id, check_id, channel_id, incident_id, event, status)
           VALUES ('n-bad-3', NULL, 'ch-email', NULL, 'fail', 'pending')`,
        )
        .run(),
    ).toThrow();

    db.close();
  });

  it("uses targeted indexes for /ping/:key, due-check sweep, and ping retention pruning", () => {
    const db = openMigratedDb();

    const explain = (sql: string, ...params: Array<string | number>) => {
      const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params);
      return rows.map((row) => String(row.detail)).join("\n");
    };

    const pingLookupPlan = explain("SELECT id, status FROM checks WHERE ping_key = ?", "key-1");
    expect(pingLookupPlan).toContain("idx_checks_ping_key");

    const dueSweepPlan = explain(
      `SELECT id, status, next_deadline_at
       FROM checks
       WHERE next_deadline_at IS NOT NULL
         AND status IN ('up', 'grace')
         AND next_deadline_at <= ?
       ORDER BY next_deadline_at ASC`,
      "2026-11-27T21:00:00.000Z",
    );
    expect(dueSweepPlan).toContain("idx_checks_due_sweep");

    const perCheckHistoryPlan = explain(
      `SELECT id, received_at
       FROM pings
       WHERE check_id = ?
       ORDER BY received_at DESC, id DESC
       LIMIT 100`,
      "chk-1",
    );
    expect(perCheckHistoryPlan).toContain("idx_pings_check_received");

    const agePrunePlan = explain(
      "SELECT id FROM pings WHERE received_at < ? LIMIT 500",
      "2026-10-28T21:00:00.000Z",
    );
    expect(agePrunePlan).toContain("idx_pings_received_at");

    db.close();
  });
});
