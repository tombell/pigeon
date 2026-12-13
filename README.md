<p align="center">
    <img src="docs/pigeon.png" alt="Pigeon" width="600">
</p>

# Pigeon

Self-hostable dead-man's-switch monitoring for backups and cron jobs. Create checks with expected schedules, ping when jobs succeed or fail, and get alerted when something stops checking in.

Pigeon runs on the [Cloudflare Free Tier](https://developers.cloudflare.com/workers/platform/pricing/) (Worker, D1, Cron, static assets, and email). The API uses [Effect](https://effect.website/); the dashboard is an [Effect UI](https://effect.website/) SPA. Everything is provisioned from TypeScript via [Alchemy](https://alchemy.run/).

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
cp .env.example .env.local
```

### Local development

```bash
pnpm dev
```

This runs the Worker and dashboard locally with **no Cloudflare credentials**, reading configuration from `.env.local`. Open `http://localhost:5173`, create a check, and copy its ping URL into a script. Alert emails are written as `.eml` files under `.alchemy/local/email` instead of being sent.

How the local stack fits together: [docs/architecture.md](./docs/architecture.md#local-development).

### Deploy

Alchemy provisions the Worker, D1 database, migrations, static assets, email binding, cron trigger, and (when `PIGEON_DOMAIN` is set) the custom domain, its DNS record, and Cloudflare Access applications. A few things must exist in your Cloudflare account first:

1. **A zone** (a domain on Cloudflare) if you want email alerts, a custom hostname, or Cloudflare Access. Without one, Pigeon deploys to `*.workers.dev` and you should use password auth and webhook alerts.
2. **Email Routing** enabled on that zone, with each alert inbox verified as a destination address. See [Email](#email-cloudflare-email-sending).
3. **Cloudflare Zero Trust** enabled on your account (with a team domain and login method) if you use `PIGEON_AUTH_MODE=access`. Alchemy manages the dashboard Access application and optionally the `/ping/*` static-IP application. See [Cloudflare Access](#cloudflare-access-recommended).

Then copy `.env.example` to `.env` and fill it in. A typical production setup:

```bash
PIGEON_DOMAIN=pigeon.example.com
PIGEON_FROM_EMAIL=alerts@example.com
PIGEON_ALERT_EMAIL=you@example.com

PIGEON_AUTH_MODE=access
PIGEON_ACCESS_TEAM_DOMAIN=myteam.cloudflareaccess.com
PIGEON_ACCESS_ALLOWED_EMAILS=you@example.com

ALCHEMY_STAGE=prod
```

Set `ALCHEMY_STAGE` so every deploy targets the same stage; it otherwise defaults to your local username. Variables already set in your shell take precedence over `.env`.

Sign in with `pnpm exec alchemy login`, or set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in `.env`, then:

```bash
pnpm run deploy
```

This builds the web app and runs `alchemy deploy`, which shows the plan and asks for approval. In a non-interactive shell (CI, scripts), pass `--yes`: `pnpm run deploy -- --yes`.

#### Deploying with 1Password

Instead of keeping production values in `.env`, you can store them in 1Password and resolve them at deploy time with the [1Password CLI](https://developer.1password.com/docs/cli/). `.env.op` holds `op://` secret references (no secret values), so it is committed.

1. Create a **Secure Note** item named `Cloudflare` in a `Pigeon` vault, with a custom field for each reference in `.env.op` (`domain`, `alert-email`, `from-email`, `access-team-domain`, `allowed-emails`, plus `access-app-id` if adopting an existing dashboard Access app). Use the password field type for sensitive values. Edit `.env.op` if your vault, item, or field names differ.
2. Delete `.env`, or variables missing from `.env.op` will still be read from it.
3. Deploy:

```bash
pnpm run deploy:prod
```

This resolves the references and runs `pnpm run deploy` with them. To use an API token instead of `alchemy login`, add `account-id` and `api-token` fields and uncomment the `CLOUDFLARE_*` lines in `.env.op`.

After deploying, check that:

- The dashboard URL redirects to your Access login (or `/login` in password mode).
- A ping to a disposable check succeeds from the sending host. With an IP restriction, repeat from a different network (such as mobile data) and confirm Cloudflare denies it and only the first ping appears in the check history.
- **Test** on an email or webhook channel delivers an alert.

Teardown:

```bash
pnpm destroy
```

## Environment variables

| Variable                                                    | Purpose                                                                                                            |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `PIGEON_ALERT_EMAIL`                                        | Primary verified destination for alerts; also seeds a default email channel when checks have no channels linked    |
| `PIGEON_FROM_EMAIL`                                         | Sender address on your Cloudflare zone (e.g. `alerts@example.com`)                                                 |
| `PIGEON_ISSUE_EMAIL`                                        | Where Cloudflare emails Workers Issues for the Pigeon Worker itself; defaults to `PIGEON_ALERT_EMAIL`              |
| `PIGEON_PUBLIC_URL` or `PIGEON_DOMAIN`                      | Public base URL used in alert links                                                                                |
| `PIGEON_PING_ALLOWED_IP`                                    | Optional comma-separated public IPv4 or IPv6 addresses allowed to ping the custom domain                           |
| `PIGEON_PING_ACCESS_APP_ID`                                 | Existing `/ping/*` Access application ID for Alchemy to adopt                                                      |
| `PIGEON_AUTH_MODE`                                          | `access` (recommended) or `password`                                                                               |
| `PIGEON_ACCESS_TEAM_DOMAIN`, `PIGEON_ACCESS_ALLOWED_EMAILS` | Required when `PIGEON_AUTH_MODE=access`; Alchemy provisions the dashboard Access application and binds its AUD tag |
| `PIGEON_ACCESS_APP_ID`                                      | Existing dashboard Access application ID for Alchemy to adopt                                                      |
| `PIGEON_AUTH_SECRET`                                        | Required when `PIGEON_AUTH_MODE=password` (`openssl rand -hex 32`)                                                 |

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

Ping URLs use a per-check key and can also require a specific source IP. The dashboard and protected API routes require an operator session.

### Cloudflare Access (recommended)

[Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) is free for up to 50 users.

1. Set in `.env` (or 1Password via `.env.op`):

```bash
PIGEON_DOMAIN=pigeon.example.com
PIGEON_AUTH_MODE=access
PIGEON_ACCESS_TEAM_DOMAIN=myteam.cloudflareaccess.com
PIGEON_ACCESS_ALLOWED_EMAILS=you@example.com
```

2. Deploy with credentials that can edit Access applications and policies. Alchemy creates a self-hosted `Pigeon` Access application on `PIGEON_DOMAIN` with an **Allow** policy for `PIGEON_ACCESS_ALLOWED_EMAILS`, wires its AUD tag directly into the Worker's `PIGEON_ACCESS_AUD` binding, applies the Access application before publishing the Worker, and disables the Worker's `workers.dev` and version-preview URLs. Local development skips the Access application.
3. Configure [static-IP ping access](#restrict-pings-to-static-ips), or add a Bypass policy on a separate application for `<PIGEON_DOMAIN>/ping/*` to accept pings from any IP. Optionally bypass `/api/health` for external probes.

If you already have a dashboard Access application for `PIGEON_DOMAIN`, set `PIGEON_ACCESS_APP_ID` to **that application's ID** before the first deploy. Find it under **Zero Trust → Access controls → Applications**. Alchemy takes ownership of the application — keeping its AUD tag — and replaces its policies with the `PIGEON_ACCESS_ALLOWED_EMAILS` allowlist. For 1Password deploys, add an `access-app-id` field to `Pigeon/Cloudflare` and uncomment `PIGEON_ACCESS_APP_ID` in `.env.op` (you no longer need `access-aud`). For a new application, omit the ID.

### Restrict pings to static IPs

Set `PIGEON_DOMAIN` and `PIGEON_PING_ALLOWED_IP` in your deploy environment. Use the public addresses Cloudflare sees from your scripts. A single address works, or you can mix IPv4 and IPv6 in a comma-separated list such as `203.0.113.42,2001:db8::42`. Alchemy creates one Service Auth policy on `<PIGEON_DOMAIN>/ping/*` that accepts pings from any listed address and disables the Worker's `workers.dev` and version-preview URLs. This works with either dashboard authentication mode. Local development skips the policy.

If you already have a dedicated Access application for `/ping/*`, set `PIGEON_PING_ACCESS_APP_ID` to **that application's ID** before the first deploy. Find it under **Zero Trust → Access controls → Applications**. The dashboard application has a separate ID and audience tag. Alchemy takes ownership of the ping application and replaces its policies, including any existing bypass. For a new application, omit the ID.

For 1Password deploys, add the `ping-allowed-ip` field and, when adopting an application, `ping-access-app-id` to the `Pigeon/Cloudflare` item. Uncomment the corresponding references in `.env.op`. Deploy with credentials that can edit Access applications and policies. Keep these settings on subsequent deploys. To add or remove addresses, update the list and redeploy. Changing the IP list can also redeploy the Worker. Alchemy applies the ping policy before publishing the Worker. Removing both settings and deploying removes the managed ping application.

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

If `PIGEON_ALERT_EMAIL` is set, email alerts can only go to that address. Leave it unset to send to several verified addresses set up as channels.

### Webhooks

Create channels in the dashboard or via `/api/channels`. Presets: **Discord**, **Slack**, **ntfy**, and **generic** JSON. Use **Test** on a channel to verify delivery.

Webhook URLs and custom headers are secrets; treat them like passwords.

Presets and generic payload shape: [docs/notifications.md](./docs/notifications.md).

## Contributing

Monorepo layout, local development, migrations, and developer commands: [docs/architecture.md](./docs/architecture.md) and [docs/database.md](./docs/database.md). Run `pnpm check` before opening a pull request.
