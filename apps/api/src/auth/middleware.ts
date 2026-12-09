import type { AuthSession, LogoutResponse } from "@pigeon/contract";
import { LoginPayload, Unauthorized } from "@pigeon/contract";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { AccessPrincipal } from "./access.ts";
import { createAccessJwtVerifier } from "./access.ts";
import type {
  AccessAuthConfig,
  AuthConfig,
  MisconfiguredAuthConfig,
  PasswordAuthConfig,
} from "./config.ts";
import { DEFAULT_SESSION_COOKIE_NAME, DEFAULT_SESSION_TTL_SECONDS } from "./config.ts";
import type { PasswordPrincipal, SessionTokenSigner } from "./session.ts";
import { createSessionTokenSigner, verifyPassword } from "./session.ts";

export type AuthPrincipal = AccessPrincipal | PasswordPrincipal;

export type AuthCheckResult =
  | { readonly ok: true; readonly principal: AuthPrincipal }
  | { readonly ok: false; readonly reason: string };

export type RouteKind =
  | "public-ping"
  | "public-health"
  | "auth-endpoint"
  | "protected-api"
  | "login-page"
  | "static-asset"
  | "protected-dashboard";

export interface AssetsFetcher {
  readonly fetch: (request: Request) => Promise<Response>;
}

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

export const parseRequestUrl = (req: HttpServerRequest.HttpServerRequest): URL => {
  const host = req.headers.host;
  const proto = req.headers["x-forwarded-proto"] ?? req.protocol ?? "http";
  const base = host ? `${proto}://${host}` : "http://localhost";
  try {
    return new URL(req.originalUrl || req.url, base);
  } catch {
    return new URL(req.url, "http://localhost");
  }
};

/**
 * Classifies an incoming pathname into its security boundary.
 */
export const classifyPath = (pathname: string): RouteKind => {
  if (pathname === "/ping" || pathname.startsWith("/ping/")) {
    return "public-ping";
  }
  if (pathname === "/api/health") {
    return "public-health";
  }
  if (
    pathname === "/api/auth/session" ||
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/logout"
  ) {
    return "auth-endpoint";
  }
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return "protected-api";
  }
  if (pathname === "/login" || pathname === "/login/") {
    return "login-page";
  }
  if (
    pathname.startsWith("/assets/") ||
    pathname === "/favicon.ico" ||
    pathname === "/favicon.svg" ||
    pathname === "/pigeon-icon.png" ||
    pathname === "/robots.txt"
  ) {
    return "static-asset";
  }
  return "protected-dashboard";
};

/**
 * Sanitizes a post-login redirect target so open redirects to external hosts
 * or protocol-relative URLs are impossible.
 */
export const sanitizeNextPath = (raw: string | null | undefined): string => {
  if (!raw) {
    return "/";
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\")
  ) {
    return "/";
  }
  return trimmed;
};

const isSameOriginAllowed = (req: HttpServerRequest.HttpServerRequest, url: URL): boolean => {
  const originHeader = req.headers.origin;
  if (!originHeader) {
    return true;
  }
  try {
    return new URL(originHeader).origin === url.origin;
  } catch {
    return false;
  }
};

export const applySecurityHeaders = (
  response: HttpServerResponse.HttpServerResponse,
  options: { readonly isDev: boolean; readonly routeKind: RouteKind },
): HttpServerResponse.HttpServerResponse => {
  let next = response.pipe(
    HttpServerResponse.setHeader("x-content-type-options", "nosniff"),
    HttpServerResponse.setHeader("x-frame-options", "DENY"),
    HttpServerResponse.setHeader(
      "referrer-policy",
      options.routeKind === "public-ping" ? "no-referrer" : "same-origin",
    ),
    HttpServerResponse.setHeader("permissions-policy", "camera=(), microphone=(), geolocation=()"),
  );

  if (!options.isDev) {
    next = HttpServerResponse.setHeader(
      next,
      "strict-transport-security",
      "max-age=31536000; includeSubDomains",
    );
  }

  if (
    options.routeKind === "public-ping" ||
    options.routeKind === "protected-api" ||
    options.routeKind === "auth-endpoint" ||
    options.routeKind === "public-health"
  ) {
    next = HttpServerResponse.setHeader(next, "cache-control", "no-store");
  }

  if (options.routeKind === "protected-dashboard" || options.routeKind === "login-page") {
    next = HttpServerResponse.setHeader(next, "content-security-policy", CONTENT_SECURITY_POLICY);
  }

  return next;
};

const unauthorizedResponse = (
  message: string,
  options: { readonly isDev: boolean; readonly routeKind: RouteKind },
): HttpServerResponse.HttpServerResponse => {
  const error = new Unauthorized({ message });
  const response = HttpServerResponse.jsonUnsafe(
    { _tag: error._tag, message: error.message },
    { status: 401 },
  ).pipe(HttpServerResponse.setHeader("cache-control", "no-store"));

  return applySecurityHeaders(response, options);
};

const redirectToLoginResponse = (
  url: URL,
  options: { readonly isDev: boolean; readonly routeKind: RouteKind },
): HttpServerResponse.HttpServerResponse => {
  const target = `${url.pathname}${url.search}`;
  const location =
    target === "/" || target === "" ? "/login" : `/login?next=${encodeURIComponent(target)}`;

  const response = HttpServerResponse.empty({ status: 302 }).pipe(
    HttpServerResponse.setHeader("location", location),
    HttpServerResponse.setHeader("cache-control", "no-store"),
  );
  return applySecurityHeaders(response, options);
};

interface AuthRuntimeBase {
  readonly cookieName: string;
  readonly authenticate: (
    req: HttpServerRequest.HttpServerRequest,
    nowMs?: number,
  ) => Promise<AuthCheckResult>;
}

export type AuthRuntime =
  | (AuthRuntimeBase & {
      readonly mode: "password";
      readonly config: PasswordAuthConfig;
      readonly sessionSigner: SessionTokenSigner;
    })
  | (AuthRuntimeBase & {
      readonly mode: "access" | "misconfigured";
      readonly config: AccessAuthConfig | MisconfiguredAuthConfig;
      readonly sessionSigner: null;
    });

export const createAuthRuntime = (config: AuthConfig): AuthRuntime => {
  if (config.mode === "misconfigured") {
    return {
      mode: "misconfigured",
      config,
      cookieName: DEFAULT_SESSION_COOKIE_NAME,
      sessionSigner: null,
      authenticate: async () => ({ ok: false, reason: config.reason }),
    };
  }

  if (config.mode === "access") {
    const accessVerifier = createAccessJwtVerifier(config);
    return {
      mode: "access",
      config,
      cookieName: DEFAULT_SESSION_COOKIE_NAME,
      sessionSigner: null,
      authenticate: async (req, nowMs) => {
        const token = req.headers["cf-access-jwt-assertion"];
        if (!token) {
          return { ok: false, reason: "Missing Cf-Access-Jwt-Assertion header." };
        }
        return accessVerifier.verify(token, nowMs);
      },
    };
  }

  const cookieName = config.cookieName ?? DEFAULT_SESSION_COOKIE_NAME;
  const sessionSigner = createSessionTokenSigner(config.secret);
  return {
    mode: "password",
    config,
    cookieName,
    sessionSigner,
    authenticate: async (req, nowMs) => {
      const token = req.cookies[cookieName];
      if (!token) {
        return { ok: false, reason: "Missing session cookie." };
      }
      return sessionSigner.verify(token, { nowMs });
    },
  };
};

export const makeAuthRoutes = (runtime: AuthRuntime, isDev: boolean) => {
  const sessionRoute = HttpRouter.add(
    "GET",
    "/api/auth/session",
    Effect.gen(function* () {
      const req = yield* HttpServerRequest.HttpServerRequest;
      const result = yield* Effect.promise(() => runtime.authenticate(req));
      if (!result.ok) {
        return HttpServerResponse.jsonUnsafe({
          authenticated: false,
          mode: runtime.config.mode,
        } satisfies AuthSession);
      }
      if (result.principal.mode === "access" && result.principal.email) {
        return HttpServerResponse.jsonUnsafe({
          authenticated: true,
          mode: result.principal.mode,
          email: result.principal.email,
        } satisfies AuthSession);
      }
      return HttpServerResponse.jsonUnsafe({
        authenticated: true,
        mode: result.principal.mode,
      } satisfies AuthSession);
    }),
  );

  const loginRoute = HttpRouter.add(
    "POST",
    "/api/auth/login",
    Effect.gen(function* () {
      if (runtime.mode !== "password") {
        return unauthorizedResponse(
          runtime.mode === "access"
            ? "Password login is disabled when Cloudflare Access mode is active."
            : "Authentication is not properly configured.",
          { isDev, routeKind: "auth-endpoint" },
        );
      }
      const { config, sessionSigner } = runtime;

      const req = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* req.json.pipe(Effect.orElseSucceed(() => ({})));
      const decoded = yield* Schema.decodeUnknownEffect(LoginPayload)(rawBody).pipe(
        Effect.orElseSucceed((): typeof LoginPayload.Type => ({})),
      );
      const candidate = decoded.password ?? decoded.secret ?? "";

      const valid = yield* Effect.promise(() => verifyPassword(candidate, config.secret));
      if (!valid) {
        return unauthorizedResponse("Invalid credentials.", {
          isDev,
          routeKind: "auth-endpoint",
        });
      }

      const ttlSeconds = config.sessionTtlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;
      const token = yield* Effect.promise(() => sessionSigner.create({ ttlSeconds }));

      return HttpServerResponse.jsonUnsafe({
        authenticated: true,
        mode: "password",
      } satisfies AuthSession).pipe(
        HttpServerResponse.setCookieUnsafe(runtime.cookieName, token, {
          httpOnly: true,
          sameSite: "lax",
          secure: config.secureCookie,
          path: "/",
          maxAge: Duration.seconds(ttlSeconds),
        }),
      );
    }),
  );

  const logoutRoute = HttpRouter.add(
    "POST",
    "/api/auth/logout",
    Effect.sync(() =>
      HttpServerResponse.jsonUnsafe({
        authenticated: false,
      } satisfies LogoutResponse).pipe(
        HttpServerResponse.expireCookieUnsafe(runtime.cookieName, {
          httpOnly: true,
          sameSite: "lax",
          secure: runtime.config.mode === "password" ? runtime.config.secureCookie : !isDev,
          path: "/",
        }),
      ),
    ),
  );

  return Layer.mergeAll(sessionRoute, loginRoute, logoutRoute);
};

/**
 * Global router middleware enforcing authentication, route separation,
 * same-origin CSRF checks, and security headers across all Worker routes.
 */
export const makeAuthMiddleware = (runtime: AuthRuntime, isDev: boolean) =>
  HttpRouter.middleware(
    (httpEffect) =>
      Effect.gen(function* () {
        const req = yield* HttpServerRequest.HttpServerRequest;
        const url = parseRequestUrl(req);
        const routeKind = classifyPath(url.pathname);

        // Public ping ingestion (authorized by ping_key only), health probe, and
        // static assets needed to render the login page remain reachable unauthenticated.
        if (
          routeKind === "public-ping" ||
          routeKind === "public-health" ||
          routeKind === "static-asset"
        ) {
          const response = yield* httpEffect;
          return applySecurityHeaders(response, { isDev, routeKind });
        }

        // Same-origin CSRF check on state-changing API requests.
        if (
          (routeKind === "protected-api" || routeKind === "auth-endpoint") &&
          STATE_CHANGING_METHODS.has(req.method.toUpperCase()) &&
          !isSameOriginAllowed(req, url)
        ) {
          return unauthorizedResponse("Cross-origin requests are not allowed.", {
            isDev,
            routeKind,
          });
        }

        // Auth endpoints handle their own authentication semantics.
        if (routeKind === "auth-endpoint") {
          const response = yield* httpEffect;
          return applySecurityHeaders(response, { isDev, routeKind });
        }

        // Fallback login page in password mode.
        if (routeKind === "login-page" && runtime.config.mode === "password") {
          const auth = yield* Effect.promise(() => runtime.authenticate(req));
          if (auth.ok && req.method.toUpperCase() === "GET") {
            const nextPath = sanitizeNextPath(url.searchParams.get("next"));
            return applySecurityHeaders(
              HttpServerResponse.empty({ status: 302 }).pipe(
                HttpServerResponse.setHeader("location", nextPath),
                HttpServerResponse.setHeader("cache-control", "no-store"),
              ),
              { isDev, routeKind },
            );
          }
          const response = yield* httpEffect;
          return applySecurityHeaders(
            HttpServerResponse.setHeader(response, "cache-control", "no-store"),
            { isDev, routeKind },
          );
        }

        // Protected API and protected dashboard routes require valid credentials.
        const auth = yield* Effect.promise(() => runtime.authenticate(req));
        if (!auth.ok) {
          if (routeKind === "protected-api") {
            return unauthorizedResponse("Authentication required.", { isDev, routeKind });
          }
          if (runtime.config.mode === "password") {
            return redirectToLoginResponse(url, { isDev, routeKind });
          }
          return unauthorizedResponse("Cloudflare Access authentication required.", {
            isDev,
            routeKind,
          });
        }

        const response = yield* httpEffect;
        return applySecurityHeaders(response, { isDev, routeKind });
      }),
    { global: true },
  );

const fetchAssetResponse = (
  assets: AssetsFetcher,
  req: HttpServerRequest.HttpServerRequest,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.promise(async () => {
    const url = parseRequestUrl(req);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === "string") {
        headers.set(key, value);
      }
    }

    const assetRequest = new Request(url.toString(), {
      method: req.method,
      headers,
    });
    const assetResponse = await assets.fetch(assetRequest);
    const body = new Uint8Array(await assetResponse.arrayBuffer());
    const responseHeaders: Record<string, string> = {};
    assetResponse.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    return HttpServerResponse.uint8Array(body, {
      status: assetResponse.status,
      headers: responseHeaders,
    });
  });

/**
 * Serves static SPA assets through Cloudflare's `ASSETS` binding after the
 * global auth middleware has verified access. Never intercepts `/api/*` or `/ping/*`.
 */
export const makeAssetsFallbackRoutes = (assets: AssetsFetcher) => {
  const handleAsset = Effect.gen(function* () {
    const req = yield* HttpServerRequest.HttpServerRequest;
    const url = parseRequestUrl(req);
    if (
      url.pathname === "/api" ||
      url.pathname.startsWith("/api/") ||
      url.pathname === "/ping" ||
      url.pathname.startsWith("/ping/")
    ) {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }
    return yield* fetchAssetResponse(assets, req);
  });

  return Layer.mergeAll(
    HttpRouter.add("GET", "/", handleAsset),
    HttpRouter.add("GET", "/*", handleAsset),
  );
};
