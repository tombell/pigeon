import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { AccessAuthConfig } from "./config.ts";
import { DEFAULT_JWKS_CACHE_TTL_MS } from "./config.ts";
import { base64UrlDecode, base64UrlDecodeSchema, encodeUtf8 } from "./crypto.ts";

export interface AccessPrincipal {
  readonly mode: "access";
  readonly email?: string | undefined;
  readonly subject?: string | undefined;
}

export type AccessVerificationResult =
  | { readonly ok: true; readonly principal: AccessPrincipal }
  | { readonly ok: false; readonly reason: string };

const JwtHeaderSchema = Schema.Struct({
  alg: Schema.String,
  kid: Schema.String,
  typ: Schema.optional(Schema.String),
});

const JwtPayloadSchema = Schema.Struct({
  iss: Schema.String,
  aud: Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  exp: Schema.Finite,
  nbf: Schema.optional(Schema.Finite),
  iat: Schema.optional(Schema.Finite),
  sub: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
});

const AccessJwkSchema = Schema.Struct({
  kty: Schema.String,
  kid: Schema.optional(Schema.String),
  use: Schema.optional(Schema.String),
  alg: Schema.optional(Schema.String),
  n: Schema.optional(Schema.String),
  e: Schema.optional(Schema.String),
});

const JwksResponseSchema = Schema.Struct({
  keys: Schema.Array(AccessJwkSchema),
});

type AccessJwk = typeof AccessJwkSchema.Type;

interface JwksCacheEntry {
  readonly keys: ReadonlyArray<AccessJwk>;
  readonly fetchedAtMs: number;
  readonly expiresAtMs: number;
}

const MIN_FORCE_REFRESH_INTERVAL_MS = 10_000;

export interface AccessJwtVerifier {
  readonly verify: (token: string, nowMs?: number) => Promise<AccessVerificationResult>;
}

const matchesAudience = (aud: string | ReadonlyArray<string>, expected: string): boolean => {
  if (typeof aud === "string") {
    return aud === expected;
  }
  return aud.includes(expected);
};

const importAccessPublicKey = async (jwk: AccessJwk): Promise<CryptoKey | null> => {
  if (jwk.kty !== "RSA") {
    return null;
  }
  try {
    return await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return null;
  }
};

/**
 * Creates a Workers-compatible (Web Crypto) Cloudflare Access JWT verifier
 * with in-memory JWKS caching and automatic key-rotation refresh.
 */
export const createAccessJwtVerifier = (config: AccessAuthConfig): AccessJwtVerifier => {
  const certsUrl = `https://${config.teamDomain}/cdn-cgi/access/certs`;
  const expectedIssuer = `https://${config.teamDomain}`;
  const cacheTtlMs = config.jwksCacheTtlMs ?? DEFAULT_JWKS_CACHE_TTL_MS;
  const fetchFn = config.fetch ?? globalThis.fetch;

  let cache: JwksCacheEntry | null = null;
  const importedKeys = new Map<string, CryptoKey>();

  const fetchJwks = async (nowMs: number): Promise<ReadonlyArray<AccessJwk> | null> => {
    try {
      const response = await fetchFn(certsUrl, {
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        return null;
      }
      const data: unknown = await response.json();
      const decoded = Schema.decodeUnknownOption(JwksResponseSchema)(data);
      if (Option.isNone(decoded)) {
        return null;
      }
      const keys = decoded.value.keys;
      cache = {
        keys,
        fetchedAtMs: nowMs,
        expiresAtMs: nowMs + cacheTtlMs,
      };
      importedKeys.clear();
      return keys;
    } catch {
      return null;
    }
  };

  const getKeyForKid = async (kid: string, nowMs: number): Promise<CryptoKey | null> => {
    if (cache && nowMs < cache.expiresAtMs) {
      const cachedCryptoKey = importedKeys.get(kid);
      if (cachedCryptoKey) {
        return cachedCryptoKey;
      }
      const matchingJwk = cache.keys.find((key) => key.kid === kid);
      if (matchingJwk) {
        const imported = await importAccessPublicKey(matchingJwk);
        if (imported) {
          importedKeys.set(kid, imported);
          return imported;
        }
      }
      // Key not found in cache — allow a single refresh if cooldown has elapsed (key rotation)
      if (nowMs - cache.fetchedAtMs < MIN_FORCE_REFRESH_INTERVAL_MS) {
        return null;
      }
    }

    const keys = await fetchJwks(nowMs);
    if (!keys) {
      return null;
    }
    const matchingJwk = keys.find((key) => key.kid === kid);
    if (!matchingJwk) {
      return null;
    }
    const imported = await importAccessPublicKey(matchingJwk);
    if (imported) {
      importedKeys.set(kid, imported);
    }
    return imported;
  };

  const verify = async (
    token: string,
    nowMs: number = Date.now(),
  ): Promise<AccessVerificationResult> => {
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      return { ok: false, reason: "Missing Cloudflare Access JWT." };
    }

    const parts = trimmed.split(".");
    const [headerB64, payloadB64, signatureB64] = parts;
    if (parts.length !== 3 || !headerB64 || !payloadB64 || !signatureB64) {
      return { ok: false, reason: "Malformed Cloudflare Access JWT." };
    }

    const decodedHeader = base64UrlDecodeSchema(headerB64, JwtHeaderSchema);
    if (Option.isNone(decodedHeader)) {
      return { ok: false, reason: "Invalid JWT header." };
    }

    const header = decodedHeader.value;
    if (header.alg !== "RS256") {
      return { ok: false, reason: "Unsupported JWT algorithm." };
    }
    if (header.kid.length === 0) {
      return { ok: false, reason: "Missing JWT key identifier." };
    }

    const decodedPayload = base64UrlDecodeSchema(payloadB64, JwtPayloadSchema);
    if (Option.isNone(decodedPayload)) {
      return { ok: false, reason: "Invalid JWT payload." };
    }

    const payload = decodedPayload.value;
    if (payload.iss.replace(/\/+$/, "") !== expectedIssuer) {
      return { ok: false, reason: "JWT issuer mismatch." };
    }

    if (!matchesAudience(payload.aud, config.audience)) {
      return { ok: false, reason: "JWT audience mismatch." };
    }

    const nowSeconds = Math.floor(nowMs / 1000);
    if (nowSeconds >= payload.exp) {
      return { ok: false, reason: "JWT has expired." };
    }
    if (payload.nbf !== undefined && nowSeconds < payload.nbf) {
      return { ok: false, reason: "JWT is not yet valid." };
    }

    const email = payload.email?.trim().toLowerCase();
    if (config.allowedEmails && config.allowedEmails.length > 0) {
      if (!email || !config.allowedEmails.includes(email)) {
        return { ok: false, reason: "Authenticated identity is not allowed." };
      }
    }

    const signatureBytes = base64UrlDecode(signatureB64);
    if (!signatureBytes) {
      return { ok: false, reason: "Invalid JWT signature encoding." };
    }

    const key = await getKeyForKid(header.kid, nowMs);
    if (!key) {
      return { ok: false, reason: "Unable to resolve signing key for JWT." };
    }

    const signingInput = encodeUtf8(`${headerB64}.${payloadB64}`);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      signatureBytes,
      signingInput,
    );

    if (!valid) {
      return { ok: false, reason: "Invalid JWT signature." };
    }

    return {
      ok: true,
      principal: {
        mode: "access",
        email,
        subject: payload.sub,
      },
    };
  };

  return { verify };
};
