import { useStore } from "@nanostores/preact";
import { useMemo } from "preact/hooks";

import type { HealthState } from "./components/Shell.tsx";
import { Shell } from "./components/Shell.tsx";
import { ErrorBanner } from "./components/ui.tsx";
import { formatApiError } from "./lib/api.ts";
import type { SessionState } from "./lib/auth.ts";
import { getPublicBaseUrl } from "./lib/config.ts";
import { $router } from "./lib/router.ts";
import { $health, $session } from "./lib/stores.ts";
import { ChannelsView } from "./views/ChannelsView.tsx";
import { CheckDetailView } from "./views/CheckDetailView.tsx";
import { CheckFormView } from "./views/CheckFormView.tsx";
import { ChecksOverviewView } from "./views/ChecksOverviewView.tsx";
import { LoginView } from "./views/LoginView.tsx";

export function App() {
  const page = useStore($router);
  const sessionResult = useStore($session);
  const healthResult = useStore($health);
  const publicBaseUrl = useMemo(() => getPublicBaseUrl(), []);

  const session: SessionState = sessionResult.data
    ? { kind: "ready", data: sessionResult.data }
    : sessionResult.error
      ? { kind: "error", message: formatApiError(sessionResult.error) }
      : { kind: "loading" };
  const health: HealthState = healthResult.data
    ? { kind: "ok", data: healthResult.data }
    : healthResult.error
      ? { kind: "error", message: formatApiError(healthResult.error) }
      : { kind: "loading" };

  const showPasswordLogin =
    session.kind === "ready" &&
    session.data.mode === "password" &&
    (!session.data.authenticated || page?.route === "login");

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
    <Shell page={page} session={readySession} health={health}>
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
      ) : page?.route === "checkNew" ? (
        <CheckFormView />
      ) : page?.route === "checkEdit" ? (
        <CheckFormView checkId={page.params.id} />
      ) : page?.route === "checkDetail" ? (
        <CheckDetailView checkId={page.params.id} publicBaseUrl={publicBaseUrl} />
      ) : page?.route === "channels" ? (
        <ChannelsView />
      ) : (
        <ChecksOverviewView publicBaseUrl={publicBaseUrl} />
      )}
    </Shell>
  );
}
