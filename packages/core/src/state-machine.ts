import type { CheckStatus, PingKind } from "@pigeon/contract";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { CronEvaluationOptions, ScheduleConfig, ScheduleError } from "./schedule.ts";
import { computeGraceDeadline, computeNextExpectedAt, toUtcDateTime } from "./schedule.ts";

/**
 * Minimal check state snapshot required by the pure evaluator and ping
 * state-machine helpers.
 *
 * Invariants (matching D1 `checks` table constraints):
 * - `new`    : `nextDeadlineAt === null` (waits for first ping; never alerts)
 * - `paused` : `nextDeadlineAt === null` (skipped by sweeps)
 * - `down`   : `nextDeadlineAt === null` (already alerted; never re-alerts)
 * - `up`     : `nextDeadlineAt !== null` (expected ping deadline, or earlier
 *              in-flight `/start` timeout if a job started early)
 * - `grace`  : `nextDeadlineAt !== null` (grace window expiration deadline)
 */
export interface CheckState {
  readonly status: CheckStatus;
  readonly schedule: ScheduleConfig;
  readonly lastPingAt: DateTime.Utc | null;
  readonly lastStartAt: DateTime.Utc | null;
  readonly nextDeadlineAt: DateTime.Utc | null;
  readonly currentIncidentId: string | null;
}

/**
 * Inbound ping event modeled independently of HTTP transport.
 */
export type PingEvent =
  | { readonly kind: "success" }
  | { readonly kind: "start" }
  | { readonly kind: "fail" }
  | { readonly kind: "exit_code"; readonly exitCode: number };

export type AlertTransitionKind = "down" | "recovery";

export interface SweepTransition {
  readonly changed: boolean;
  readonly previousStatus: CheckStatus;
  readonly nextStatus: CheckStatus;
  readonly nextDeadlineAt: DateTime.Utc | null;
  readonly alert: "down" | null;
}

export interface PingTransition {
  readonly changed: boolean;
  readonly previousStatus: CheckStatus;
  readonly nextStatus: CheckStatus;
  readonly lastPingAt: DateTime.Utc | null;
  readonly lastStartAt: DateTime.Utc | null;
  readonly nextDeadlineAt: DateTime.Utc | null;
  readonly durationMs: number | null;
  readonly alert: AlertTransitionKind | null;
  /**
   * For a `"recovery"` alert, carries the incident ID that just resolved so
   * callers can deduplicate recovery notifications against the same incident.
   */
  readonly resolvedIncidentId: string | null;
}

/**
 * Computes elapsed milliseconds between a prior `/start` ping and a finishing
 * ping (`success`, `fail`, or `exit_code`). Clamps negative deltas (clock skew)
 * to `0` so the result always satisfies `duration_ms >= 0`.
 */
export const computeRunDurationMs = (
  lastStartAt: DateTime.Utc | null,
  finishedAt: DateTime.Utc,
): number | null => {
  if (lastStartAt === null) {
    return null;
  }
  const delta = finishedAt.epochMilliseconds - lastStartAt.epochMilliseconds;
  return delta > 0 ? delta : 0;
};

const minUtc = (a: DateTime.Utc, b: DateTime.Utc): DateTime.Utc =>
  a.epochMilliseconds <= b.epochMilliseconds ? a : b;

/**
 * Pure dead-man's-switch sweep evaluator.
 *
 * Boundary semantics:
 * - Deadlines are inclusive: at `now === nextDeadlineAt`, the check is still on
 *   time / within grace (`changed: false`).
 * - Once `now > nextDeadlineAt`:
 *   - `up` transitions to `grace` with `nextDeadlineAt = min(expectedAt + grace, startDeadline)`
 *     if grace has not expired, or directly to `down` (`nextDeadlineAt = null`,
 *     `alert = "down"`) if grace has already expired (including `graceSeconds === 0`
 *     or an in-flight `/start` whose grace window has elapsed).
 *   - `grace` transitions to `down` (`nextDeadlineAt = null`, `alert = "down"`).
 * - `new`, `paused`, and `down` never transition and never emit alerts.
 */
export const evaluateSweep = (
  state: CheckState,
  nowInput: DateTime.DateTime.Input,
): Effect.Effect<SweepTransition, ScheduleError> =>
  Effect.gen(function* () {
    const now = yield* toUtcDateTime(nowInput);

    if (
      state.status === "new" ||
      state.status === "paused" ||
      state.status === "down" ||
      state.nextDeadlineAt === null
    ) {
      return {
        changed: false,
        previousStatus: state.status,
        nextStatus: state.status,
        nextDeadlineAt: state.nextDeadlineAt,
        alert: null,
      };
    }

    // Check if an in-flight `/start` run has already exceeded its grace window.
    const startDeadline =
      state.lastStartAt !== null
        ? yield* computeGraceDeadline(state.lastStartAt, state.schedule.graceSeconds)
        : null;

    if (startDeadline !== null && now.epochMilliseconds > startDeadline.epochMilliseconds) {
      return {
        changed: true,
        previousStatus: state.status,
        nextStatus: "down",
        nextDeadlineAt: null,
        alert: "down",
      };
    }

    // Deadline not yet passed (inclusive boundary: `now <= nextDeadlineAt`).
    if (now.epochMilliseconds <= state.nextDeadlineAt.epochMilliseconds) {
      return {
        changed: false,
        previousStatus: state.status,
        nextStatus: state.status,
        nextDeadlineAt: state.nextDeadlineAt,
        alert: null,
      };
    }

    if (state.status === "up") {
      const graceEndsAt = yield* computeGraceDeadline(
        state.nextDeadlineAt,
        state.schedule.graceSeconds,
      );
      const effectiveGraceEndsAt =
        startDeadline !== null ? minUtc(graceEndsAt, startDeadline) : graceEndsAt;

      if (now.epochMilliseconds > effectiveGraceEndsAt.epochMilliseconds) {
        return {
          changed: true,
          previousStatus: "up",
          nextStatus: "down",
          nextDeadlineAt: null,
          alert: "down",
        };
      }

      return {
        changed: true,
        previousStatus: "up",
        nextStatus: "grace",
        nextDeadlineAt: effectiveGraceEndsAt,
        alert: null,
      };
    }

    // `status === "grace"` and `now > nextDeadlineAt` -> grace has expired.
    return {
      changed: true,
      previousStatus: "grace",
      nextStatus: "down",
      nextDeadlineAt: null,
      alert: "down",
    };
  });

export const isFailurePing = (ping: {
  readonly kind: PingKind;
  readonly exitCode?: number | null;
}): boolean => ping.kind === "fail" || (ping.kind === "exit_code" && ping.exitCode !== 0);

/**
 * Pure inbound ping state transition helper.
 *
 * Rules:
 * - `paused` checks stay `paused` with `nextDeadlineAt = null` and emit no alerts.
 * - `start` records `lastStartAt = now` without completing a run:
 *   - For `up` or `grace`, tightens `nextDeadlineAt` to `min(nextDeadlineAt, now + graceSeconds)`
 *     so a started job that never finishes times out after `graceSeconds`.
 *   - For `new` or `down`, preserves status and `nextDeadlineAt = null`.
 * - `success` (or `exit_code` with `exitCode === 0`):
 *   - Computes `durationMs` from `lastStartAt` (if set), clears `lastStartAt`,
 *     updates `lastPingAt = now`, transitions to `up`, and sets
 *     `nextDeadlineAt = computeNextExpectedAt(schedule, now)`.
 *   - Emits `alert = "recovery"` (with `resolvedIncidentId`) when recovering
 *     from `down`.
 * - `fail` (or `exit_code` with `exitCode !== 0`):
 *   - Computes `durationMs` from `lastStartAt` (if set), clears `lastStartAt`,
 *     updates `lastPingAt = now`, transitions to `down` with `nextDeadlineAt = null`.
 *   - Emits `alert = "down"` only when transitioning into `down` from a
 *     non-`down` state (never duplicates alerts when already `down`).
 */
export const applyPing = (
  state: CheckState,
  event: PingEvent,
  nowInput: DateTime.DateTime.Input,
  options?: CronEvaluationOptions,
): Effect.Effect<PingTransition, ScheduleError> =>
  Effect.gen(function* () {
    const now = yield* toUtcDateTime(nowInput);

    if (state.status === "paused") {
      return {
        changed: false,
        previousStatus: "paused",
        nextStatus: "paused",
        lastPingAt: state.lastPingAt,
        lastStartAt: state.lastStartAt,
        nextDeadlineAt: null,
        durationMs: null,
        alert: null,
        resolvedIncidentId: null,
      };
    }

    if (event.kind === "start") {
      const startDeadline = yield* computeGraceDeadline(now, state.schedule.graceSeconds);
      const nextDeadlineAt =
        (state.status === "up" || state.status === "grace") && state.nextDeadlineAt !== null
          ? minUtc(state.nextDeadlineAt, startDeadline)
          : state.nextDeadlineAt;

      return {
        changed: true,
        previousStatus: state.status,
        nextStatus: state.status,
        lastPingAt: state.lastPingAt,
        lastStartAt: now,
        nextDeadlineAt,
        durationMs: null,
        alert: null,
        resolvedIncidentId: null,
      };
    }

    const durationMs = computeRunDurationMs(state.lastStartAt, now);

    if (isFailurePing(event)) {
      const wasDown = state.status === "down";
      return {
        changed: true,
        previousStatus: state.status,
        nextStatus: "down",
        lastPingAt: now,
        lastStartAt: null,
        nextDeadlineAt: null,
        durationMs,
        alert: wasDown ? null : "down",
        resolvedIncidentId: null,
      };
    }

    // Success ping (`kind === "success"` or `exit_code === 0`).
    const nextExpectedAt = yield* computeNextExpectedAt(state.schedule, now, options);
    const wasDown = state.status === "down";

    return {
      changed: true,
      previousStatus: state.status,
      nextStatus: "up",
      lastPingAt: now,
      lastStartAt: null,
      nextDeadlineAt: nextExpectedAt,
      durationMs,
      alert: wasDown ? "recovery" : null,
      resolvedIncidentId: wasDown ? state.currentIncidentId : null,
    };
  });

export type { CheckStatus, PingKind };
