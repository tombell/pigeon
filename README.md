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

## Workspace Commands & Tooling

- **Linter**: [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) with [`@cloudflare/oxlint-config`](https://www.npmjs.com/package/@cloudflare/oxlint-config) and `tsrs` type-aware linting (`oxlint.config.ts`, run via `pnpm lint` / `pnpm lint:fix`).
- **Formatter**: [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) (`.oxfmtrc.json`, run via `pnpm format` / `pnpm format:check`).
- **TypeScript**: Shared strict config in `tsconfig.base.json`, checked across all packages via `pnpm typecheck`.
- **Testing**: Workspace-level [Vitest](https://vitest.dev/) (`vitest.config.ts`), run from the root with `pnpm test` or `pnpm test:watch`.
