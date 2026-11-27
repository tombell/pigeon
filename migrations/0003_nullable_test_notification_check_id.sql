-- Allow `notifications.check_id` to be NULL for channel-level `test` notifications
-- (e.g. `POST /api/channels/:id/test`), while still requiring `check_id IS NOT NULL`
-- for check lifecycle events (`down`, `fail`, `recovery`).

CREATE TABLE notifications_new (
  id TEXT PRIMARY KEY NOT NULL,
  check_id TEXT REFERENCES checks (id) ON DELETE CASCADE,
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
    (event IN ('down', 'recovery') AND check_id IS NOT NULL AND incident_id IS NOT NULL)
    OR
    (event = 'fail' AND check_id IS NOT NULL)
  )
) STRICT;

INSERT INTO notifications_new (
  id,
  check_id,
  channel_id,
  incident_id,
  event,
  status,
  attempt_count,
  created_at,
  last_attempt_at,
  sent_at,
  error
)
SELECT
  id,
  check_id,
  channel_id,
  incident_id,
  event,
  status,
  attempt_count,
  created_at,
  last_attempt_at,
  sent_at,
  error
FROM notifications;

DROP TABLE notifications;

ALTER TABLE notifications_new RENAME TO notifications;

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
VALUES ('schema_version', '0003', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO UPDATE SET
  value = excluded.value,
  updated_at = excluded.updated_at;
