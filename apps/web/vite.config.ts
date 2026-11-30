import preact from "@preact/preset-vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The Worker started by `alchemy dev` serves /api and /ping. Proxy them so the
// Vite dev server (with HMR) stays same-origin and session cookies keep working.
const workerUrl = process.env.PIGEON_DEV_WORKER_URL ?? "http://localhost:1337";
const workerOrigin = new URL(workerUrl).origin;
const devHostEnv = process.env.PIGEON_DEV_HOST;
const devHost =
  devHostEnv === "true" || devHostEnv === "1" ? true : devHostEnv ? devHostEnv : undefined;

export default defineConfig({
  plugins: [preact(), tailwindcss()],
  server: {
    host: devHost,
    allowedHosts: [".ts.net"],
    proxy: {
      "/api": {
        target: workerUrl,
        changeOrigin: true,
        headers: { origin: workerOrigin },
      },
      "/ping": {
        target: workerUrl,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
