// Loads `.env` (or `.env.local` during `alchemy dev`) into `process.env` before
// the stack modules are evaluated.
//
// `apps/api/src/index.ts` reads `PIGEON_DOMAIN`, `PIGEON_ALERT_EMAIL`, and
// `PIGEON_FROM_EMAIL` from `process.env` at import time to shape resources
// (custom domain, send_email binding). Alchemy only exposes the env file to the
// Worker's runtime config, so without this the deploy silently drops those
// settings. Variables already set in the shell take precedence.
//
// Import this module first in `alchemy.run.ts`: ES modules evaluate in import
// order, so it runs before the Worker module.
import { existsSync } from "node:fs";
import { join } from "node:path";

const localEnvPath = join(import.meta.dirname, ".env.local");
const prodEnvPath = join(import.meta.dirname, ".env");

const envPath = process.env.ALCHEMY_DEV && existsSync(localEnvPath) ? localEnvPath : prodEnvPath;

if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}
