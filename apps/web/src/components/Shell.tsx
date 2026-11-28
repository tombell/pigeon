import type { ComponentChildren } from "preact";

import type { SessionResponse } from "../lib/auth.ts";
import { logoutSession } from "../lib/auth.ts";
import type { AppPage } from "../lib/router.ts";
import { paths } from "../lib/router.ts";

export function Shell({
  page,
  session,
  children,
}: {
  readonly page: AppPage | undefined;
  readonly session: SessionResponse | null;
  readonly children: ComponentChildren;
}) {
  const isChannelsActive = page?.route === "channels";
  const isChecksActive = !isChannelsActive;

  return (
    <div className="min-h-screen bg-board-deep font-board text-board-ink">
      <header className="sticky top-0 z-30 border-b border-board-edge bg-board-deep/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-5">
            <a
              href={paths.overview()}
              className="flex items-center gap-2.5 text-board-ink transition hover:text-board-amber"
            >
              <img
                src="/pigeon-icon.png"
                alt=""
                width={32}
                height={32}
                className="h-8 w-8 rounded-lg"
              />
              <span className="text-sm font-bold tracking-[0.28em]">PIGEON</span>
            </a>

            <nav aria-label="Primary" className="flex items-center gap-1">
              <a
                href={paths.overview()}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium tracking-[0.16em] uppercase transition ${
                  isChecksActive
                    ? "bg-board-selected text-board-ink"
                    : "text-board-dim hover:bg-board-hover hover:text-board-ink"
                }`}
              >
                Checks
              </a>
              <a
                href={paths.channels()}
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
            {session?.authenticated && session.mode === "access" && (
              <span className="hidden rounded-full border border-board-edge bg-board px-2.5 py-1 text-xs text-board-ink md:inline-flex">
                {session.email ?? "Cloudflare Access"}
              </span>
            )}

            <a
              href={paths.checkNew()}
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
                className="rounded-lg border border-board-edge px-3 py-1.5 text-xs font-medium text-board-ink transition hover:border-board-faint"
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
