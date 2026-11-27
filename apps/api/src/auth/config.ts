export type AuthMode = "access" | "password";

export const DEFAULT_SESSION_COOKIE_NAME = "pigeon_session";
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const DEFAULT_JWKS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface AccessAuthConfig {
  readonly mode: "access";
  readonly teamDomain: string;
  readonly audience: string;
  readonly allowedEmails?: ReadonlyArray<string> | undefined;
  readonly jwksCacheTtlMs?: number | undefined;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

export interface PasswordAuthConfig {
  readonly mode: "password";
  readonly secret: string;
  readonly secureCookie: boolean;
  readonly cookieName?: string | undefined;
  readonly sessionTtlSeconds?: number | undefined;
}

export interface MisconfiguredAuthConfig {
  readonly mode: "misconfigured";
  readonly configuredMode: string;
  readonly reason: string;
}

export type AuthConfig = AccessAuthConfig | PasswordAuthConfig | MisconfiguredAuthConfig;

export interface ResolveAuthConfigInput {
  readonly rawMode?: string | undefined;
  readonly teamDomain?: string | undefined;
  readonly audience?: string | undefined;
  readonly allowedEmails?: string | undefined;
  readonly secret?: string | undefined;
  readonly isDev: boolean;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

/**
 * Normalizes a Cloudflare Access team domain such as
 * `"https://myteam.cloudflareaccess.com/"` or `"myteam.cloudflareaccess.com"`
 * to a bare lowercase hostname without protocol or trailing slashes.
 */
export const normalizeTeamDomain = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.hostname.length === 0) {
      return null;
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
};

const parseAllowedEmails = (raw: string | undefined): ReadonlyArray<string> | undefined => {
  if (!raw) {
    return undefined;
  }
  const emails = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return emails.length > 0 ? emails : undefined;
};

/**
 * Resolves environment configuration into a single active auth mode.
 *
 * Exactly one mode (`access` or `password`) is active at a time. Missing or
 * invalid configuration returns `mode: "misconfigured"` so protected routes
 * fail closed rather than silently disabling authentication.
 */
export const resolveAuthConfig = (input: ResolveAuthConfigInput): AuthConfig => {
  const trimmedMode = input.rawMode?.trim().toLowerCase();
  const effectiveMode =
    trimmedMode && trimmedMode.length > 0 ? trimmedMode : input.isDev ? "password" : "access";

  if (effectiveMode === "access") {
    const teamDomain = input.teamDomain ? normalizeTeamDomain(input.teamDomain) : null;
    const audience = input.audience?.trim() ?? "";

    if (!teamDomain) {
      return {
        mode: "misconfigured",
        configuredMode: "access",
        reason: "PIGEON_ACCESS_TEAM_DOMAIN is required when PIGEON_AUTH_MODE=access.",
      };
    }
    if (audience.length === 0) {
      return {
        mode: "misconfigured",
        configuredMode: "access",
        reason: "PIGEON_ACCESS_AUD is required when PIGEON_AUTH_MODE=access.",
      };
    }

    return {
      mode: "access",
      teamDomain,
      audience,
      allowedEmails: parseAllowedEmails(input.allowedEmails),
      fetch: input.fetch,
    };
  }

  if (effectiveMode === "password") {
    const secret = input.secret?.trim() ?? "";
    if (secret.length === 0) {
      return {
        mode: "misconfigured",
        configuredMode: "password",
        reason: "PIGEON_AUTH_SECRET is required when PIGEON_AUTH_MODE=password.",
      };
    }

    return {
      mode: "password",
      secret,
      secureCookie: !input.isDev,
    };
  }

  return {
    mode: "misconfigured",
    configuredMode: effectiveMode,
    reason: `Unsupported PIGEON_AUTH_MODE "${effectiveMode}". Expected "access" or "password".`,
  };
};
