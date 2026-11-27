-- Pigeon core domain schema migration (issue #2).
--
-- Tables created:
--   - checks          : monitored jobs/backups with period or cron schedules
--   - pings           : inbound ping history (capped body, duration, exit code)
--   - channels        : outbound notification targets (email / webhook presets)
--   - check_channels  : many-to-many subscriptions between checks and channels
--   - notifications   : outbound delivery log with per-incident deduplication
--
-- Timestamp convention:
--   All timestamp columns store canonical UTC RFC 3339 / ISO-8601 strings with
--   millisecond precision (`YYYY-MM-DDTHH:MM:SS.sssZ`), matching JavaScript's
--   `Date.prototype.toISOString()` and SQLite's `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`.
--   Fixed-width UTC formatting preserves exact chronological ordering in B-tree indexes.
--
-- `checks.next_deadline_at` nullability & sweep rule:
--   - `new`    : NULL (a newly created check does not alert until its first ping)
--   - `paused` : NULL (excluded from due-check sweeps while paused)
--   - `up`     : NON-NULL (timestamp when the expected ping becomes overdue -> `grace`,
--                or directly -> `down` when `grace_seconds = 0`)
--   - `grace`  : NON-NULL (timestamp when the grace window expires -> `down`)
--   - `down`   : NULL (already down; no further deadline sweep until a recovery ping)
--
-- Ping retention policy (D1 Free Tier):
--   To stay well within Cloudflare D1 Free Tier storage (5 GB) and row read/write
--   budgets even for high-frequency cron jobs, the evaluator/prune job enforces:
--     1. Global age cap     : delete pings older than 30 days (`received_at < cutoff`)
--        in bounded batches using `idx_pings_received_at`.
--     2. Per-check count cap: retain at most the latest 100 pings per check using
--        `idx_pings_check_received`.
--     3. Payload body cap   : at most 10,240 bytes (10 KB UTF-8) per ping, enforced
--        at write time by the `pings.body` CHECK constraint.

CREATE TABLE checks (
  id TEXT PRIMARY KEY NOT NULL,
  ping_key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  tags TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(tags) AND json_type(tags) = 'array'),

  -- Schedule: exactly one of `period` or `cron` must be populated.
  schedule_type TEXT NOT NULL
    CHECK (schedule_type IN ('period', 'cron')),
  period_seconds INTEGER,
  cron_expr TEXT,
  timezone TEXT,
  grace_seconds INTEGER NOT NULL DEFAULT 300
    CHECK (grace_seconds >= 0),

  -- Lifecycle state and timing.
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'up', 'grace', 'down', 'paused')),
  last_ping_at TEXT,
  last_start_at TEXT,
  next_deadline_at TEXT,
  current_incident_id TEXT,
  status_changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  CHECK (length(trim(ping_key)) > 0),
  CHECK (length(trim(name)) > 0),
  CHECK (
    (
      schedule_type = 'period'
      AND period_seconds IS NOT NULL
      AND period_seconds > 0
      AND cron_expr IS NULL
      AND timezone IS NULL
    )
    OR
    (
      schedule_type = 'cron'
      AND cron_expr IS NOT NULL
      AND length(trim(cron_expr)) > 0
      AND timezone IS NOT NULL
      AND length(trim(timezone)) > 0
      AND period_seconds IS NULL
    )
  ),
  CHECK (
    (status IN ('new', 'paused', 'down') AND next_deadline_at IS NULL)
    OR
    (status IN ('up', 'grace') AND next_deadline_at IS NOT NULL)
  )
) STRICT;

-- Hot path for inbound `/ping/:key` lookups.
CREATE UNIQUE INDEX idx_checks_ping_key
  ON checks (ping_key);

-- Partial index for low-read minute-level due-check sweeps:
--   SELECT ... FROM checks
--   WHERE next_deadline_at IS NOT NULL
--     AND status IN ('up', 'grace')
--     AND next_deadline_at <= ?1
--   ORDER BY next_deadline_at ASC;
CREATE INDEX idx_checks_due_sweep
  ON checks (next_deadline_at, status)
  WHERE next_deadline_at IS NOT NULL AND status IN ('up', 'grace');

CREATE TABLE pings (
  id TEXT PRIMARY KEY NOT NULL,
  check_id TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind TEXT NOT NULL
    CHECK (kind IN ('success', 'start', 'fail', 'exit_code')),
  exit_code INTEGER,
  duration_ms INTEGER
    CHECK (duration_ms IS NULL OR duration_ms >= 0),
  body TEXT
    CHECK (body IS NULL OR length(CAST(body AS BLOB)) <= 10240),
  remote_addr TEXT,
  user_agent TEXT,

  CHECK (kind <> 'exit_code' OR exit_code IS NOT NULL)
) STRICT;

-- Dashboard ping history per check and per-check top-N retention pruning.
CREATE INDEX idx_pings_check_received
  ON pings (check_id, received_at DESC, id DESC);

-- Global age-based retention pruning (`DELETE FROM pings WHERE received_at < ?`).
CREATE INDEX idx_pings_received_at
  ON pings (received_at);

CREATE TABLE channels (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL
    CHECK (type IN ('email', 'webhook')),
  preset TEXT
    CHECK (preset IS NULL OR preset IN ('generic', 'discord', 'slack', 'ntfy')),
  config TEXT NOT NULL
    CHECK (json_valid(config) AND json_type(config) = 'object'),
  enabled INTEGER NOT NULL DEFAULT 1
    CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  CHECK (length(trim(name)) > 0),
  CHECK (
    (type = 'email' AND preset IS NULL)
    OR
    (type = 'webhook' AND preset IS NOT NULL AND preset IN ('generic', 'discord', 'slack', 'ntfy'))
  )
) STRICT;

CREATE INDEX idx_channels_enabled_type
  ON channels (enabled, type);

CREATE TABLE check_channels (
  check_id TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

  PRIMARY KEY (check_id, channel_id)
) STRICT;

-- Reverse lookup: find all checks subscribed to a given channel.
CREATE INDEX idx_check_channels_channel_id
  ON check_channels (channel_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY NOT NULL,
  check_id TEXT NOT NULL REFERENCES checks (id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
  incident_id TEXT,
  event TEXT NOT NULL
    CHECK (event IN ('down', 'fail', 'recovery', 'test')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0
    CHECK (attempt_count >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_attempt_at TEXT,
  sent_at TEXT,
  error TEXT
    CHECK (error IS NULL OR length(CAST(error AS BLOB)) <= 2048),

  CHECK (
    (event = 'test' AND incident_id IS NULL)
    OR
    (event IN ('down', 'recovery') AND incident_id IS NOT NULL)
    OR
    (event = 'fail')
  )
) STRICT;

-- Prevent duplicate down or recovery alerts per (check, channel, incident).
CREATE UNIQUE INDEX idx_notifications_dedupe
  ON notifications (check_id, channel_id, incident_id, event)
  WHERE incident_id IS NOT NULL AND event IN ('down', 'recovery');

CREATE INDEX idx_notifications_check_created
  ON notifications (check_id, created_at DESC, id DESC);

CREATE INDEX idx_notifications_channel_created
  ON notifications (channel_id, created_at DESC, id DESC);

CREATE INDEX idx_notifications_created_at
  ON notifications (created_at);

INSERT INTO _pigeon_meta (key, value, updated_at)
VALUES ('schema_version', '0002', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO UPDATE SET
  value = excluded.value,
  updated_at = excluded.updated_at;
