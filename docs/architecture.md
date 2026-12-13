# Architecture & monorepo

Pigeon is a pnpm monorepo. All Cloudflare infrastructure (Worker, D1 database and migrations, `* * * * *` Cron Trigger, static SPA assets, Cloudflare Email Sending, and Cloudflare Access applications) is declared in TypeScript via `@alchemy.run/cloudflare` and [`alchemy.run.ts`](../alchemy.run.ts) — no `wrangler.jsonc`, `wrangler.toml`, or manually created D1 IDs.

## Layout

```
apps/
  api/          # Effect Worker: HttpApi, /ping/*, scheduled handler, Alchemy resource bindings
  web/          # Effect UI SPA: components, queries and typed routes, Tailwind CSS, Vite build
packages/
  contract/     # Shared Effect Schema + HttpApi definition + typed HttpApiClient (@pigeon/contract)
  core/         # Pure scheduling, state-machine, and notification logic (@pigeon/core)
migrations/     # Forward-only D1 SQL migrations applied automatically by Alchemy
alchemy.run.ts  # Alchemy stack entrypoint (single command dev & deploy)
```

## Local development

`pnpm dev` runs two processes in parallel, with configuration loaded from `.env.local` and no Cloudflare credentials required:

- `dev:api` (`alchemy dev`) boots the Effect Worker locally on `workerd` at `http://localhost:1337`:
  - Creates a local D1 SQLite database and applies migrations from `./migrations`
  - Serves the built SPA from `apps/web/dist` with `/api/*` and `/ping/*` routed Worker-first
  - Registers the `* * * * *` Cron Trigger listener
  - Simulates outbound emails from `Cloudflare.Email.Send` as `.eml` files under `.alchemy/local/email`
  - Uses local Alchemy state instead of the Cloudflare state store
- `dev:web` runs the Vite dev server at `http://localhost:5173` with hot module reloading, proxying `/api/*` and `/ping/*` to the Worker. Set `PIGEON_DEV_WORKER_URL` if the Worker runs on another port.

[`load-env.ts`](../load-env.ts) loads `.env.local` during `alchemy dev` and `.env` otherwise, before the stack modules are evaluated, because `alchemy.run.ts` reads the custom domain and Access configuration from `process.env` and `apps/api/src/index.ts` reads email settings at import time to shape resources. Variables already set in the shell take precedence.

## Web dashboard (`apps/web`)

The operator UI is an [Effect UI](https://effect.website/) SPA (`effect/ui`) built with Vite and Tailwind CSS. Each page and stateful widget is a component with Schema-typed props, model and messages; side effects run as Commands. API data loads through Effect UI queries backed by the typed `HttpApiClient` from `@pigeon/contract`, so the dashboard and the Worker share one set of Schemas. Routes are typed with `Route.union` in `src/routes.ts`. Pages and components are tested with Effect UI `Scene` tests (`*.scene.test.ts`).

## Workspace commands & tooling

- **Linter**: [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) with [`@cloudflare/oxlint-config`](https://www.npmjs.com/package/@cloudflare/oxlint-config) and `tsrs` type-aware linting (`oxlint.config.ts`, run via `pnpm lint` / `pnpm lint --fix`).
- **Formatter**: [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) (`oxfmt.config.ts`, run via `pnpm format` / `pnpm format --check`).
- **TypeScript**: Shared strict config in `tsconfig.base.json`, checked across all packages via `pnpm typecheck`.
- **Testing**: Workspace-level [Vitest](https://vitest.dev/) (`vitest.config.ts`), run from the root with `pnpm test` or `pnpm exec vitest`.
- **All checks**: `pnpm check` runs format check, lint, typecheck, tests, and build (the same steps as CI).
