# Pigeon

Self-hostable dead-man's-switch monitoring for backups and cron jobs on Cloudflare (Worker, D1, Cron, static assets, email). Built with TypeScript, Effect, Effect UI, and Alchemy. See `docs/architecture.md` and `docs/`.

## Layout

- `apps/api`: Cloudflare Worker API (Effect), auth, ping ingestion, and alert delivery.
- `apps/web`: Effect UI SPA dashboard (`http://localhost:5173` in dev).
- `packages/contract`: Shared API schemas and client types.
- `packages/core`: Domain logic, schedule/cron evaluation, and state machine.
- `migrations/`: Numbered D1 SQL migrations.

## Commands

- `pnpm check` runs format check, lint, typecheck, tests, and web build. Run it before committing.
- `pnpm test <path>` runs focused Vitest tests.
- `pnpm format` and `pnpm lint` run `oxfmt` and `oxlint`.
- `pnpm dev` runs the local Worker (`dev:api` reads `.env.local`, not `.env`) and Vite web server (`dev:web`, `http://localhost:5173`).
- `pnpm run deploy:prod` deploys via 1Password (`.env.op`). Do not run `deploy` or `destroy` unless explicitly asked.

## Verification

- Always run `pnpm check` before committing or opening a PR.
- For `apps/web` visual, layout, or loading-state changes, verify the rendered page in a real browser (desktop and mobile viewports, including initial page reload) against `pnpm dev` rather than relying on `pnpm check` alone.

## Conventions

- Prefer removing code over adding code when simplifying or fixing.
- Append new numbered files in `migrations/`; never edit an applied migration.
- Dashboard UI uses a departures-board aesthetic: keep monospace for split-flap tiles and code/cron readouts, Golos Text without extra `tracking-*` for UI copy, and follow the `ui-taste` skill to avoid generic SaaS/LLM styling.
- Update the matching page in `docs/` when behavior, schema, or auth changes.
- Commit messages and PR titles are plain imperative sentences, not conventional commits.
