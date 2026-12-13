// Loads `.env` (or `.env.local` during `alchemy dev`) into `process.env` before
// the stack modules are evaluated.
//
// The stack reads the custom domain and Access policies from `process.env`, and the
// Worker module reads the email settings at import time for its binding.
// Alchemy exposes the env file to the Worker's runtime config. Loading it here
// also makes it available during deployment. Shell variables take precedence.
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
