-- Initial Pigeon schema bootstrap migration.
-- Domain tables (checks, pings, channels, incidents) will be added in follow-up issues.
CREATE TABLE IF NOT EXISTS _pigeon_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO _pigeon_meta (key, value)
VALUES ('schema_version', '0001');
