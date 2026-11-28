import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The Worker started by `alchemy dev` serves /api and /ping. Proxy them so the
// Vite dev server (with HMR) stays same-origin and session cookies keep working.
const workerUrl = process.env.PIGEON_DEV_WORKER_URL ?? "http://localhost:1337";

export default defineConfig({
  plugins: [preact(), tailwindcss()],
  server: {
    proxy: {
      "/api": workerUrl,
      "/ping": workerUrl,
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
