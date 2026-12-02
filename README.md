<p align="center">
    <img src="docs/pigeon.png" alt="Pigeon" width="600">
</p>

# Pigeon

Self-hostable dead-man's-switch monitoring for backups and cron jobs. Create checks with expected schedules, ping when jobs succeed or fail, and get alerted when something stops checking in.

Pigeon runs on the [Cloudflare Free Tier](https://developers.cloudflare.com/workers/platform/pricing/) (Worker, D1, Cron, static assets, and email). The API uses [Effect](https://effect.website/); the dashboard is a [Preact](https://preactjs.com/) SPA. Everything is provisioned from TypeScript via [Alchemy](https://alchemy.run/).

- Web dashboard to manage checks, view run history, and configure alert channels
- Unauthenticated **ping URLs** for scripts and cron (secured by unlisted keys, not login)
- **Period** or **cron** schedules with configurable grace periods
- **Email** (Cloudflare Email Sending) and **webhook** alerts (Discord, Slack, ntfy, generic JSON)
- **Cloudflare Access** or a simple **shared-secret** login for the dashboard

Implementation detail (schema, state machine, security headers, monorepo layout) lives in [docs/](./docs/).

## Quickstart

### Prerequisites

- Node.js `>= 22`
- pnpm `12+`
- A Cloudflare account (only needed for `deploy`, not for local `dev`)

### Clone and install

```bash
git clone https://github.com/tombell/pigeon.git
cd pigeon
pnpm install
cp .env.example .env
```

### Local development

```bash
pnpm dev
```

`pnpm dev` runs two processes in parallel with **no Cloudflare credentials**:

- `dev:api` (`alchemy dev`) boots the Effect Worker locally on `workerd` at `http://localhost:1337`
  - Creates a local D1 SQLite database and applies migrations from `./migrations`
  - Serves the built SPA from `apps/web/dist` with `/api/*` and `/ping/*` routed Worker-first
  - Registers the `* * * * *` Cron Trigger listener
  - Simulates outbound emails from `Cloudflare.Email.Send` as `.eml` files under `.alchemy/local/email`
- `dev:web` runs the Vite dev server at `http://localhost:5173` with hot module reloading, proxying `/api/*` and `/ping/*` to the Worker. Set `PIGEON_DEV_WORKER_URL` if the Worker runs on another port.

Open `http://localhost:5173` while working on the dashboard. Create a check and copy its ping URL into a script.

### Deploy

Alchemy provisions the Worker, D1 database, migrations, static assets, email binding, cron trigger, and (when `PIGEON_DOMAIN` is set) the custom domain and its DNS record. A few things must exist in your Cloudflare account first:

1. **A zone** (a domain on Cloudflare) if you want email alerts, a custom hostname, or Cloudflare Access. Without one, Pigeon deploys to `*.workers.dev` and you should use password auth and webhook alerts.
2. **Email Routing** enabled on that zone, with each alert inbox verified as a destination address. See [Email](#email-cloudflare-email-sending).
3. **Access applications** for the dashboard and a `/ping/*` bypass, if you use `PIGEON_AUTH_MODE=access`. See [Cloudflare Access](#cloudflare-access-recommended).

Then fill in `.env`. A typical production setup:

```bash
PIGEON_DOMAIN=pigeon.example.com
PIGEON_FROM_EMAIL=alerts@example.com
PIGEON_ALERT_EMAIL=you@example.com

PIGEON_AUTH_MODE=access
PIGEON_ACCESS_TEAM_DOMAIN=myteam.cloudflareaccess.com
PIGEON_ACCESS_AUD=<application-aud-tag>
PIGEON_ACCESS_ALLOWED_EMAILS=you@example.com

ALCHEMY_STAGE=prod
```

Set `ALCHEMY_STAGE` so every deploy targets the same stage; it otherwise defaults to your local username. `alchemy.run.ts` loads `.env` before evaluating the stack, and variables already set in your shell take precedence.

Sign in with `pnpm exec alchemy login`, or set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in `.env`, then:

```bash
pnpm run deploy
```

This builds the web app and runs `alchemy deploy`, which shows the plan and asks for approval. In a non-interactive shell (CI, scripts), pass `--yes`: `pnpm run deploy -- --yes`.

#### Deploying with 1Password

Instead of keeping production values in `.env`, you can store them in 1Password and resolve them at deploy time with the [1Password CLI](https://developer.1password.com/docs/cli/). `.env.op` holds `op://` secret references (no secret values), so it is committed.

1. Create a **Secure Note** item named `Cloudflare` in a `Pigeon` vault, with a custom field for each reference in `.env.op` (`domain`, `alert-email`, `from-email`, `access-team-domain`, `access-aud`, `allowed-emails`). Use the password field type for sensitive values. Edit `.env.op` if your vault, item, or field names differ.
2. Delete `.env`, or variables missing from `.env.op` will still be read from it.
3. Deploy:

```bash
pnpm run deploy:prod
```

This runs `op run --no-masking --env-file .env.op -- pnpm run deploy`, which injects the resolved values into the deploy process only. `--no-masking` keeps the terminal interactive so Alchemy can ask for plan approval; with masking on, `op run` pipes the output and the deploy refuses to prompt. To use an API token instead of `alchemy login`, add `account-id` and `api-token` fields and uncomment the `CLOUDFLARE_*` lines in `.env.op`.

After deploying, check that:

- The dashboard URL redirects to your Access login (or `/login` in password mode).
- `curl https://pigeon.example.com/ping/<PING_KEY>` succeeds without authentication.
- **Test** on an email or webhook channel delivers an alert.

Teardown:

```bash
pnpm destroy
```

## Environment variables

| Variable                                         | Purpose                                                                                                         |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `PIGEON_ALERT_EMAIL`                             | Primary verified destination for alerts; also seeds a default email channel when checks have no channels linked |
| `PIGEON_FROM_EMAIL`                              | Sender address on your Cloudflare zone (e.g. `alerts@example.com`)                                              |
| `PIGEON_ISSUE_EMAIL`                             | Where Cloudflare emails Workers Issues for the Pigeon Worker itself; defaults to `PIGEON_ALERT_EMAIL`           |
| `PIGEON_PUBLIC_URL` or `PIGEON_DOMAIN`           | Public base URL used in alert links                                                                             |
| `PIGEON_AUTH_MODE`                               | `access` (recommended) or `password`                                                                            |
| `PIGEON_ACCESS_TEAM_DOMAIN`, `PIGEON_ACCESS_AUD` | Required when `PIGEON_AUTH_MODE=access`                                                                         |
| `PIGEON_AUTH_SECRET`                             | Required when `PIGEON_AUTH_MODE=password` (`openssl rand -hex 32`)                                              |

See `.env.example` for the full list.

## Monitoring with pings

Each check has a secret **ping key**. Hit these routes on your deployment (GET or POST); unknown keys return `404`.

Replace `https://pigeon.example.com` and `<PING_KEY>` with your URL and key from the dashboard.

| Route                  | Meaning                                                                   |
| ---------------------- | ------------------------------------------------------------------------- |
| `/ping/:key`           | **Success** — job is up; next deadline is scheduled                       |
| `/ping/:key/start`     | **Start** — opens a run so the next success/fail ping can record duration |
| `/ping/:key/fail`      | **Fail** — job is down; sends a fail alert                                |
| `/ping/:key/:exitCode` | **Exit code** (`0`–`255`) — `0` = success, non-zero = fail                |

```bash
# Success
curl -fsS -m 10 --retry 3 "https://pigeon.example.com/ping/<PING_KEY>"

# Success with log snippet (POST body truncated to 10 KB)
curl -fsS -m 10 --retry 3 --data-raw "Backup finished: 1.4 GB uploaded" \
  "https://pigeon.example.com/ping/<PING_KEY>"

# Start (duration tracking)
curl -fsS -m 10 --retry 3 -X POST "https://pigeon.example.com/ping/<PING_KEY>/start"

# Explicit failure
curl -fsS -m 10 --retry 3 --data-raw "pg_dump exited with error" \
  "https://pigeon.example.com/ping/<PING_KEY>/fail"

# Exit code from a shell script
/usr/local/bin/nightly-backup.sh
EXIT_CODE=$?
curl -fsS -m 10 --retry 3 -X POST "https://pigeon.example.com/ping/<PING_KEY>/${EXIT_CODE}"
```

Paused checks still accept pings (for diagnostics) but do not change state or send alerts.

More on state transitions and Workers limits: [docs/ping-ingestion.md](./docs/ping-ingestion.md).

## Securing the dashboard

Ping URLs stay **public** (key-only auth). The dashboard and `/api/*` require an operator session.

### Cloudflare Access (recommended)

[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) is free for up to 50 users.

1. **Zero Trust → Access → Applications → Add → Self-hosted** for your Pigeon hostname (dashboard + `/api/*`).
2. Add an **Allow** policy for your identity (email or IdP).
3. **Bypass `/ping/*`**: add a path Bypass for `your-host/ping/*` so scripts need no Access JWT. Optionally bypass `/api/health` for external probes.
4. Set in `.env`:

```bash
PIGEON_AUTH_MODE=access
PIGEON_ACCESS_TEAM_DOMAIN=myteam.cloudflareaccess.com
PIGEON_ACCESS_AUD=<your-application-aud-tag>
```

### Password mode (local dev or simple deploys)

```bash
PIGEON_AUTH_MODE=password
PIGEON_AUTH_SECRET=<output of openssl rand -hex 32>
```

Sign in at `/login`; the Worker sets an `HttpOnly` session cookie. Password login is disabled when `access` mode is active.

Route matrix and headers: [docs/authentication.md](./docs/authentication.md).

## Alerts

### Email (Cloudflare Email Sending)

No third-party SMTP or API keys. Before production:

1. Enable **Email Routing** on your zone and pick `PIGEON_FROM_EMAIL`.
2. **Email → Destination addresses** — verify each inbox that should receive alerts.
3. Set `PIGEON_ALERT_EMAIL` (or manage destinations via **Channels** in the UI).

Unset `PIGEON_ALERT_EMAIL` at deploy time if you want the Worker send binding to allow multiple verified destinations configured only through channels.

### Webhooks

Create channels in the dashboard or via `/api/channels`. Presets: **Discord**, **Slack**, **ntfy**, and **generic** JSON. Use **Test** on a channel to verify delivery.

Webhook URLs and custom headers are secrets; treat them like passwords.

Presets and generic payload shape: [docs/notifications.md](./docs/notifications.md).

## Contributing

Monorepo layout, migrations, and developer commands: [docs/architecture.md](./docs/architecture.md) and [docs/database.md](./docs/database.md).

```bash
pnpm lint
pnpm typecheck
pnpm test
```
