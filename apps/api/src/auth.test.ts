import { makePigeonClient } from "@pigeon/contract";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it, vi } from "vitest";

import { makePigeonHttpLayer } from "./api.ts";
import { base64UrlEncode, encodeUtf8 } from "./auth/crypto.ts";
import type { AssetsFetcher, AuthConfig } from "./auth/index.ts";
import {
  createAccessJwtVerifier,
  createSessionToken,
  resolveAuthConfig,
  sanitizeNextPath,
} from "./auth/index.ts";
import type { DbClient, DbPreparedStatement, EmailTransport } from "./notifications/index.ts";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const makeStubRuntimeContext = (): Context.Context<RuntimeContext> =>
  Context.make(RuntimeContext, {
    Type: "test",
    id: "test",
    env: {},
    get: () => Effect.succeed(undefined),
    set: (id) => Effect.succeed(id),
  });

const MOCK_PING_CHECK_ROW = {
  id: "chk_auth_test",
  ping_key: "backup_key_1234",
  name: "Backup Auth Test",
  description: null,
  tags: "[]",
  schedule_type: "period",
  period_seconds: 3600,
  cron_expr: null,
  timezone: null,
  grace_seconds: 300,
  status: "up",
  last_ping_at: "2026-11-27T20:00:00.000Z",
  last_start_at: null,
  next_deadline_at: "2026-11-27T21:00:00.000Z",
  current_incident_id: null,
  status_changed_at: "2026-11-27T20:00:00.000Z",
  created_at: "2026-11-27T19:00:00.000Z",
  updated_at: "2026-11-27T20:00:00.000Z",
};

const makeMockDb = (): DbClient<RuntimeContext> => ({
  prepare: (query: string) => {
    const makeStmt = (
      params: ReadonlyArray<unknown> = [],
    ): DbPreparedStatement<RuntimeContext> => ({
      bind: (...values) => makeStmt(values),
      all: () => Effect.succeed({ results: [], success: true }),
      first: <T>() =>
        Effect.sync(() => {
          if (query.includes("WHERE ping_key = ?") && params[0] === MOCK_PING_CHECK_ROW.ping_key) {
            const serialized = JSON.stringify(MOCK_PING_CHECK_ROW);
            const parsed: T = JSON.parse(serialized);
            return parsed;
          }
          return null;
        }),
      run: () => Effect.succeed({ results: [], success: true, meta: { changes: 1 } }),
    });
    return makeStmt();
  },
  batch: <T>(statements: Array<DbPreparedStatement<RuntimeContext>>) =>
    Effect.forEach(statements, (stmt) => stmt.run<T>()),
});

const makeMockEmail = (): EmailTransport<RuntimeContext> => ({
  send: () => Effect.void,
});

const makeMockAssets = (): AssetsFetcher => ({
  fetch: async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/assets/")) {
      return new Response("console.log('pigeon-bundle');", {
        status: 200,
        headers: { "content-type": "application/javascript" },
      });
    }
    if (url.pathname === "/pigeon-icon.png") {
      return new Response("png-bytes", {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }
    return new Response(`<!doctype html><html><body>SPA:${url.pathname}</body></html>`, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});

const createTestApp = (options: { readonly auth: AuthConfig; readonly isDev?: boolean }) => {
  const layer = makePigeonHttpLayer({
    db: makeMockDb(),
    email: makeMockEmail(),
    fromEmail: "alerts@pigeon.test",
    alertEmail: "ops@pigeon.test",
    isDev: options.isDev ?? false,
    auth: options.auth,
    assets: makeMockAssets(),
  }).pipe(
    Layer.provide(RuntimeContext.phantom),
    Layer.provide(FileSystem.layerNoop({})),
    Layer.provide(Path.layer),
  );

  const web = HttpRouter.toWebHandler(layer, { disableLogger: true });
  const runtimeContext = makeStubRuntimeContext();
  return {
    handler: (request: Request) => web.handler(request, runtimeContext),
    dispose: web.dispose,
  };
};

interface TestRsaKeyPair {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly publicJwk: JsonWebKey & {
    readonly kid: string;
    readonly use: string;
    readonly alg: string;
  };
}

const isCryptoKeyPair = (value: CryptoKey | CryptoKeyPair): value is CryptoKeyPair =>
  "publicKey" in value && "privateKey" in value;

const isJsonWebKey = (value: ArrayBuffer | JsonWebKey): value is JsonWebKey => "kty" in value;

const generateTestRsaKeyPair = async (kid: string): Promise<TestRsaKeyPair> => {
  const generated = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  if (!isCryptoKeyPair(generated)) {
    throw new Error("Expected RSA CryptoKeyPair");
  }

  const exported = await crypto.subtle.exportKey("jwk", generated.publicKey);
  if (!isJsonWebKey(exported)) {
    throw new Error("Expected exported JWK");
  }

  return {
    kid,
    privateKey: generated.privateKey,
    publicJwk: {
      ...exported,
      kid,
      use: "sig",
      alg: "RS256",
    },
  };
};

interface TestAccessJwtPayload {
  readonly iss: string;
  readonly aud: ReadonlyArray<string> | string;
  readonly exp: number;
  readonly nbf?: number;
  readonly iat?: number;
  readonly sub?: string;
  readonly email?: string;
}

interface TestAccessJwtHeaderOverrides {
  readonly alg?: string;
  readonly kid?: string;
}

const signAccessJwt = async (
  keyPair: TestRsaKeyPair,
  payload: TestAccessJwtPayload,
  headerOverrides?: TestAccessJwtHeaderOverrides,
): Promise<string> => {
  const header = {
    alg: "RS256",
    typ: "JWT",
    kid: keyPair.kid,
    ...headerOverrides,
  };
  const headerB64 = base64UrlEncode(encodeUtf8(JSON.stringify(header)));
  const payloadB64 = base64UrlEncode(encodeUtf8(JSON.stringify(payload)));
  const signingInput = encodeUtf8(`${headerB64}.${payloadB64}`);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, signingInput);
  return `${headerB64}.${payloadB64}.${base64UrlEncode(new Uint8Array(signature))}`;
};

const extractCookiePair = (setCookieHeader: string | null): string => {
  if (!setCookieHeader) {
    throw new Error("Expected Set-Cookie header");
  }
  const pair = setCookieHeader.split(";")[0];
  if (!pair) {
    throw new Error("Malformed Set-Cookie header");
  }
  return pair;
};

const resolveFetchUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }
  if ("url" in input) {
    return input.url;
  }
  return input.toString();
};

// ---------------------------------------------------------------------------
// Configuration resolution tests
// ---------------------------------------------------------------------------

describe("resolveAuthConfig", () => {
  it("defaults to password in dev and access in production", () => {
    const devConfig = resolveAuthConfig({
      isDev: true,
      secret: "dev-secret",
    });
    expect(devConfig.mode).toBe("password");
    if (devConfig.mode === "password") {
      expect(devConfig.secureCookie).toBe(false);
    }

    const prodConfig = resolveAuthConfig({
      isDev: false,
      teamDomain: "https://myteam.cloudflareaccess.com/",
      audience: "aud-123",
      allowedEmails: "Owner@Example.com, ops@example.com",
    });
    expect(prodConfig.mode).toBe("access");
    if (prodConfig.mode === "access") {
      expect(prodConfig.teamDomain).toBe("myteam.cloudflareaccess.com");
      expect(prodConfig.audience).toBe("aud-123");
      expect(prodConfig.allowedEmails).toEqual(["owner@example.com", "ops@example.com"]);
    }
  });

  it("returns misconfigured when required settings are missing or mode is invalid", () => {
    expect(resolveAuthConfig({ isDev: false, rawMode: "access" }).mode).toBe("misconfigured");
    expect(
      resolveAuthConfig({
        isDev: false,
        rawMode: "access",
        teamDomain: "team.cloudflareaccess.com",
      }).mode,
    ).toBe("misconfigured");
    expect(resolveAuthConfig({ isDev: true, rawMode: "password" }).mode).toBe("misconfigured");
    expect(resolveAuthConfig({ isDev: true, rawMode: "none", secret: "x" }).mode).toBe(
      "misconfigured",
    );
  });

  it("sanitizes post-login redirect targets against open redirects", () => {
    expect(sanitizeNextPath("/checks")).toBe("/checks");
    expect(sanitizeNextPath("/checks?status=down")).toBe("/checks?status=down");
    expect(sanitizeNextPath("//evil.example")).toBe("/");
    expect(sanitizeNextPath("https://evil.example")).toBe("/");
    expect(sanitizeNextPath(String.raw`/\evil.example`)).toBe("/");
    expect(sanitizeNextPath("")).toBe("/");
  });
});

// ---------------------------------------------------------------------------
// Cloudflare Access JWT mode tests
// ---------------------------------------------------------------------------

describe("Cloudflare Access auth mode", () => {
  const teamDomain = "myteam.cloudflareaccess.com";
  const audience = "aud_pigeon_prod_123456";

  it("verifies Cf-Access-Jwt-Assertion on protected API & dashboard routes while keeping /ping/* public", async () => {
    const keyPair = await generateTestRsaKeyPair("kid-1");
    let certsFetchCount = 0;

    const mockCertsFetch: typeof globalThis.fetch = async (input) => {
      expect(resolveFetchUrl(input)).toBe(`https://${teamDomain}/cdn-cgi/access/certs`);
      certsFetchCount += 1;
      return new Response(JSON.stringify({ keys: [keyPair.publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const { handler, dispose } = createTestApp({
      isDev: false,
      auth: {
        mode: "access",
        teamDomain,
        audience,
        allowedEmails: ["owner@example.com"],
        fetch: mockCertsFetch,
      },
    });

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const validJwt = await signAccessJwt(keyPair, {
        iss: `https://${teamDomain}`,
        aud: [audience],
        exp: nowSec + 3600,
        nbf: nowSec - 10,
        iat: nowSec,
        sub: "user-123",
        email: "owner@example.com",
      });

      // 1. Public /ping/* and /api/health work WITHOUT Access JWT
      const pingRes = await handler(new Request("https://pigeon.example.com/ping/backup_key_1234"));
      expect(pingRes.status).toBe(200);
      expect(pingRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(pingRes.headers.get("referrer-policy")).toBe("no-referrer");

      const pingFailRes = await handler(
        new Request("https://pigeon.example.com/ping/backup_key_1234/fail", { method: "POST" }),
      );
      expect(pingFailRes.status).toBe(200);

      const healthRes = await handler(new Request("https://pigeon.example.com/api/health"));
      expect(healthRes.status).toBe(200);

      // 2. Unauthenticated /api/* fails closed with 401 Unauthorized tagged error
      const unauthApi = await handler(new Request("https://pigeon.example.com/api/checks"));
      expect(unauthApi.status).toBe(401);
      expect(await unauthApi.json()).toEqual({
        _tag: "Unauthorized",
        message: "Authentication required.",
      });
      expect(unauthApi.headers.get("cache-control")).toBe("no-store");
      expect(unauthApi.headers.get("strict-transport-security")).toContain("max-age=");

      // Verify typed @pigeon/contract client decodes 401 into Unauthorized error
      const clientError = await Effect.runPromise(
        Effect.gen(function* () {
          const client = yield* makePigeonClient({
            baseUrl: "https://pigeon.example.com",
            fetch: (input, init) => {
              const req =
                typeof input === "object" && "method" in input ? input : new Request(input, init);
              return handler(req);
            },
          });
          return yield* client.checks.list({ query: {} }).pipe(Effect.flip);
        }),
      );
      expect(clientError._tag).toBe("Unauthorized");

      // 3. Unauthenticated dashboard fails closed with 401 in Access mode
      const unauthDash = await handler(new Request("https://pigeon.example.com/"));
      expect(unauthDash.status).toBe(401);

      // 4. Valid Access JWT unlocks /api/*, /api/auth/session, and dashboard SPA
      const authApi = await handler(
        new Request("https://pigeon.example.com/api/checks", {
          headers: { "Cf-Access-Jwt-Assertion": validJwt },
        }),
      );
      expect(authApi.status).toBe(200);
      expect(await authApi.json()).toEqual({ checks: [] });

      const sessionRes = await handler(
        new Request("https://pigeon.example.com/api/auth/session", {
          headers: { "Cf-Access-Jwt-Assertion": validJwt },
        }),
      );
      expect(sessionRes.status).toBe(200);
      expect(await sessionRes.json()).toEqual({
        authenticated: true,
        mode: "access",
        email: "owner@example.com",
      });

      const authDash = await handler(
        new Request("https://pigeon.example.com/", {
          headers: { "Cf-Access-Jwt-Assertion": validJwt },
        }),
      );
      expect(authDash.status).toBe(200);
      expect(await authDash.text()).toContain("SPA:/");
      expect(authDash.headers.get("content-security-policy")).toContain("default-src 'self'");

      // JWKS was cached across multiple verifications
      expect(certsFetchCount).toBe(1);

      // 5. Password login is disabled when Access mode is active
      const loginRes = await handler(
        new Request("https://pigeon.example.com/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: "anything" }),
        }),
      );
      expect(loginRes.status).toBe(401);
      expect((await loginRes.json<{ _tag?: string }>())._tag).toBe("Unauthorized");

      // 6. Password session cookies are ignored in Access mode
      const forgedSession = await createSessionToken("some-secret");
      const cookieInAccess = await handler(
        new Request("https://pigeon.example.com/api/dashboard", {
          headers: { cookie: `pigeon_session=${forgedSession}` },
        }),
      );
      expect(cookieInAccess.status).toBe(401);
    } finally {
      await dispose();
    }
  });

  it("rejects invalid Access JWTs (wrong aud, wrong iss, expired, wrong key, disallowed email)", async () => {
    const validKey = await generateTestRsaKeyPair("kid-valid");
    const rogueKey = await generateTestRsaKeyPair("kid-valid");

    const mockCertsFetch: typeof globalThis.fetch = async () =>
      new Response(JSON.stringify({ keys: [validKey.publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const { handler, dispose } = createTestApp({
      isDev: false,
      auth: {
        mode: "access",
        teamDomain,
        audience,
        allowedEmails: ["owner@example.com"],
        fetch: mockCertsFetch,
      },
    });

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const invalidTokens = await Promise.all([
        // Wrong audience
        signAccessJwt(validKey, {
          iss: `https://${teamDomain}`,
          aud: ["wrong-aud"],
          exp: nowSec + 3600,
          email: "owner@example.com",
        }),
        // Wrong issuer
        signAccessJwt(validKey, {
          iss: "https://other.cloudflareaccess.com",
          aud: [audience],
          exp: nowSec + 3600,
          email: "owner@example.com",
        }),
        // Expired
        signAccessJwt(validKey, {
          iss: `https://${teamDomain}`,
          aud: [audience],
          exp: nowSec - 10,
          email: "owner@example.com",
        }),
        // Signed by untrusted key
        signAccessJwt(rogueKey, {
          iss: `https://${teamDomain}`,
          aud: [audience],
          exp: nowSec + 3600,
          email: "owner@example.com",
        }),
        // Email not on allowlist
        signAccessJwt(validKey, {
          iss: `https://${teamDomain}`,
          aud: [audience],
          exp: nowSec + 3600,
          email: "intruder@example.com",
        }),
        // Unsupported alg
        signAccessJwt(
          validKey,
          {
            iss: `https://${teamDomain}`,
            aud: [audience],
            exp: nowSec + 3600,
            email: "owner@example.com",
          },
          { alg: "none" },
        ),
      ]);

      for (const token of invalidTokens) {
        const res = await handler(
          new Request("https://pigeon.example.com/api/channels", {
            headers: { "Cf-Access-Jwt-Assertion": token },
          }),
        );
        expect(res.status).toBe(401);
        expect((await res.json<{ _tag?: string }>())._tag).toBe("Unauthorized");
      }
    } finally {
      await dispose();
    }
  });

  it("refreshes JWKS when encountering a rotated signing key id", async () => {
    const key1 = await generateTestRsaKeyPair("kid-1");
    const key2 = await generateTestRsaKeyPair("kid-2");
    let rotated = false;

    const verifier = createAccessJwtVerifier({
      mode: "access",
      teamDomain,
      audience,
      fetch: async () =>
        new Response(
          JSON.stringify({ keys: rotated ? [key1.publicJwk, key2.publicJwk] : [key1.publicJwk] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });

    const t0 = 1_700_000_000_000;
    const token1 = await signAccessJwt(key1, {
      iss: `https://${teamDomain}`,
      aud: [audience],
      exp: Math.floor(t0 / 1000) + 3600,
      email: "owner@example.com",
    });
    const first = await verifier.verify(token1, t0);
    expect(first.ok).toBe(true);

    rotated = true;
    const token2 = await signAccessJwt(key2, {
      iss: `https://${teamDomain}`,
      aud: [audience],
      exp: Math.floor(t0 / 1000) + 3600,
      email: "owner@example.com",
    });
    const second = await verifier.verify(token2, t0 + 15_000);
    expect(second.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Password / shared secret fallback mode tests
// ---------------------------------------------------------------------------

describe("Password / shared secret fallback auth mode", () => {
  const secret = "super-secret-operator-password-123";

  it("protects /api/* and dashboard, allows /login + /assets/* + /ping/*, and supports login/logout", async () => {
    const { handler, dispose } = createTestApp({
      isDev: false,
      auth: {
        mode: "password",
        secret,
        secureCookie: true,
      },
    });

    try {
      // 1. Public /ping/* and /api/health work unauthenticated
      const pingRes = await handler(
        new Request("https://pigeon.example.com/ping/backup_key_1234/start", { method: "POST" }),
      );
      expect(pingRes.status).toBe(200);

      const healthRes = await handler(new Request("https://pigeon.example.com/api/health"));
      expect(healthRes.status).toBe(200);

      // 2. /login and /assets/* are reachable unauthenticated so the login page renders
      const loginPage = await handler(new Request("https://pigeon.example.com/login"));
      expect(loginPage.status).toBe(200);
      expect(await loginPage.text()).toContain("SPA:/login");

      const assetRes = await handler(new Request("https://pigeon.example.com/assets/app.js"));
      expect(assetRes.status).toBe(200);
      expect(await assetRes.text()).toContain("pigeon-bundle");

      const iconRes = await handler(new Request("https://pigeon.example.com/pigeon-icon.png"));
      expect(iconRes.status).toBe(200);
      expect(iconRes.headers.get("content-type")).toBe("image/png");

      // 3. Unauthenticated dashboard redirects to /login with next param
      const dashRedirect = await handler(
        new Request("https://pigeon.example.com/checks?status=down"),
      );
      expect(dashRedirect.status).toBe(302);
      expect(dashRedirect.headers.get("location")).toBe("/login?next=%2Fchecks%3Fstatus%3Ddown");

      // 4. Unauthenticated /api/* fails closed with 401 Unauthorized
      const unauthApi = await handler(new Request("https://pigeon.example.com/api/dashboard"));
      expect(unauthApi.status).toBe(401);
      expect(await unauthApi.json()).toEqual({
        _tag: "Unauthorized",
        message: "Authentication required.",
      });

      // 5. Wrong password fails closed with 401 and sets no cookie
      const badLogin = await handler(
        new Request("https://pigeon.example.com/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: "wrong-password" }),
        }),
      );
      expect(badLogin.status).toBe(401);
      expect(badLogin.headers.get("set-cookie")).toBeNull();

      // 6. Valid password sets signed HttpOnly, Secure, SameSite=Lax cookie
      const goodLogin = await handler(
        new Request("https://pigeon.example.com/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: secret }),
        }),
      );
      expect(goodLogin.status).toBe(200);
      expect(await goodLogin.json()).toEqual({ authenticated: true, mode: "password" });

      const setCookie = goodLogin.headers.get("set-cookie");
      expect(setCookie).toBeTruthy();
      expect(setCookie).toContain("pigeon_session=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Lax");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("Path=/");

      const cookieHeader = extractCookiePair(setCookie);

      // 7. Authenticated requests succeed on /api/*, /api/auth/session, and /
      const authApi = await handler(
        new Request("https://pigeon.example.com/api/dashboard", {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(authApi.status).toBe(200);

      const sessionRes = await handler(
        new Request("https://pigeon.example.com/api/auth/session", {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(sessionRes.status).toBe(200);
      expect(await sessionRes.json()).toEqual({ authenticated: true, mode: "password" });

      const authDash = await handler(
        new Request("https://pigeon.example.com/", {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(authDash.status).toBe(200);
      expect(await authDash.text()).toContain("SPA:/");

      // Visiting /login while authenticated redirects to /
      const authedLoginPage = await handler(
        new Request("https://pigeon.example.com/login?next=/checks", {
          headers: { cookie: cookieHeader },
        }),
      );
      expect(authedLoginPage.status).toBe(302);
      expect(authedLoginPage.headers.get("location")).toBe("/checks");

      // 8. Tampered cookie is rejected
      const tampered = await handler(
        new Request("https://pigeon.example.com/api/checks", {
          headers: { cookie: `${cookieHeader}tampered` },
        }),
      );
      expect(tampered.status).toBe(401);

      // 9. Logout clears the cookie
      const logoutRes = await handler(
        new Request("https://pigeon.example.com/api/auth/logout", {
          method: "POST",
          headers: { cookie: cookieHeader },
        }),
      );
      expect(logoutRes.status).toBe(200);
      expect(await logoutRes.json()).toEqual({ authenticated: false });
      const clearCookie = logoutRes.headers.get("set-cookie");
      expect(clearCookie).toContain("pigeon_session=");
      expect(clearCookie).toContain("Max-Age=0");
    } finally {
      await dispose();
    }
  });

  it("omits Secure cookie flag during local dev and rejects cross-origin state-changing API calls", async () => {
    const { handler, dispose } = createTestApp({
      isDev: true,
      auth: {
        mode: "password",
        secret,
        secureCookie: false,
      },
    });

    try {
      const loginRes = await handler(
        new Request("http://localhost:8787/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:8787",
          },
          body: JSON.stringify({ password: secret }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).not.toContain("Secure");
      expect(loginRes.headers.get("strict-transport-security")).toBeNull();

      // Cross-origin POST to /api/auth/login is rejected
      const crossOriginLogin = await handler(
        new Request("http://localhost:8787/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://evil.example",
          },
          body: JSON.stringify({ password: secret }),
        }),
      );
      expect(crossOriginLogin.status).toBe(401);
      expect((await crossOriginLogin.json<{ _tag?: string }>())._tag).toBe("Unauthorized");
    } finally {
      await dispose();
    }
  });

  it("caches the derived session HMAC CryptoKey across login and repeated authenticated requests", async () => {
    const importKeySpy = vi.spyOn(crypto.subtle, "importKey");
    const { handler, dispose } = createTestApp({
      isDev: false,
      auth: {
        mode: "password",
        secret,
        secureCookie: true,
      },
    });

    try {
      const loginRes = await handler(
        new Request("https://pigeon.example.com/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: secret }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const cookieHeader = extractCookiePair(loginRes.headers.get("set-cookie"));

      const [res1, res2, res3] = await Promise.all([
        handler(
          new Request("https://pigeon.example.com/api/checks", {
            headers: { cookie: cookieHeader },
          }),
        ),
        handler(
          new Request("https://pigeon.example.com/api/dashboard", {
            headers: { cookie: cookieHeader },
          }),
        ),
        handler(
          new Request("https://pigeon.example.com/api/auth/session", {
            headers: { cookie: cookieHeader },
          }),
        ),
      ]);
      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(res3.status).toBe(200);
      expect(importKeySpy).toHaveBeenCalledTimes(1);
    } finally {
      importKeySpy.mockRestore();
      await dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// Misconfigured mode (fail-closed) tests
// ---------------------------------------------------------------------------

describe("Misconfigured auth mode fails closed", () => {
  it("blocks /api/* and dashboard while keeping /ping/* reachable", async () => {
    const { handler, dispose } = createTestApp({
      isDev: false,
      auth: {
        mode: "misconfigured",
        configuredMode: "access",
        reason: "Missing PIGEON_ACCESS_AUD",
      },
    });

    try {
      const apiRes = await handler(new Request("https://pigeon.example.com/api/checks"));
      expect(apiRes.status).toBe(401);

      const dashRes = await handler(new Request("https://pigeon.example.com/"));
      expect(dashRes.status).toBe(401);

      const pingRes = await handler(new Request("https://pigeon.example.com/ping/backup_key_1234"));
      expect(pingRes.status).toBe(200);
    } finally {
      await dispose();
    }
  });
});
