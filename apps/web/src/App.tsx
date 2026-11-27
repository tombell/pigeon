import type { HealthResponse } from "@pigeon/contract";
import { makePigeonClient } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";

type HealthState =
  | { kind: "loading" }
  | { kind: "ok"; data: HealthResponse }
  | { kind: "error"; message: string };

export function App() {
  const [health, setHealth] = useState<HealthState>({ kind: "loading" });

  useEffect(() => {
    let active = true;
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

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Pigeon</h1>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            Cloudflare Workers + D1
          </span>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-300">
          Self-hostable dead-man&apos;s-switch monitoring for backups and cron jobs, running on the
          Cloudflare Free Tier.
        </p>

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
