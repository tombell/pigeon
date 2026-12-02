import { useStore } from "@nanostores/preact";
import { useMemo } from "preact/hooks";

import { ErrorBanner } from "./components/ErrorBanner.tsx";
import { Shell } from "./components/Shell.tsx";
import {
  ChannelsViewSkeleton,
  CheckDetailSkeleton,
  CheckFormSkeleton,
  ChecksOverviewSkeleton,
} from "./components/Skeleton.tsx";
import { formatApiError } from "./lib/api.ts";
import type { SessionState } from "./lib/auth.ts";
import { getPublicBaseUrl } from "./lib/config.ts";
import { $router } from "./lib/router.ts";
import { $session } from "./lib/stores.ts";
import { useDelayedLoading } from "./lib/useDelayedLoading.ts";
import { ChannelsView } from "./views/ChannelsView.tsx";
import { CheckDetailView } from "./views/CheckDetailView.tsx";
import { CheckFormView } from "./views/CheckFormView.tsx";
import { ChecksOverviewView } from "./views/ChecksOverviewView.tsx";
import { LoginView } from "./views/LoginView.tsx";

export function App() {
  const page = useStore($router);
  const sessionResult = useStore($session);
  const publicBaseUrl = useMemo(() => getPublicBaseUrl(), []);

  const session: SessionState = sessionResult.data
    ? { kind: "ready", data: sessionResult.data }
    : sessionResult.error
      ? { kind: "error", message: formatApiError(sessionResult.error) }
      : { kind: "loading" };
  const showSessionSkeleton = useDelayedLoading(session.kind === "loading");

  const showPasswordLogin =
    session.kind === "ready" &&
    session.data.mode === "password" &&
    (!session.data.authenticated || page?.route === "login");

  if (showPasswordLogin || (session.kind === "loading" && page?.route === "login")) {
    return <LoginView />;
  }

  const readySession = session.kind === "ready" ? session.data : null;

  return (
    <Shell page={page} session={readySession}>
      {session.kind === "error" && (
        <div className="mb-6">
          <ErrorBanner message={`Session check failed: ${session.message}`} />
        </div>
      )}

      {session.kind === "loading" ? (
        showSessionSkeleton ? (
          page?.route === "checkNew" ? (
            <CheckFormSkeleton isEditing={false} />
          ) : page?.route === "checkEdit" ? (
            <CheckFormSkeleton isEditing={true} />
          ) : page?.route === "checkDetail" ? (
            <CheckDetailSkeleton />
          ) : page?.route === "channels" ? (
            <ChannelsViewSkeleton />
          ) : (
            <ChecksOverviewSkeleton />
          )
        ) : null
      ) : readySession && !readySession.authenticated ? (
        <section className="mx-auto max-w-lg rounded-2xl border border-board-amber/30 bg-board-amber/10 p-6 text-sm text-board-amber">
          <h1 className="text-base font-semibold text-board-amber">Authentication required</h1>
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
        <ChecksOverviewView />
      )}
    </Shell>
  );
}
