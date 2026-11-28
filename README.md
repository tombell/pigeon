<p align="center">
    <img src="docs/pigeon.png" alt="Pigeon" width="600">
</p>

# Pigeon

Self-hostable dead-man's-switch monitoring for backups and cron jobs, built with Effect and designed to run entirely on the Cloudflare Free Tier.

All Cloudflare infrastructure (Worker, D1 database & migrations, `* * * * *` Cron Trigger, static SPA assets, and Cloudflare Email Sending) is declared in TypeScript via `@alchemy.run/cloudflare` and `alchemy.run.ts` — no `wrangler.jsonc`, `wrangler.toml`, or manually created D1 IDs.

## Monorepo Layout

```
apps/
  api/          # Effect Worker: HttpApi, /ping/*, scheduled handler, Alchemy resource bindings
  web/          # React + Tailwind CSS SPA, served as Worker static assets
packages/
  contract/     # Shared Effect Schema + HttpApi definition + typed HttpApiClient (@pigeon/contract)
  core/         # Pure scheduling, state-machine, and notification logic (@pigeon/core)
migrations/     # Forward-only D1 SQL migrations applied automatically by Alchemy
alchemy.run.ts  # Alchemy stack entrypoint (single command dev & deploy)
```

## Quickstart (Self-Hosting)

### Prerequisites

- Node.js `>= 22`
- pnpm `12+`
- A Cloudflare account (only needed for `deploy`, not for local `dev`)

### 1. Clone and install

```bash
git clone https://github.com/tombell/pigeon.git
cd pigeon
pnpm install
cp .env.example .env
```

### 2. Local development

```bash
pnpm build
pnpm dev
```

`pnpm dev` runs two processes in parallel with zero Cloudflare credentials:

- `dev:api` (`alchemy dev`) boots the Effect Worker locally on `workerd` at `http://localhost:1337`
  - Creates a local D1 SQLite database and applies migrations from `./migrations`
  - Serves the built SPA from `apps/web/dist` with `/api/*` and `/ping/*` routed Worker-first
  - Registers the `* * * * *` Cron Trigger listener
  - Simulates outbound emails from `Cloudflare.Email.Send` as `.eml` files under `.alchemy/local/email`
- `dev:web` runs the Vite dev server at `http://localhost:5173` with hot module reloading, proxying `/api/*` and `/ping/*` to the Worker. Set `PIGEON_DEV_WORKER_URL` if the Worker runs on another port.

Open `http://localhost:5173` while working on the frontend. `pnpm build` is only needed so the Worker on port 1337 has assets to serve.

### 3. One-command deploy

Authenticate with Cloudflare either via `pnpm exec alchemy login` or by setting `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in `.env`, configure `PIGEON_ALERT_EMAIL`, `PIGEON_FROM_EMAIL`, your authentication mode (`PIGEON_AUTH_MODE=access` or `PIGEON_AUTH_MODE=password`, see [Authentication & Security](#authentication--security)), and optionally `PIGEON_DOMAIN`, then deploy:

```bash
pnpm deploy
```

`pnpm deploy` builds `apps/web` and runs `alchemy deploy`, provisioning the D1 database, applying `./migrations`, uploading static assets, binding Cloudflare Email Sending, and registering the Cron Trigger automatically.

To tear down the stack:

```bash
pnpm destroy
```

## Ping Ingestion (`/ping/*`)

Pigeon exposes a lightweight, unauthenticated public ping surface authorized solely by each check's unlisted `ping_key`. Every route accepts both `GET` and `POST`, returns a small JSON body with `Cache-Control: no-store`, and responds `404` for unknown keys.

### Routes & `curl` Examples

Replace `https://pigeon.example.com` and `<PING_KEY>` with your deployment URL and check ping key:

| Route                  | Methods       | Meaning                                                                                                    |
| ---------------------- | ------------- | ---------------------------------------------------------------------------------------------------------- |
| `/ping/:key`           | `GET`, `POST` | **Success** — marks the job `up` and schedules the next deadline                                           |
| `/ping/:key/start`     | `GET`, `POST` | **Start** — opens a run (`last_start_at`) so the finishing ping records `duration_ms`                      |
| `/ping/:key/fail`      | `GET`, `POST` | **Fail** — marks the job `down` immediately and triggers a `fail` notification                             |
| `/ping/:key/:exitCode` | `GET`, `POST` | **Exit code** (`0`–`255`) — `0` is treated as **success**; any non-zero (`1`–`255`) is treated as **fail** |

```bash
# Success ping (GET)
curl -fsS -m 10 --retry 3 "https://pigeon.example.com/ping/<PING_KEY>"

# Success ping with log snippet (POST, truncated to 10 KB UTF-8)
curl -fsS -m 10 --retry 3 --data-raw "Backup finished: 1.4 GB uploaded" \
  "https://pigeon.example.com/ping/<PING_KEY>"

# Start ping (opens a run for duration tracking)
curl -fsS -m 10 --retry 3 -X POST "https://pigeon.example.com/ping/<PING_KEY>/start"

# Explicit failure ping with error output
curl -fsS -m 10 --retry 3 --data-raw "pg_dump exited with error" \
  "https://pigeon.example.com/ping/<PING_KEY>/fail"

# Exit-code ping (0 = success, 1-255 = failure)
/usr/local/bin/nightly-backup.sh
EXIT_CODE=$?
curl -fsS -m 10 --retry 3 -X POST "https://pigeon.example.com/ping/<PING_KEY>/${EXIT_CODE}"
```

### Semantics & Workers Free Tier Budget

- **Body truncation**: Optional `POST` request bodies are stored in `pings.body` truncated cleanly on UTF-8 boundaries to **10,240 bytes (10 KB)** — oversized payloads are truncated, never rejected.
- **Diagnostics**: Each ping records timestamp, kind, optional exit code, `duration_ms` (computed from `last_start_at` when a finishing ping follows `/start`), client IP (`CF-Connecting-IP` / `X-Forwarded-For`), and `User-Agent`.
- **State transitions & `next_deadline_at`**:
  - **Success (`/ping/:key` or exit code `0`)**: Transitions `new | up | grace | down` → `up`, clears `last_start_at`, recalculates `next_deadline_at` via `@pigeon/core` (period or timezone-aware cron), and dispatches a `recovery` alert via `Notifier` if the check was `down`.
  - **Fail (`/ping/:key/fail` or non-zero exit code)**: Transitions `new | up | grace` → `down`, clears `last_start_at`, sets `next_deadline_at = NULL` (the check remains `down` without further sweep re-alerts until a recovery ping arrives), opens a new incident, and dispatches a `fail` alert via `Notifier`.
  - **Paused checks**: Pings are accepted (`200 OK`) and recorded in `pings` for diagnostics, but the check remains `paused` with `next_deadline_at = NULL` and emits no notifications.
  - **Unknown keys**: Return `404 Not Found` with `{ "_tag": "PingKeyNotFound", ... }`.
- **Workers Free 10 ms CPU budget**: Each ping performs only one indexed `checks(ping_key)` lookup (`idx_checks_ping_key`), one `INSERT INTO pings`, and one primary-key `UPDATE checks`. The due-check sweep never runs on the ping path.

## Authentication & Security

Pigeon is designed for a single self-hosted operator. Authentication is enforced inside the API Worker middleware — not just the React app — and **fails closed** whenever credentials are missing, invalid, or misconfigured. Exactly one authentication mode is active in a given deployment (`PIGEON_AUTH_MODE=access` or `PIGEON_AUTH_MODE=password`).

### Recommended Production Setup: Cloudflare Access (`PIGEON_AUTH_MODE=access`)

Cloudflare Access is free for up to 50 users and is the recommended zero-password setup for production deployments.

1. In the **Cloudflare Zero Trust** dashboard, go to **Access → Applications → Add an application → Self-hosted**.
2. Set the application domain to your Pigeon hostname (for example `pigeon.example.com`) covering the dashboard and `/api/*`.
3. Add an **Allow** policy for your operator identity (for example, your email address or GitHub/Google IdP login).
4. **Keep `/ping/*` unauthenticated**: add a second Self-hosted Access application (or path-scoped **Bypass** policy) for `pigeon.example.com/ping/*` with Action **Bypass** → **Everyone** so cron jobs and backup scripts can hit `/ping/:key` without Cloudflare Access credentials. If you monitor health externally, you can also bypass `/api/health`.
5. Copy the **Team Domain** (`<team>.cloudflareaccess.com`) and the application's **Application Audience (AUD) Tag** into `.env`:

```bash
PIGEON_AUTH_MODE=access
PIGEON_ACCESS_TEAM_DOMAIN=myteam.cloudflareaccess.com
PIGEON_ACCESS_AUD=<your-application-aud-tag>
# Optional defense-in-depth email allowlist:
# PIGEON_ACCESS_ALLOWED_EMAILS=you@example.com
```

On every protected request, the Worker verifies the `Cf-Access-Jwt-Assertion` RS256 signature against `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` using Web Crypto, validates `iss`, `aud`, `exp`, and `nbf`, and rejects missing or invalid tokens with `401 Unauthorized`.

### Fallback Setup: Shared Secret / Password Session (`PIGEON_AUTH_MODE=password`)

For local `alchemy dev` or deployments without Cloudflare Access, Pigeon supports a single-owner password login backed by an HMAC-SHA256 signed `HttpOnly` cookie:

```bash
PIGEON_AUTH_MODE=password
PIGEON_AUTH_SECRET=<output of `openssl rand -hex 32`>
```

- Visiting any protected dashboard route while signed out redirects to `/login`.
- Submitting `PIGEON_AUTH_SECRET` via `/login` (`POST /api/auth/login`) sets a signed `pigeon_session` cookie (`HttpOnly`, `SameSite=Lax`, and `Secure` in production).
- Clicking **Sign out** (`POST /api/auth/logout`) clears the cookie immediately.
- Password login is automatically disabled when `PIGEON_AUTH_MODE=access` is active.

### Route Separation & Security Headers

| Path                                                       | Access Policy                                                | Notes                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `/ping/*`                                                  | **Public** (authorized by `ping_key` only)                   | Never requires Cloudflare Access or a session cookie in either mode.                                                             |
| `/api/health`                                              | **Public**                                                   | Returns service/database health without operator data.                                                                           |
| `/api/auth/session`, `/api/auth/login`, `/api/auth/logout` | **Auth surface**                                             | Session status, password login (`password` mode only), and cookie logout.                                                        |
| `/api/*` (all other endpoints)                             | **Protected**                                                | Returns `401` with `@pigeon/contract` `Unauthorized` JSON (`{ "_tag": "Unauthorized", "message": "..." }`) when unauthenticated. |
| `/login` and `/assets/*`                                   | **Public in `password` mode** (`/assets/*` always reachable) | Keeps login page assets loadable before sign-in.                                                                                 |
| `/` and other SPA routes                                   | **Protected**                                                | Redirects to `/login` in `password` mode; returns `401` in `access` mode when unauthenticated.                                   |

The Worker enforces same-origin checks on state-changing `/api/*` requests and attaches `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` (on HTML routes), `Cache-Control: no-store` (on API responses), and `Strict-Transport-Security` (in production).

## Database Schema & Migrations

D1 SQLite migrations live as forward-only numbered `.sql` files in [`migrations/`](./migrations) and are applied automatically by Alchemy during `pnpm dev` and `pnpm deploy`:

- `0001_initial.sql` — `_pigeon_meta` schema metadata table.
- `0002_core_schema.sql` — core domain tables (`checks`, `pings`, `channels`, `check_channels`, `notifications`) and indexes.
- `0003_nullable_test_notification_check_id.sql` — allows `notifications.check_id` to be `NULL` for channel-level `test` alerts (`POST /api/channels/:id/test`).

### Key Schema Conventions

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
- **Ping Retention Policy (`pings`)**:
  - **Body cap**: `pings.body` is capped at **10,240 bytes (10 KB UTF-8)** at the schema level.
  - **Global age cap**: the scheduled prune job deletes pings older than **30 days** in bounded batches via `idx_pings_received_at`.
  - **Per-check count cap**: the prune job retains at most the **latest 100 pings per check** via `idx_pings_check_received` (`check_id, received_at DESC, id DESC`), keeping high-frequency cron jobs well inside Cloudflare D1 Free Tier limits.

## Notification Channels

Pigeon delivers `down`, `fail`, `recovery`, and `test` alerts via **Cloudflare Email Sending** (zero external API keys) and **HTTP webhooks** (`generic`, `discord`, `slack`, `ntfy`), logging every attempt to the `notifications` table and deduplicating per-incident `down`/`recovery` alerts.

### Cloudflare Email Sending & Destination Verification

Pigeon binds Cloudflare Email Sending natively through Alchemy (`Cloudflare.Email.SendEmail` / `Cloudflare.Email.Send`) — no Resend, Postmark, or SMTP credentials required. Cloudflare Email Sending is free on the **Workers Free** plan (as of 24 Nov 2026) for verified destination addresses.

Before deploying to production:

1. Enable **Email Routing** on your Cloudflare zone and choose a sender address on that domain (`PIGEON_FROM_EMAIL`, e.g. `alerts@example.com`).
2. Add and verify each recipient email address under **Cloudflare Dashboard → Email → Email Routing → Destination addresses** (click the verification link Cloudflare sends to that inbox).
3. Set `PIGEON_ALERT_EMAIL` to your primary verified destination address (and optionally `PIGEON_PUBLIC_URL` or `PIGEON_DOMAIN` so alert emails include direct links to checks).
   - **Note:** Setting `PIGEON_ALERT_EMAIL` restricts the Worker's `send_email` binding to that single destination address; leave it unset at deploy time if you want to send to multiple verified destination addresses configured via `/api/channels`.

During local `pnpm dev` (`alchemy dev`), outbound emails are simulated locally as `.eml` files under `.alchemy/local/email` without requiring any Cloudflare credentials or verified addresses.

### Default Single-Owner Email Fallback

Checks are subscribed to channels via `check_channels`. For zero-friction single-owner self-hosting, if a check has **no linked channels** in `check_channels` and `PIGEON_ALERT_EMAIL` is set, Pigeon automatically creates and uses a `Default Email` channel (`chn_default_email`) pointing to `PIGEON_ALERT_EMAIL`. You can inspect, update, or disable this channel at any time via `/api/channels`.

### Webhooks & Presets

Create webhook channels via `POST /api/channels` (and verify delivery with `POST /api/channels/:id/test`). Treat webhook URLs and any custom `headers` as secrets — Pigeon never writes them to logs and redacts them from persisted delivery errors.

Example webhook URLs by preset:

| Preset    | Example URL                                                                     | Notes                                                                                                                        |
| --------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `discord` | `https://discord.com/api/webhooks/<webhook_id>/<webhook_token>`                 | Sends color-coded embeds with check status, last ping, deadline, and link.                                                   |
| `slack`   | `https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX` | Sends Incoming Webhook attachments with status fields and check link.                                                        |
| `ntfy`    | `https://ntfy.sh/<your-private-topic>`                                          | Sends plain text with `Title`, `Priority`, `Tags`, and `Click` headers; add `Authorization` in `headers` for private topics. |
| `generic` | `https://hooks.example.com/pigeon`                                              | Sends `POST` with `Content-Type: application/json` using the payload below.                                                  |

#### Generic JSON Webhook Payload

```json
{
  "service": "pigeon",
  "event": "down",
  "occurredAt": "2026-11-27T21:00:00.000Z",
  "message": "Check \"Nightly Backup\" missed its expected deadline and is now DOWN.",
  "check": {
    "id": "chk_01",
    "name": "Nightly Backup",
    "status": "down",
    "lastPingAt": "2026-11-26T21:00:00.000Z",
    "nextDeadlineAt": null,
    "url": "https://pigeon.example.com/checks/chk_01"
  },
  "incidentId": "inc_01",
  "exitCode": null,
  "pingSnippet": null
}
```

## Workspace Commands & Tooling

- **Linter**: [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) with [`@cloudflare/oxlint-config`](https://www.npmjs.com/package/@cloudflare/oxlint-config) and `tsrs` type-aware linting (`oxlint.config.ts`, run via `pnpm lint` / `pnpm lint:fix`).
- **Formatter**: [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) (`.oxfmtrc.json`, run via `pnpm format` / `pnpm format:check`).
- **TypeScript**: Shared strict config in `tsconfig.base.json`, checked across all packages via `pnpm typecheck`.
- **Testing**: Workspace-level [Vitest](https://vitest.dev/) (`vitest.config.ts`), run from the root with `pnpm test` or `pnpm test:watch`.
