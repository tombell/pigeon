import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const encodeUtf8 = (value: string): Uint8Array => textEncoder.encode(value);

export const decodeUtf8 = (bytes: Uint8Array): string => textDecoder.decode(bytes);

export const base64UrlEncode = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
};

export const base64UrlDecode = (input: string): Uint8Array | null => {
  if (input.length === 0 || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input.replaceAll("-", "+").replaceAll("_", "/");
  const remainder = padded.length % 4;
  if (remainder === 1) {
    return null;
  }
  const normalized = remainder === 0 ? padded : padded + "=".repeat(4 - remainder);

  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
};

export const base64UrlDecodeSchema = <A, E>(
  input: string,
  schema: Schema.Codec<A, E>,
): Option.Option<A> => {
  const bytes = base64UrlDecode(input);
  if (!bytes) {
    return Option.none();
  }
  try {
    const parsed: unknown = JSON.parse(decodeUtf8(bytes));
    return Schema.decodeUnknownOption(schema)(parsed);
  } catch {
    return Option.none();
  }
};

/**
 * Constant-time comparison of two equal-length byte buffers.
 */
export const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
};

/**
 * Constant-time string comparison that hashes both inputs with SHA-256 first
 * so that string length differences do not short-circuit comparison.
 */
export const timingSafeStringEqual = async (a: string, b: string): Promise<boolean> => {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encodeUtf8(a)),
    crypto.subtle.digest("SHA-256", encodeUtf8(b)),
  ]);
  return timingSafeEqual(new Uint8Array(hashA), new Uint8Array(hashB));
};

export type SessionHmacKeySource = string | CryptoKey | Promise<CryptoKey>;

export const importSessionHmacKey = async (secret: string): Promise<CryptoKey> => {
  const derivedKeyMaterial = await crypto.subtle.digest(
    "SHA-256",
    encodeUtf8(`pigeon:session:v1:${secret}`),
  );
  return crypto.subtle.importKey(
    "raw",
    derivedKeyMaterial,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
};

const resolveSessionHmacKey = (secretOrKey: SessionHmacKeySource): Promise<CryptoKey> =>
  typeof secretOrKey === "string"
    ? importSessionHmacKey(secretOrKey)
    : Promise.resolve(secretOrKey);

export const signSessionPayload = async (
  payloadB64: string,
  secretOrKey: SessionHmacKeySource,
): Promise<string> => {
  const key = await resolveSessionHmacKey(secretOrKey);
  const signature = await crypto.subtle.sign("HMAC", key, encodeUtf8(payloadB64));
  return base64UrlEncode(new Uint8Array(signature));
};

export const verifySessionSignature = async (
  payloadB64: string,
  signatureB64: string,
  secretOrKey: SessionHmacKeySource,
): Promise<boolean> => {
  const signatureBytes = base64UrlDecode(signatureB64);
  if (!signatureBytes) {
    return false;
  }
  const key = await resolveSessionHmacKey(secretOrKey);
  return crypto.subtle.verify("HMAC", key, signatureBytes, encodeUtf8(payloadB64));
};
