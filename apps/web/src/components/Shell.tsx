import type { ComponentChildren, TargetedMouseEvent } from "preact";

import type { SessionResponse } from "../lib/auth.ts";
import { logoutSession } from "../lib/auth.ts";
import type { AppRoute } from "../lib/router.ts";
import type { HealthResponse } from "../lib/schemas.ts";
import { PigeonMark } from "./ui.tsx";

export type HealthState =
  | { readonly kind: "loading" }
  | { readonly kind: "ok"; readonly data: HealthResponse }
  | { readonly kind: "error"; readonly message: string };

export function Shell({
  route,
  navigate,
  session,
  health,
  children,
}: {
  readonly route: AppRoute;
  readonly navigate: (to: string) => void;
  readonly session: SessionResponse | null;
  readonly health: HealthState;
  readonly children: ComponentChildren;
}) {
  const isChecksActive =
    route.kind === "overview" ||
    route.kind === "check-detail" ||
    route.kind === "check-new" ||
    route.kind === "check-edit";
  const isChannelsActive = route.kind === "channels";

  const handleLinkClick = (to: string) => (event: TargetedMouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-5">
            <a
              href="/"
              onClick={handleLinkClick("/")}
              className="flex items-center gap-2.5 text-white transition hover:text-emerald-300"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                <PigeonMark className="h-5 w-5" />
              </span>
              <span className="text-base font-semibold tracking-tight">Pigeon</span>
            </a>

            <nav aria-label="Primary" className="flex items-center gap-1">
              <a
                href="/"
                onClick={handleLinkClick("/")}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  isChecksActive
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                }`}
              >
                Checks
              </a>
              <a
                href="/channels"
                onClick={handleLinkClick("/channels")}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  isChannelsActive
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                }`}
              >
                Channels
              </a>
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {health.kind === "ok" && (
              <span
                title={`API: ${health.data.status} · D1: ${health.data.database}${health.data.schemaVersion ? ` · schema ${health.data.schemaVersion}` : ""}`}
                className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                  health.data.status === "ok"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health.data.status === "ok" ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                {health.data.status === "ok" ? "Worker healthy" : "Worker degraded"}
              </span>
            )}

            {session?.authenticated && (
              <span className="hidden rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-300 md:inline-flex">
                {session.mode === "access"
                  ? (session.email ?? "Cloudflare Access")
                  : "Session Auth"}
              </span>
            )}

            <a
              href="/checks/new"
              onClick={handleLinkClick("/checks/new")}
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 sm:text-sm"
            >
              + New check
            </a>

            {session?.authenticated && session.mode === "password" && (
              <button
                type="button"
                onClick={() => {
                  void logoutSession();
                }}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
