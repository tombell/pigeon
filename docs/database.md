# Database schema & migrations

D1 SQLite migrations live as forward-only numbered `.sql` files in [`migrations/`](../migrations) and are applied automatically by Alchemy during `pnpm dev` and `pnpm run deploy`:

- `0001_initial.sql` — `_pigeon_meta` schema metadata table.
- `0002_core_schema.sql` — core domain tables (`checks`, `pings`, `channels`, `check_channels`, `notifications`) and indexes.
- `0003_nullable_test_notification_check_id.sql` — allows `notifications.check_id` to be `NULL` for channel-level `test` alerts (`POST /api/channels/:id/test`).

## Key schema conventions

- **Timestamps**: All timestamps are stored as canonical UTC ISO-8601 strings with millisecond precision (`YYYY-MM-DDTHH:MM:SS.sssZ`, matching `new Date().toISOString()` and SQLite `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`), preserving exact chronological order in B-tree indexes.
- **Schedules (`checks`)**: Every check uses exactly one schedule style enforced by a `CHECK` constraint:
  - `schedule_type = 'period'` requires `period_seconds > 0` (`cron_expr` and `timezone` are `NULL`).
  - `schedule_type = 'cron'` requires a non-empty `cron_expr` and IANA `timezone` (`period_seconds` is `NULL`).
  - Both styles share `grace_seconds >= 0`.
- **Statuses & `next_deadline_at` nullability (`checks`)**:
  - `new`: `next_deadline_at IS NULL` (no alert until the check receives its first ping).
  - `paused`: `next_deadline_at IS NULL` (excluded from due-check sweeps).
  - `up`: `next_deadline_at IS NOT NULL` (next expected ping deadline; transitions to `grace`, or directly to `down` when `grace_seconds = 0`).
  - `grace`: `next_deadline_at IS NOT NULL` (grace window expiration; transitions to `down`).
  - `down`: `next_deadline_at IS NULL` (already down until a recovery ping arrives).
- **Indexes for Free Tier efficiency**:
  - `idx_checks_ping_key` (`UNIQUE` on `checks(ping_key)`) serves `/ping/:key` lookups in a single index lookup.
  - `idx_checks_due_sweep` (partial index on `checks(next_deadline_at, status) WHERE next_deadline_at IS NOT NULL AND status IN ('up', 'grace')`) lets the minute-level cron sweep read only due active checks without scanning `new`, `paused`, `down`, or future rows.
  - `idx_notifications_dedupe` (partial unique index on `notifications(check_id, channel_id, incident_id, event) WHERE incident_id IS NOT NULL AND event IN ('down', 'recovery')`) prevents duplicate `down` or `recovery` alerts for the same incident (`checks.current_incident_id`).
- **Channels (`channels`)**: `type` is `'email'` (`preset IS NULL`) or `'webhook'` (`preset IN ('generic', 'discord', 'slack', 'ntfy')`), with type-specific settings in a validated JSON object `config` column and an `enabled` (`0 | 1`) flag.
- **Ping retention policy (`pings`)**:
  - **Body cap**: `pings.body` is capped at **10,240 bytes (10 KB UTF-8)** at the schema level.
  - **Global age cap**: the scheduled prune job deletes pings older than **30 days** in bounded batches via `idx_pings_received_at`.
  - **Per-check count cap**: the prune job retains at most the **latest 100 pings per check** via `idx_pings_check_received` (`check_id, received_at DESC, id DESC`), keeping high-frequency cron jobs well inside Cloudflare D1 Free Tier limits.
