# Architecture & monorepo

Pigeon is a pnpm monorepo. All Cloudflare infrastructure (Worker, D1 database and migrations, `* * * * *` Cron Trigger, static SPA assets, and Cloudflare Email Sending) is declared in TypeScript via `@alchemy.run/cloudflare` and [`alchemy.run.ts`](../alchemy.run.ts) — no `wrangler.jsonc`, `wrangler.toml`, or manually created D1 IDs.

## Layout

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

## Workspace commands & tooling

- **Linter**: [Oxlint](https://oxc.rs/docs/guide/usage/linter.html) with [`@cloudflare/oxlint-config`](https://www.npmjs.com/package/@cloudflare/oxlint-config) and `tsrs` type-aware linting (`oxlint.config.ts`, run via `pnpm lint` / `pnpm lint:fix`).
- **Formatter**: [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) (`.oxfmtrc.json`, run via `pnpm format` / `pnpm format:check`).
- **TypeScript**: Shared strict config in `tsconfig.base.json`, checked across all packages via `pnpm typecheck`.
- **Testing**: Workspace-level [Vitest](https://vitest.dev/) (`vitest.config.ts`), run from the root with `pnpm test` or `pnpm test:watch`.