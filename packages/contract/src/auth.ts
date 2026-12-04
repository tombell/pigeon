import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { Unauthorized } from "./errors.ts";

// ---------------------------------------------------------------------------
// Dashboard session endpoints (`/api/auth/*`)
//
// The Worker's auth middleware serves these routes itself, ahead of the
// authenticated `PigeonApi`, because they run before a session exists and set
// or clear the session cookie. They are described here so the dashboard and
// the Worker share one set of Schemas. Build a client for them with
// `HttpApiClient.fromGroup(AuthGroup)`.
// ---------------------------------------------------------------------------

export const AuthMode = Schema.Literals(["access", "password", "misconfigured"]);
export type AuthMode = typeof AuthMode.Type;

/**
 * Who the dashboard is signed in as, and how the deployment authenticates.
 * `email` is present for Cloudflare Access sessions that carry one.
 */
export const AuthSession = Schema.Struct({
  authenticated: Schema.Boolean,
  mode: AuthMode,
  email: Schema.optional(Schema.String),
}).annotate({ identifier: "AuthSession" });
export type AuthSession = typeof AuthSession.Type;

/**
 * Password login request. `secret` is accepted as an alias for `password`.
 */
export const LoginPayload = Schema.Struct({
  password: Schema.optional(Schema.String),
  secret: Schema.optional(Schema.String),
});
export type LoginPayload = typeof LoginPayload.Type;

export const LogoutResponse = Schema.Struct({
  authenticated: Schema.Literal(false),
});
export type LogoutResponse = typeof LogoutResponse.Type;

export const AuthGroup = HttpApiGroup.make("auth")
  .add(
    HttpApiEndpoint.get("session", "/api/auth/session", {
      success: AuthSession,
    }),
  )
  .add(
    HttpApiEndpoint.post("login", "/api/auth/login", {
      payload: LoginPayload,
      success: AuthSession,
      error: Unauthorized,
    }),
  )
  .add(
    HttpApiEndpoint.post("logout", "/api/auth/logout", {
      success: LogoutResponse,
    }),
  );
