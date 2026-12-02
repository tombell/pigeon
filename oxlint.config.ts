import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...(cloudflare.ignorePatterns ?? []),
    ".alchemy/**",
    "**/dist/**",
    "apps/web/src/lib/schemas.generated.ts",
  ],
  rules: {
    // Effect and Alchemy idioms rely on namespace imports (e.g. `import * as Effect from "effect/Effect"`).
    "import/no-namespace": "off",
  },
});
