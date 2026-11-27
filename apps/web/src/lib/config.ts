/**
 * Runtime and build-time configuration for the Pigeon dashboard SPA.
 *
 * Public URLs (used for copyable `/ping/:key` curl, crontab, and systemd snippets)
 * and API base URLs are resolved in priority order without hardcoding any hostname:
 *
 * 1. Build-time Vite environment variables:
 *    - `VITE_PIGEON_PUBLIC_URL`: Public base URL shown in ping snippets (e.g. `https://pigeon.example.com`).
 *    - `VITE_PIGEON_API_BASE_URL`: Optional API origin override for standalone Vite dev.
 * 2. Runtime browser origin (`window.location.origin`), which works automatically when
 *    the SPA is served from the Alchemy-managed Cloudflare Worker alongside `/api` and `/ping`.
 */

const normalizeBaseUrl = (value: string | undefined): string | null => {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.replace(/\/+$/, "");
};

export const getApiBaseUrl = (fallbackOrigin?: string): string => {
  const configured = normalizeBaseUrl(import.meta.env.VITE_PIGEON_API_BASE_URL);
  if (configured) {
    return configured;
  }
  if (fallbackOrigin) {
    return fallbackOrigin.replace(/\/+$/, "");
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  return "http://localhost:8787";
};

export const getPublicBaseUrl = (fallbackOrigin?: string): string => {
  const configured = normalizeBaseUrl(import.meta.env.VITE_PIGEON_PUBLIC_URL);
  if (configured) {
    return configured;
  }
  return getApiBaseUrl(fallbackOrigin);
};
