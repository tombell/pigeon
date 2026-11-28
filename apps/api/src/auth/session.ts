import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { DEFAULT_SESSION_TTL_SECONDS } from "./config.ts";
import {
  base64UrlDecodeSchema,
  base64UrlEncode,
  encodeUtf8,
  importSessionHmacKey,
  signSessionPayload,
  timingSafeStringEqual,
  verifySessionSignature,
} from "./crypto.ts";
import type { SessionHmacKeySource } from "./crypto.ts";

export interface PasswordPrincipal {
  readonly mode: "password";
}

export type SessionVerificationResult =
  | { readonly ok: true; readonly principal: PasswordPrincipal }
  | { readonly ok: false; readonly reason: string };

const SessionTokenPayloadSchema = Schema.Struct({
  v: Schema.Literal(1),
  iat: Schema.Finite,
  exp: Schema.Finite,
});

type SessionTokenPayload = typeof SessionTokenPayloadSchema.Type;

/**
 * Verifies a submitted password/secret against the configured `PIGEON_AUTH_SECRET`
 * using constant-time hash comparison.
 */
export const verifyPassword = async (candidate: string, secret: string): Promise<boolean> => {
  if (candidate.length === 0 || secret.length === 0) {
    return false;
  }
  return timingSafeStringEqual(candidate, secret);
};

export interface SessionTokenSigner {
  readonly create: (options?: {
    readonly ttlSeconds?: number | undefined;
    readonly nowMs?: number | undefined;
  }) => Promise<string>;
  readonly verify: (
    token: string,
    options?: {
      readonly nowMs?: number | undefined;
    },
  ) => Promise<SessionVerificationResult>;
}

const createSessionTokenWithKey = async (
  keySource: SessionHmacKeySource,
  options?: {
    readonly ttlSeconds?: number | undefined;
    readonly nowMs?: number | undefined;
  },
): Promise<string> => {
  const nowSeconds = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const ttlSeconds = options?.ttlSeconds ?? DEFAULT_SESSION_TTL_SECONDS;
  const payload: SessionTokenPayload = {
    v: 1,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  };
  const payloadB64 = base64UrlEncode(encodeUtf8(JSON.stringify(payload)));
  const signatureB64 = await signSessionPayload(payloadB64, keySource);
  return `${payloadB64}.${signatureB64}`;
};

const verifySessionTokenWithKey = async (
  token: string,
  keySource: SessionHmacKeySource,
  options?: {
    readonly nowMs?: number | undefined;
  },
): Promise<SessionVerificationResult> => {
  const trimmed = token.trim();
  const parts = trimmed.split(".");
  const [payloadB64, signatureB64] = parts;
  if (parts.length !== 2 || !payloadB64 || !signatureB64) {
    return { ok: false, reason: "Malformed session token." };
  }

  const signatureValid = await verifySessionSignature(payloadB64, signatureB64, keySource);
  if (!signatureValid) {
    return { ok: false, reason: "Invalid session signature." };
  }

  const decoded = base64UrlDecodeSchema(payloadB64, SessionTokenPayloadSchema);
  if (Option.isNone(decoded)) {
    return { ok: false, reason: "Invalid session payload." };
  }

  const payload = decoded.value;
  const nowSeconds = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  if (nowSeconds >= payload.exp) {
    return { ok: false, reason: "Session has expired." };
  }
  if (payload.iat > nowSeconds + 60) {
    return { ok: false, reason: "Session issued in the future." };
  }

  return { ok: true, principal: { mode: "password" } };
};

/**
 * Creates a session token signer/verifier that derives and caches the HMAC
 * `CryptoKey` once for the lifetime of the runtime instead of re-deriving on
 * every request.
 */
export const createSessionTokenSigner = (secret: string): SessionTokenSigner => {
  let cachedKeyPromise: Promise<CryptoKey> | null = null;

  const getKey = (): Promise<CryptoKey> => {
    if (!cachedKeyPromise) {
      const promise = importSessionHmacKey(secret).catch((error: unknown) => {
        if (cachedKeyPromise === promise) {
          cachedKeyPromise = null;
        }
        throw error;
      });
      cachedKeyPromise = promise;
    }
    return cachedKeyPromise;
  };

  return {
    create: (options) => createSessionTokenWithKey(getKey(), options),
    verify: (token, options) => {
      if (secret.length === 0) {
        return Promise.resolve({ ok: false, reason: "Auth secret is not configured." });
      }
      return verifySessionTokenWithKey(token, getKey(), options);
    },
  };
};

/**
 * Creates an HMAC-SHA256 signed session token suitable for an HttpOnly cookie.
 */
export const createSessionToken = async (
  secret: string,
  options?: {
    readonly ttlSeconds?: number | undefined;
    readonly nowMs?: number | undefined;
  },
): Promise<string> => createSessionTokenWithKey(secret, options);

/**
 * Verifies a signed session token's HMAC signature and expiration window.
 */
export const verifySessionToken = async (
  token: string,
  secret: string,
  options?: {
    readonly nowMs?: number | undefined;
  },
): Promise<SessionVerificationResult> => {
  if (secret.length === 0) {
    return { ok: false, reason: "Auth secret is not configured." };
  }
  return verifySessionTokenWithKey(token, secret, options);
};
