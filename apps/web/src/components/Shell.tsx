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
    <div className="min-h-screen bg-board-deep font-board text-board-ink">
      <header className="sticky top-0 z-30 border-b border-board-edge bg-board-deep/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-5">
            <a
              href="/"
              onClick={handleLinkClick("/")}
              className="flex items-center gap-2.5 text-board-ink transition hover:text-board-amber"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-board-amber/30 bg-board-amber/10 text-board-amber">
                <PigeonMark className="h-5 w-5" />
              </span>
              <span className="font-board text-sm font-bold tracking-[0.28em]">PIGEON</span>
            </a>

            <nav aria-label="Primary" className="flex items-center gap-1">
              <a
                href="/"
                onClick={handleLinkClick("/")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium tracking-[0.16em] uppercase transition ${
                  isChecksActive
                    ? "bg-board-selected text-board-ink"
                    : "text-board-dim hover:bg-board-hover hover:text-board-ink"
                }`}
              >
                Checks
              </a>
              <a
                href="/channels"
                onClick={handleLinkClick("/channels")}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium tracking-[0.16em] uppercase transition ${
                  isChannelsActive
                    ? "bg-board-selected text-board-ink"
                    : "text-board-dim hover:bg-board-hover hover:text-board-ink"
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
                    ? "border-board-green/25 bg-board-green/10 text-board-green"
                    : "border-board-amber/30 bg-board-amber/10 text-board-amber"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health.data.status === "ok" ? "bg-board-green" : "bg-board-amber"
                  }`}
                />
                {health.data.status === "ok" ? "Worker healthy" : "Worker degraded"}
              </span>
            )}

            {session?.authenticated && (
              <span className="hidden rounded-full border border-board-edge bg-board px-2.5 py-1 text-xs text-board-ink md:inline-flex">
                {session.mode === "access"
                  ? (session.email ?? "Cloudflare Access")
                  : "Session Auth"}
              </span>
            )}

            <a
              href="/checks/new"
              onClick={handleLinkClick("/checks/new")}
              className="rounded-lg bg-board-amber px-3 py-1.5 text-xs font-semibold text-board transition hover:brightness-110 sm:text-sm"
            >
              + New check
            </a>

            {session?.authenticated && session.mode === "password" && (
              <button
                type="button"
                onClick={() => {
                  void logoutSession();
                }}
                className="rounded-lg border border-board-edge px-3 py-1.5 text-xs font-medium text-board-ink transition hover:border-board-faint hover:text-board-ink"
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
