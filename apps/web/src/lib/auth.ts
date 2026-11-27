import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const SessionResponseSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  mode: Schema.Literals(["access", "password", "misconfigured"]),
  email: Schema.optional(Schema.String),
});

export type SessionResponse = typeof SessionResponseSchema.Type;

const ErrorMessageSchema = Schema.Struct({
  message: Schema.optional(Schema.String),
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

export const fetchAuthSession = async (): Promise<SessionResponse> => {
  const response = await fetch("/api/auth/session", { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const raw: unknown = await response.json();
  return Schema.decodeUnknownSync(SessionResponseSchema)(raw);
};

export const submitPasswordLogin = async (
  password: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> => {
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      const raw: unknown = await response.json().catch(() => null);
      const decoded = Schema.decodeUnknownOption(ErrorMessageSchema)(raw);
      return {
        ok: false,
        message:
          Option.isSome(decoded) && decoded.value.message
            ? decoded.value.message
            : "Invalid password.",
      };
    }

    return { ok: true };
  } catch {
    return { ok: false, message: "Unable to reach the login endpoint." };
  }
};

export const logoutSession = async (): Promise<void> => {
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  window.location.assign("/login");
};
