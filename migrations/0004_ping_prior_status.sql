-- Record the check's status at the moment each ping arrived.
--
-- This lets the run history tell late arrivals (`grace`) and recoveries after a
-- missed run (`down`) apart from on-time runs, without reconstructing past
-- schedule windows. Pings stored before this migration keep `prior_status = NULL`
-- and are treated as on time.

ALTER TABLE pings ADD COLUMN prior_status TEXT
  CHECK (prior_status IS NULL OR prior_status IN ('new', 'up', 'grace', 'down', 'paused'));

INSERT INTO _pigeon_meta (key, value, updated_at)
VALUES ('schema_version', '0004', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
ON CONFLICT (key) DO UPDATE SET
  value = excluded.value,
  updated_at = excluded.updated_at;
