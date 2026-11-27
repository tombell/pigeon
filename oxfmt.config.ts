import { defineConfig } from "oxfmt";

export default defineConfig({
  sortImports: true,
  ignorePatterns: [".alchemy/**", "**/dist/**", "pnpm-lock.yaml"],
});
