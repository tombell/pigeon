# Ping ingestion (`/ping/*`)

Pigeon exposes a lightweight, unauthenticated public ping surface authorized solely by each check's unlisted `ping_key`. Every route accepts both `GET` and `POST`, returns a small JSON body with `Cache-Control: no-store`, and responds `404` for unknown keys.

User-facing route examples and `curl` snippets live in the [README](../README.md#monitoring-with-pings).

## Semantics & `next_deadline_at`

- **Body truncation**: Optional `POST` request bodies are stored in `pings.body` truncated cleanly on UTF-8 boundaries to **10,240 bytes (10 KB)** — oversized payloads are truncated, never rejected.
- **Diagnostics**: Each ping records timestamp, kind, optional exit code, `duration_ms` (computed from `last_start_at` when a finishing ping follows `/start`), client IP (`CF-Connecting-IP` / `X-Forwarded-For`), and `User-Agent`.
- **State transitions**:
  - **Success (`/ping/:key` or exit code `0`)**: Transitions `new | up | grace | down` → `up`, clears `last_start_at`, recalculates `next_deadline_at` via `@pigeon/core` (period or timezone-aware cron), and dispatches a `recovery` alert via `Notifier` if the check was `down`.
  - **Fail (`/ping/:key/fail` or non-zero exit code)**: Transitions `new | up | grace` → `down`, clears `last_start_at`, sets `next_deadline_at = NULL` (the check remains `down` without further sweep re-alerts until a recovery ping arrives), opens a new incident, and dispatches a `fail` alert via `Notifier`.
  - **Paused checks**: Pings are accepted (`200 OK`) and recorded in `pings` for diagnostics, but the check remains `paused` with `next_deadline_at = NULL` and emits no notifications.
  - **Unknown keys**: Return `404 Not Found` with `{ "_tag": "PingKeyNotFound", ... }`.

## Workers Free 10 ms CPU budget

Each ping performs only one indexed `checks(ping_key)` lookup (`idx_checks_ping_key`), one `INSERT INTO pings`, and one primary-key `UPDATE checks`. The due-check sweep never runs on the ping path.
