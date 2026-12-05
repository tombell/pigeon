import tailwindcss from "@tailwindcss/vite";
import type { ServerOptions } from "vite";
import { defineConfig } from "vite";

// The Worker started by `alchemy dev` serves /api and /ping. Proxy them so the
// Vite dev server (with HMR) stays same-origin and session cookies keep working.
const workerUrl = process.env.PIGEON_DEV_WORKER_URL ?? "http://localhost:1337";
const workerOrigin = new URL(workerUrl).origin;
const devHostEnv = process.env.PIGEON_DEV_HOST;
const devHost =
  devHostEnv === "true" || devHostEnv === "1" ? true : devHostEnv ? devHostEnv : undefined;

const server: ServerOptions = {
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
};
if (devHost !== undefined) {
  server.host = devHost;
}

export default defineConfig({
  plugins: [tailwindcss()],
  server,
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
