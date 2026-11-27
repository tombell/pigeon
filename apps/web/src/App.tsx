import type { HealthResponse } from "@pigeon/contract";
import { makePigeonClient } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

type HealthState =
  | { kind: "loading" }
  | { kind: "ok"; data: HealthResponse }
  | { kind: "error"; message: string };

const SessionResponseSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  mode: Schema.Literals(["access", "password", "misconfigured"]),
  email: Schema.optional(Schema.String),
});

type SessionResponse = typeof SessionResponseSchema.Type;

const ErrorMessageSchema = Schema.Struct({
  message: Schema.optional(Schema.String),
});

type SessionState =
  | { kind: "loading" }
  | { kind: "ready"; data: SessionResponse }
  | { kind: "error"; message: string };

const getSafeNextPath = (): string => {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("next")?.trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.charCodeAt(1) === 92) {
    return "/";
  }
  return raw;
};

const logout = async (): Promise<void> => {
  await fetch("/api/auth/logout", {
    method: "POST",
    credentials: "same-origin",
  });
  window.location.assign("/login");
};

export function App() {
  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const [health, setHealth] = useState<HealthState>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;

    fetch("/api/auth/session", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const raw: unknown = await response.json();
        return Schema.decodeUnknownSync(SessionResponseSchema)(raw);
      })
      .then((data) => {
        if (active) {
          setSession({ kind: "ready", data });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setSession({
            kind: "error",
            message: error instanceof Error ? error.message : "Failed to check session",
          });
        }
      });

    Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* makePigeonClient({ baseUrl: window.location.origin });
        return yield* client.health.check();
      }),
    )
      .then((data) => {
        if (active) {
          setHealth({ kind: "ok", data });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setHealth({
            kind: "error",
            message: error instanceof Error ? error.message : "Failed to reach API",
          });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginError(null);
    setSubmitting(true);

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
        setLoginError(
          Option.isSome(decoded) && decoded.value.message
            ? decoded.value.message
            : "Invalid password.",
        );
        setSubmitting(false);
        return;
      }

      window.location.assign(getSafeNextPath());
    } catch {
      setLoginError("Unable to reach the login endpoint.");
      setSubmitting(false);
    }
  };

  const isLoginRoute = window.location.pathname === "/login";
  const showPasswordLogin =
    session.kind === "ready" &&
    session.data.mode === "password" &&
    (!session.data.authenticated || isLoginRoute);

  if (showPasswordLogin) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Sign in to Pigeon</h1>
          <p className="mt-2 text-sm text-slate-300">
            Enter your configured operator secret to access the dashboard.
          </p>

          <form
            className="mt-6 space-y-4"
            onSubmit={(event) => {
              void handleLogin(event);
            }}
          >
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-400">
                Password / Secret
              </label>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                placeholder="Enter PIGEON_AUTH_SECRET"
              />
            </div>

            {loginError && <p className="text-sm text-rose-400">{loginError}</p>}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? "Signing in..." : "Sign in"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Pigeon</h1>
          <div className="flex items-center gap-2">
            {session.kind === "ready" && session.data.authenticated && (
              <span className="rounded-full border border-slate-700 bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-200">
                {session.data.mode === "access"
                  ? (session.data.email ?? "Cloudflare Access")
                  : "Session Auth"}
              </span>
            )}
            {session.kind === "ready" &&
              session.data.authenticated &&
              session.data.mode === "password" && (
                <button
                  type="button"
                  onClick={() => {
                    void logout();
                  }}
                  className="rounded-full border border-slate-700 px-3 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
                >
                  Sign out
                </button>
              )}
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              Cloudflare Workers + D1
            </span>
          </div>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Self-hostable dead-man&apos;s-switch monitoring for backups and cron jobs, running on the
          Cloudflare Free Tier.
        </p>

        {session.kind === "ready" && !session.data.authenticated && (
          <section className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            {session.data.mode === "access"
              ? "Cloudflare Access authentication is required to access operator APIs."
              : "Authentication is not configured. Check PIGEON_AUTH_MODE and credentials."}
          </section>
        )}

        <section className="mt-6 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
          <h2 className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Worker Health
          </h2>
          {health.kind === "loading" && (
            <p className="mt-2 text-sm text-slate-400">Checking /api/health...</p>
          )}
          {health.kind === "error" && (
            <p className="mt-2 text-sm text-rose-400">Error: {health.message}</p>
          )}
          {health.kind === "ok" && (
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-slate-400">Status</dt>
                <dd className="font-mono text-emerald-300">{health.data.status}</dd>
              </div>
              <div>
                <dt className="text-slate-400">D1 Database</dt>
                <dd className="font-mono text-emerald-300">{health.data.database}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Schema Version</dt>
                <dd className="font-mono text-slate-200">{health.data.schemaVersion ?? "none"}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Timestamp</dt>
                <dd className="font-mono text-slate-200">{health.data.timestamp}</dd>
              </div>
            </dl>
          )}
        </section>
      </div>
    </main>
  );
}
