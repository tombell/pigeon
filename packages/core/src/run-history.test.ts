import { describe, expect, it } from "vitest";

import type { RunPing } from "./run-history.ts";
import { buildRunHistory } from "./run-history.ts";

const ping = (overrides: Partial<RunPing>): RunPing => ({
  kind: "success",
  exitCode: null,
  durationMs: null,
  priorStatus: "up",
  receivedAt: "2026-11-27T03:00:00.000Z",
  ...overrides,
});

const outcomes = (input: Parameters<typeof buildRunHistory>[0]) =>
  buildRunHistory(input).map((run) => run.outcome);

describe("buildRunHistory", () => {
  it("classifies on-time, late, and failed runs from finishing pings", () => {
    expect(
      outcomes({
        pings: [
          ping({}),
          ping({ priorStatus: "grace" }),
          ping({ kind: "exit_code", exitCode: 2 }),
          ping({ kind: "exit_code", exitCode: 0 }),
          ping({ kind: "fail" }),
          ping({ priorStatus: null }),
        ],
        status: "up",
        statusChangedAt: "2026-11-27T03:00:00.000Z",
        limit: 14,
      }),
    ).toEqual(["ok", "late", "fail", "ok", "fail", "ok"]);
  });

  it("infers a missed run when a ping recovers a check that went down silently", () => {
    expect(
      outcomes({
        pings: [ping({}), ping({ priorStatus: "down" })],
        status: "up",
        statusChangedAt: "2026-11-27T03:00:00.000Z",
        limit: 14,
      }),
    ).toEqual(["ok", "missed", "ok"]);
  });

  it("does not infer a missed run when the check was down because the job reported a failure", () => {
    expect(
      outcomes({
        pings: [ping({ kind: "fail" }), ping({ priorStatus: "down" })],
        status: "up",
        statusChangedAt: "2026-11-27T03:00:00.000Z",
        limit: 14,
      }),
    ).toEqual(["fail", "ok"]);
  });

  it("ends with a missed run timed at the outage when the check is down now", () => {
    const runs = buildRunHistory({
      pings: [ping({})],
      status: "down",
      statusChangedAt: "2026-11-28T03:30:00.000Z",
      limit: 14,
    });

    expect(runs.at(-1)).toEqual({
      outcome: "missed",
      at: "2026-11-28T03:30:00.000Z",
      exitCode: null,
      durationMs: null,
    });
  });

  it("uses the extra context ping without returning more than the limit", () => {
    expect(
      outcomes({
        pings: [ping({ kind: "fail" }), ping({ priorStatus: "down" }), ping({})],
        status: "up",
        statusChangedAt: "2026-11-27T03:00:00.000Z",
        limit: 2,
      }),
    ).toEqual(["ok", "ok"]);
  });
});
