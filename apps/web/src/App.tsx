import { useEffect, useMemo, useState } from "preact/hooks";

import type { HealthState } from "./components/Shell.tsx";
import { Shell } from "./components/Shell.tsx";
import { ErrorBanner } from "./components/ui.tsx";
import { createPigeonApiRunner, formatApiError } from "./lib/api.ts";
import type { SessionState } from "./lib/auth.ts";
import { buildLoginRedirectUrl, fetchAuthSession } from "./lib/auth.ts";
import { getApiBaseUrl, getPublicBaseUrl } from "./lib/config.ts";
import { useAppRoute } from "./lib/router.ts";
import { ChannelsView } from "./views/ChannelsView.tsx";
import { CheckDetailView } from "./views/CheckDetailView.tsx";
import { CheckFormView } from "./views/CheckFormView.tsx";
import { ChecksOverviewView } from "./views/ChecksOverviewView.tsx";
import { LoginView } from "./views/LoginView.tsx";

export function App() {
  const { route, navigate } = useAppRoute();
  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const [health, setHealth] = useState<HealthState>({ kind: "loading" });

  const apiBaseUrl = useMemo(() => getApiBaseUrl(), []);
  const publicBaseUrl = useMemo(() => getPublicBaseUrl(), []);
  const sessionMode = session.kind === "ready" ? session.data.mode : null;

  const api = useMemo(
    () =>
      createPigeonApiRunner({
        baseUrl: apiBaseUrl,
        onUnauthorized: () => {
          if (sessionMode === "password") {
            const target = buildLoginRedirectUrl(window.location.pathname, window.location.search);
            window.location.assign(target);
          } else {
            setSession((prev) =>
              prev.kind === "ready"
                ? { kind: "ready", data: { ...prev.data, authenticated: false } }
                : prev,
            );
          }
        },
      }),
    [apiBaseUrl, sessionMode],
  );

  useEffect(() => {
    let active = true;

    fetchAuthSession()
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

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    api
      .run((client) => client.health.check())
      .then((data) => {
        if (active) {
          setHealth({ kind: "ok", data });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setHealth({
            kind: "error",
            message: formatApiError(error),
          });
        }
      });

    return () => {
      active = false;
    };
  }, [api]);

  const showPasswordLogin =
    session.kind === "ready" &&
    session.data.mode === "password" &&
    (!session.data.authenticated || route.kind === "login");

  if (showPasswordLogin) {
    return <LoginView />;
  }

  if (session.kind === "loading") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16 text-center text-sm text-slate-400">
        Loading Pigeon...
      </main>
    );
  }

  const readySession = session.kind === "ready" ? session.data : null;

  return (
    <Shell route={route} navigate={navigate} session={readySession} health={health}>
      {session.kind === "error" && (
        <div className="mb-6">
          <ErrorBanner message={`Session check failed: ${session.message}`} />
        </div>
      )}

      {readySession && !readySession.authenticated ? (
        <section className="mx-auto max-w-lg rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
          <h1 className="text-base font-semibold text-amber-100">Authentication required</h1>
          <p className="mt-2 leading-6">
            {readySession.mode === "access"
              ? "Cloudflare Access authentication is required to view and manage checks. Ensure you are accessing Pigeon through your Cloudflare Access-protected hostname."
              : "Authentication is not configured. Check PIGEON_AUTH_MODE and credentials in your deployment configuration."}
          </p>
        </section>
      ) : route.kind === "check-new" ? (
        <CheckFormView api={api} navigate={navigate} />
      ) : route.kind === "check-edit" ? (
        <CheckFormView api={api} checkId={route.id} navigate={navigate} />
      ) : route.kind === "check-detail" ? (
        <CheckDetailView
          api={api}
          checkId={route.id}
          publicBaseUrl={publicBaseUrl}
          navigate={navigate}
        />
      ) : route.kind === "channels" ? (
        <ChannelsView api={api} />
      ) : (
        <ChecksOverviewView api={api} publicBaseUrl={publicBaseUrl} navigate={navigate} />
      )}
    </Shell>
  );
}
