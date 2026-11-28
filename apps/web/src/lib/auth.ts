import * as z from "zod/mini";

import { getApiBaseUrl } from "./config.ts";

export const SessionResponseSchema = z.object({
  authenticated: z.boolean(),
  mode: z.enum(["access", "password", "misconfigured"]),
  email: z.optional(z.string()),
});

export type SessionResponse = z.infer<typeof SessionResponseSchema>;

const ErrorMessageSchema = z.object({
  message: z.optional(z.string()),
});

export type SessionState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly data: SessionResponse }
  | { readonly kind: "error"; readonly message: string };

export const getSafeNextPath = (search: string = window.location.search): string => {
  const params = new URLSearchParams(search);
  const raw = params.get("next")?.trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.charCodeAt(1) === 92) {
    return "/";
  }
  return raw;
};

export const buildLoginRedirectUrl = (pathname: string, search: string): string => {
  if (pathname === "/login" || pathname === "/login/") {
    return "/login";
  }
  const target = `${pathname}${search}`;
  if (target === "/" || target === "") {
    return "/login";
  }
  return `/login?next=${encodeURIComponent(target)}`;
};

const buildAuthUrl = (path: string, baseUrl: string = getApiBaseUrl()): string =>
  `${baseUrl.replace(/\/+$/, "")}${path}`;

export const fetchAuthSession = async (
  baseUrl: string = getApiBaseUrl(),
): Promise<SessionResponse> => {
  const response = await fetch(buildAuthUrl("/api/auth/session", baseUrl), {
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const raw: unknown = await response.json();
  return z.parse(SessionResponseSchema, raw);
};

export const submitPasswordLogin = async (
  password: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> => {
  try {
    const response = await fetch(buildAuthUrl("/api/auth/login", baseUrl), {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      const raw: unknown = await response.json().catch(() => null);
      const decoded = z.safeParse(ErrorMessageSchema, raw);
      return {
        ok: false,
        message:
          decoded.success && decoded.data.message ? decoded.data.message : "Invalid password.",
      };
    }

    return { ok: true };
  } catch {
    return { ok: false, message: "Unable to reach the login endpoint." };
  }
};

export const logoutSession = async (baseUrl: string = getApiBaseUrl()): Promise<void> => {
  await fetch(buildAuthUrl("/api/auth/logout", baseUrl), {
    method: "POST",
    credentials: "same-origin",
  });
  window.location.assign("/login");
};
