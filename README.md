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

### 2. Local development (`alchemy dev`)

Build the frontend assets once (or run Vite in watch mode in another terminal) and start Alchemy's local dev loop:

```bash
pnpm build
pnpm dev
```

`pnpm dev` (`alchemy dev`) runs locally with zero Cloudflare credentials:

- Boots the Effect Worker locally on `workerd`
- Creates a local D1 SQLite database and applies migrations from `./migrations`
- Serves the React + Tailwind SPA from `apps/web/dist` with `/api/*` and `/ping/*` routed Worker-first
- Registers the `* * * * *` Cron Trigger listener
- Simulates outbound emails from `Cloudflare.Email.Send` as `.eml` files under `.alchemy/local/email`

### 3. One-command deploy

Authenticate with Cloudflare either via `pnpm exec alchemy login` or by setting `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in `.env`, configure `PIGEON_ALERT_EMAIL`, `PIGEON_FROM_EMAIL`, `PIGEON_AUTH_SECRET` (and optionally `PIGEON_DOMAIN`), then deploy:

```bash
pnpm deploy
```

`pnpm deploy` builds `apps/web` and runs `alchemy deploy`, provisioning the D1 database, applying `./migrations`, uploading static assets, binding Cloudflare Email Sending, and registering the Cron Trigger automatically.

To tear down the stack:

```bash
pnpm destroy
```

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
