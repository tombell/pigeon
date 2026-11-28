import type { CheckStatus, RunHistoryEntry } from "@pigeon/contract";

/**
 * A ping that finished a run (`success`, `fail`, or `exit_code`), as stored in D1.
 */
export interface RunPing {
  readonly kind: "success" | "fail" | "exit_code";
  readonly exitCode: number | null;
  readonly durationMs: number | null;
  /** Check status when the ping arrived; `null` for pings stored before it was recorded. */
  readonly priorStatus: CheckStatus | null;
  readonly receivedAt: string;
}

export interface RunHistoryInput {
  /** Finishing pings, oldest first. Pass one more than `limit` so the oldest run has context. */
  readonly pings: ReadonlyArray<RunPing>;
  readonly status: CheckStatus;
  readonly statusChangedAt: string;
  readonly limit: number;
}

const isFailure = (ping: RunPing): boolean =>
  ping.kind === "fail" || (ping.kind === "exit_code" && ping.exitCode !== 0);

/**
 * Derives a check's recent run outcomes from its finishing pings.
 *
 * A `missed` run is inferred where the check went `down` without the job reporting a failure:
 * either a ping that arrived while the check was `down` after a non-failed run, or a check that
 * is `down` right now. Consecutive missed runs collapse into one entry, because the check only
 * goes `down` once per incident.
 *
 * Returns at most `limit` entries, oldest first.
 */
export const buildRunHistory = (input: RunHistoryInput): Array<RunHistoryEntry> => {
  const runs: Array<RunHistoryEntry> = [];
  const lastOutcome = () => runs.at(-1)?.outcome;

  for (const ping of input.pings) {
    const previous = lastOutcome();
    if (ping.priorStatus === "down" && previous !== undefined && previous !== "fail") {
      runs.push({ outcome: "missed", at: null, exitCode: null, durationMs: null });
    }

    runs.push({
      outcome: isFailure(ping) ? "fail" : ping.priorStatus === "grace" ? "late" : "ok",
      at: ping.receivedAt,
      exitCode: ping.exitCode,
      durationMs: ping.durationMs,
    });
  }

  const previous = lastOutcome();
  if (input.status === "down" && previous !== "fail" && previous !== "missed") {
    runs.push({ outcome: "missed", at: input.statusChangedAt, exitCode: null, durationMs: null });
  }

  return runs.slice(-input.limit);
};
