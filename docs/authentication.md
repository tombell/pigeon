# Authentication & security

Pigeon is designed for a single self-hosted operator. Authentication is enforced inside the API Worker middleware — not just the dashboard — and **fails closed** whenever credentials are missing, invalid, or misconfigured. Exactly one authentication mode is active in a given deployment (`PIGEON_AUTH_MODE=access` or `PIGEON_AUTH_MODE=password`).

Setup steps for Cloudflare Access and password mode are in the [README](../README.md#securing-the-dashboard).

## Cloudflare Access (`PIGEON_AUTH_MODE=access`)

On deploy, Alchemy provisions a self-hosted `PigeonAccess` application for `PIGEON_DOMAIN` with an **Allow** policy for `PIGEON_ACCESS_ALLOWED_EMAILS` (or adopts an existing application via `PIGEON_ACCESS_APP_ID`), ensures the Access application is ready before publishing the custom domain, disables `workers.dev` and version-preview URLs, and wires the application's `aud` output directly into the Worker's `PIGEON_ACCESS_AUD` binding.

On every protected request, the Worker still performs full defense-in-depth verification of the `Cf-Access-Jwt-Assertion` RS256 signature against `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` using Web Crypto, validates `iss`, `aud`, `exp`, `nbf`, and the `PIGEON_ACCESS_ALLOWED_EMAILS` email allowlist, and rejects missing or invalid tokens with `401 Unauthorized`.

## Password mode (`PIGEON_AUTH_MODE=password`)

- Visiting any protected dashboard route while signed out redirects to `/login`.
- Submitting `PIGEON_AUTH_SECRET` via `/login` (`POST /api/auth/login`) sets a signed `pigeon_session` cookie (`HttpOnly`, `SameSite=Lax`, and `Secure` in production).
- Clicking **Sign out** (`POST /api/auth/logout`) clears the cookie immediately.
- Password login is automatically disabled when `PIGEON_AUTH_MODE=access` is active.

## Route separation

| Path                                                       | Access policy                                                | Notes                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `/ping/*`                                                  | **Ping key** plus optional source IP restriction at the edge | Set `PIGEON_PING_ALLOWED_IP` for the custom domain. Scripts use the same ping URL in either mode.                                |
| `/api/health`                                              | **Public**                                                   | Returns service/database health without operator data.                                                                           |
| `/api/auth/session`, `/api/auth/login`, `/api/auth/logout` | **Auth surface**                                             | Session status, password login (`password` mode only), and cookie logout.                                                        |
| `/api/*` (all other endpoints)                             | **Protected**                                                | Returns `401` with `@pigeon/contract` `Unauthorized` JSON (`{ "_tag": "Unauthorized", "message": "..." }`) when unauthenticated. |
| `/login` and `/assets/*`                                   | **Public in `password` mode** (`/assets/*` always reachable) | Keeps login page assets loadable before sign-in.                                                                                 |
| `/` and other SPA routes                                   | **Protected**                                                | Redirects to `/login` in `password` mode; returns `401` in `access` mode when unauthenticated.                                   |

## Security headers

The Worker enforces same-origin checks on state-changing `/api/*` requests and attaches `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy` (on HTML routes), `Cache-Control: no-store` (on API responses), and `Strict-Transport-Security` (in production).
