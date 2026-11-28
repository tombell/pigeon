import type { CheckState, ScheduleConfig } from "@pigeon/core";
import {
  computeNotificationRetentionCutoff,
  computePingRetentionCutoff,
  evaluateSweep,
  formatUtcTimestamp,
  NOTIFICATION_RETENTION_POLICY,
  PING_RETENTION_POLICY,
  toUtcDateTime,
} from "@pigeon/core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import type { DownAlertEvent } from "./alerts.ts";
import { AlertDispatcher } from "./alerts.ts";

export type SqlRowValue = string | number | bigint | Uint8Array | null;
export type SqlRow = Readonly<Record<string, SqlRowValue>>;

/**
 * Structural prepared-statement contract satisfied by both Alchemy's D1
 * `PreparedStatement` and in-memory SQLite test adapters.
 */
export interface SweepPreparedStatement<Stmt, R = never> {
  bind(...values: ReadonlyArray<unknown>): Stmt;
  all(): Effect.Effect<{ readonly results: ReadonlyArray<SqlRow> }, unknown, R>;
  run(): Effect.Effect<{ readonly meta: { readonly changes?: number } }, unknown, R>;
}

/**
 * Structural database contract satisfied by Alchemy's `QueryDatabaseClient`
 * (with `R = RuntimeContext`) and test adapters (with `R = never`).
 */
export interface SweepDatabase<
  Stmt extends SweepPreparedStatement<Stmt, R> = SweepPreparedStatement<never, never>,
  R = never,
> {
  prepare(query: string): Stmt;
  batch(
    statements: Array<Stmt>,
  ): Effect.Effect<ReadonlyArray<{ readonly meta: { readonly changes?: number } }>, unknown, R>;
}

interface DueCheckRow {
  readonly id: string;
  readonly ping_key: string;
  readonly name: string;
  readonly schedule_type: "period" | "cron";
  readonly period_seconds: number | null;
  readonly cron_expr: string | null;
  readonly timezone: string | null;
  readonly grace_seconds: number;
  readonly status: "up" | "grace";
  readonly last_ping_at: string | null;
  readonly last_start_at: string | null;
  readonly next_deadline_at: string;
  readonly current_incident_id: string | null;
}

export interface SweepOptions {
  /** Instant at which the sweep is evaluated. Defaults to `new Date()`. */
  readonly now?: DateTime.DateTime.Input;
  /** Maximum due checks fetched and updated per D1 batch. Defaults to 50. */
  readonly batchSize?: number;
  /** Maximum batches processed per cron invocation to bound CPU/D1 usage. Defaults to 5. */
  readonly maxBatches?: number;
  /** Maximum expired pings deleted by global age cap per invocation. Defaults to 200. */
  readonly pruneAgeBatchSize?: number;
  /** Maximum checks inspected for per-check count pruning per invocation. Defaults to 25. */
  readonly prunePerCheckLimit?: number;
  /** Maximum expired notifications deleted per invocation. Defaults to 200. */
  readonly pruneNotificationsBatchSize?: number;
  /** Global ping age retention in days. Defaults to `PING_RETENTION_POLICY.maxAgeDays` (30). */
  readonly maxAgeDays?: number;
  /** Per-check ping count retention cap. Defaults to `PING_RETENTION_POLICY.maxPingsPerCheck` (100). */
  readonly maxPingsPerCheck?: number;
  /** Notification log age retention in days. Defaults to `NOTIFICATION_RETENTION_POLICY.maxAgeDays` (30). */
  readonly maxNotificationAgeDays?: number;
  /**
   * Override the default hourly retention pruning cadence (`now.minute === 0`).
   * Useful in tests to force pruning on any timestamp or explicitly skip it.
   */
  readonly forcePrune?: boolean;
  /** Incident ID generator used when a check transitions into `down`. */
  readonly generateIncidentId?: () => string;
}

export interface SweepSummary {
  readonly evaluatedAt: string;
  readonly inspected: number;
  readonly transitionedToGrace: number;
  readonly transitionedToDown: number;
  readonly alertsDispatched: number;
  readonly alertErrors: number;
  readonly prunedByAge: number;
  readonly prunedByCount: number;
  readonly prunedNotifications: number;
}

export const DEFAULT_SWEEP_OPTIONS = {
  batchSize: 50,
  maxBatches: 5,
  pruneAgeBatchSize: 200,
  prunePerCheckLimit: 25,
  pruneNotificationsBatchSize: 200,
  maxAgeDays: PING_RETENTION_POLICY.maxAgeDays,
  maxPingsPerCheck: PING_RETENTION_POLICY.maxPingsPerCheck,
  maxNotificationAgeDays: NOTIFICATION_RETENTION_POLICY.maxAgeDays,
} as const;

/**
 * Targeted query backed by the partial index `idx_checks_due_sweep`:
 *   ON checks (next_deadline_at, status)
 *   WHERE next_deadline_at IS NOT NULL AND status IN ('up', 'grace')
 */
export const DUE_CHECKS_QUERY = `
  SELECT
    id,
    ping_key,
    name,
    schedule_type,
    period_seconds,
    cron_expr,
    timezone,
    grace_seconds,
    status,
    last_ping_at,
    last_start_at,
    next_deadline_at,
    current_incident_id
  FROM checks
  WHERE next_deadline_at IS NOT NULL
    AND status IN ('up', 'grace')
    AND next_deadline_at < ?1
  ORDER BY next_deadline_at ASC
  LIMIT ?2
`;

/**
 * Optimistic-concurrency conditional update so concurrent or retried sweeps
 * never double-transition or emit duplicate down alerts.
 */
const TRANSITION_CHECK_UPDATE = `
  UPDATE checks
  SET
    status = ?1,
    next_deadline_at = ?2,
    current_incident_id = ?3,
    status_changed_at = ?4,
    updated_at = ?4
  WHERE id = ?5
    AND status = ?6
    AND next_deadline_at = ?7
`;

const PRUNE_PINGS_BY_AGE_DELETE = `
  DELETE FROM pings
  WHERE id IN (
    SELECT id FROM pings
    WHERE received_at < ?1
    ORDER BY received_at ASC
    LIMIT ?2
  )
`;

const FIND_CHECKS_OVER_PING_LIMIT_QUERY = `
  SELECT check_id
  FROM pings
  GROUP BY check_id
  HAVING COUNT(*) > ?1
  LIMIT ?2
`;

const PRUNE_PINGS_PER_CHECK_DELETE = `
  DELETE FROM pings
  WHERE check_id = ?1
    AND id NOT IN (
      SELECT id FROM pings
      WHERE check_id = ?1
      ORDER BY received_at DESC, id DESC
      LIMIT ?2
    )
`;

export const PRUNE_NOTIFICATIONS_BY_AGE_DELETE = `
  DELETE FROM notifications
  WHERE id IN (
    SELECT id FROM notifications
    WHERE created_at < ?1
    ORDER BY created_at ASC
    LIMIT ?2
  )
`;

const readString = (row: SqlRow, key: string): string | null => {
  const value = row[key];
  return typeof value === "string" ? value : null;
};

const readNumber = (row: SqlRow, key: string): number | null => {
  const value = row[key];
  return typeof value === "number" ? value : null;
};

const decodeDueCheckRow = (row: SqlRow): DueCheckRow | null => {
  const id = readString(row, "id");
  const pingKey = readString(row, "ping_key");
  const name = readString(row, "name");
  const scheduleType = readString(row, "schedule_type");
  const graceSeconds = readNumber(row, "grace_seconds");
  const status = readString(row, "status");
  const nextDeadlineAt = readString(row, "next_deadline_at");

  if (
    id === null ||
    pingKey === null ||
    name === null ||
    (scheduleType !== "period" && scheduleType !== "cron") ||
    graceSeconds === null ||
    (status !== "up" && status !== "grace") ||
    nextDeadlineAt === null
  ) {
    return null;
  }

  return {
    id,
    ping_key: pingKey,
    name,
    schedule_type: scheduleType,
    period_seconds: readNumber(row, "period_seconds"),
    cron_expr: readString(row, "cron_expr"),
    timezone: readString(row, "timezone"),
    grace_seconds: graceSeconds,
    status,
    last_ping_at: readString(row, "last_ping_at"),
    last_start_at: readString(row, "last_start_at"),
    next_deadline_at: nextDeadlineAt,
    current_incident_id: readString(row, "current_incident_id"),
  };
};

const rowToCheckState = (row: DueCheckRow): Effect.Effect<CheckState, unknown> =>
  Effect.gen(function* () {
    const schedule: ScheduleConfig =
      row.schedule_type === "period"
        ? {
            scheduleType: "period",
            periodSeconds: row.period_seconds ?? 0,
            graceSeconds: row.grace_seconds,
          }
        : {
            scheduleType: "cron",
            cronExpr: row.cron_expr ?? "",
            timezone: row.timezone ?? "",
            graceSeconds: row.grace_seconds,
          };

    const lastPingAt = row.last_ping_at !== null ? yield* toUtcDateTime(row.last_ping_at) : null;
    const lastStartAt = row.last_start_at !== null ? yield* toUtcDateTime(row.last_start_at) : null;
    const nextDeadlineAt = yield* toUtcDateTime(row.next_deadline_at);

    return {
      status: row.status,
      schedule,
      lastPingAt,
      lastStartAt,
      nextDeadlineAt,
      currentIncidentId: row.current_incident_id,
    };
  });

/**
 * Bounded ping retention pruner enforcing:
 * 1. Global age cap (default 30 days) in bounded batches via `idx_pings_received_at`
 * 2. Per-check count cap (default latest 100 pings) via `idx_pings_check_received`
 */
export const pruneOldPings = <Stmt extends SweepPreparedStatement<Stmt, R>, R>(
  db: SweepDatabase<Stmt, R>,
  now: DateTime.Utc,
  options: {
    readonly pruneAgeBatchSize: number;
    readonly prunePerCheckLimit: number;
    readonly maxAgeDays: number;
    readonly maxPingsPerCheck: number;
  },
): Effect.Effect<{ readonly prunedByAge: number; readonly prunedByCount: number }, unknown, R> =>
  Effect.gen(function* () {
    const cutoff = yield* computePingRetentionCutoff(now, options.maxAgeDays);
    const cutoffIso = formatUtcTimestamp(cutoff);

    const ageResult = yield* db
      .prepare(PRUNE_PINGS_BY_AGE_DELETE)
      .bind(cutoffIso, options.pruneAgeBatchSize)
      .run();
    const prunedByAge = ageResult.meta.changes ?? 0;

    const overLimit = yield* db
      .prepare(FIND_CHECKS_OVER_PING_LIMIT_QUERY)
      .bind(options.maxPingsPerCheck, options.prunePerCheckLimit)
      .all();

    const overLimitCheckIds = overLimit.results
      .map((row) => readString(row, "check_id"))
      .filter((checkId): checkId is string => checkId !== null);

    if (overLimitCheckIds.length === 0) {
      return { prunedByAge, prunedByCount: 0 };
    }

    const statements = overLimitCheckIds.map((checkId) =>
      db.prepare(PRUNE_PINGS_PER_CHECK_DELETE).bind(checkId, options.maxPingsPerCheck),
    );
    const batchResults = yield* db.batch(statements);
    const prunedByCount = batchResults.reduce((total, res) => total + (res.meta.changes ?? 0), 0);

    return { prunedByAge, prunedByCount };
  });

/**
 * Bounded age-based notification retention pruner enforcing the global age cap
 * (default 30 days) via `idx_notifications_created_at`.
 */
export const pruneOldNotifications = <Stmt extends SweepPreparedStatement<Stmt, R>, R>(
  db: SweepDatabase<Stmt, R>,
  now: DateTime.Utc,
  options: {
    readonly pruneNotificationsBatchSize: number;
    readonly maxNotificationAgeDays: number;
  },
): Effect.Effect<number, unknown, R> =>
  Effect.gen(function* () {
    const cutoff = yield* computeNotificationRetentionCutoff(now, options.maxNotificationAgeDays);
    const cutoffIso = formatUtcTimestamp(cutoff);

    const result = yield* db
      .prepare(PRUNE_NOTIFICATIONS_BY_AGE_DELETE)
      .bind(cutoffIso, options.pruneNotificationsBatchSize)
      .run();
    return result.meta.changes ?? 0;
  });

/**
 * Runs one minute-level Workers Cron Trigger sweep:
 * - Queries due `up` / `grace` checks via `idx_checks_due_sweep` in bounded batches
 * - Applies idempotent `up -> grace -> down` transitions via conditional `UPDATE`s
 * - Dispatches a down alert through `AlertDispatcher` ONLY when a check wins the
 *   transition into `down`
 * - Periodically (hourly when `now.minute === 0`, or when `forcePrune: true`)
 *   runs bounded ping and notification retention pruning
 */
export const runDueCheckSweep = <Stmt extends SweepPreparedStatement<Stmt, R>, R>(
  db: SweepDatabase<Stmt, R>,
  options: SweepOptions = {},
): Effect.Effect<SweepSummary, unknown, AlertDispatcher | R> =>
  Effect.gen(function* () {
    const dispatcher = yield* AlertDispatcher;
    const now = yield* toUtcDateTime(options.now ?? new Date());
    const nowIso = formatUtcTimestamp(now);

    const batchSize = options.batchSize ?? DEFAULT_SWEEP_OPTIONS.batchSize;
    const maxBatches = options.maxBatches ?? DEFAULT_SWEEP_OPTIONS.maxBatches;
    const pruneAgeBatchSize = options.pruneAgeBatchSize ?? DEFAULT_SWEEP_OPTIONS.pruneAgeBatchSize;
    const prunePerCheckLimit =
      options.prunePerCheckLimit ?? DEFAULT_SWEEP_OPTIONS.prunePerCheckLimit;
    const pruneNotificationsBatchSize =
      options.pruneNotificationsBatchSize ?? DEFAULT_SWEEP_OPTIONS.pruneNotificationsBatchSize;
    const maxAgeDays = options.maxAgeDays ?? DEFAULT_SWEEP_OPTIONS.maxAgeDays;
    const maxPingsPerCheck = options.maxPingsPerCheck ?? DEFAULT_SWEEP_OPTIONS.maxPingsPerCheck;
    const maxNotificationAgeDays =
      options.maxNotificationAgeDays ?? DEFAULT_SWEEP_OPTIONS.maxNotificationAgeDays;
    const shouldPrune = options.forcePrune ?? DateTime.getPartUtc(now, "minute") === 0;
    const generateIncidentId = options.generateIncidentId ?? (() => crypto.randomUUID());

    let inspected = 0;
    let transitionedToGrace = 0;
    let transitionedToDown = 0;
    let alertsDispatched = 0;
    let alertErrors = 0;

    for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
      const { results: rawDueRows } = yield* db
        .prepare(DUE_CHECKS_QUERY)
        .bind(nowIso, batchSize)
        .all();

      if (rawDueRows.length === 0) {
        break;
      }

      inspected += rawDueRows.length;

      interface PendingUpdate {
        readonly row: DueCheckRow;
        readonly nextStatus: "grace" | "down";
        readonly nextDeadlineIso: string | null;
        readonly incidentId: string | null;
        readonly emitDownAlert: boolean;
      }

      const pendingUpdates: Array<PendingUpdate> = [];

      for (const rawRow of rawDueRows) {
        const row = decodeDueCheckRow(rawRow);
        if (row === null) {
          yield* Effect.logError("Skipping malformed due check row", { rawRow });
          continue;
        }

        const evaluated = yield* rowToCheckState(row).pipe(
          Effect.flatMap((state) => evaluateSweep(state, now)),
          Effect.result,
        );

        if (Result.isFailure(evaluated)) {
          yield* Effect.logError("Skipping due check with invalid schedule or timestamp", {
            checkId: row.id,
            error: String(evaluated.failure),
          });
          continue;
        }

        const transition = evaluated.success;
        if (!transition.changed) {
          continue;
        }

        if (transition.nextStatus !== "grace" && transition.nextStatus !== "down") {
          continue;
        }

        const incidentId =
          transition.nextStatus === "down" ? generateIncidentId() : row.current_incident_id;

        pendingUpdates.push({
          row,
          nextStatus: transition.nextStatus,
          nextDeadlineIso:
            transition.nextDeadlineAt !== null
              ? formatUtcTimestamp(transition.nextDeadlineAt)
              : null,
          incidentId,
          emitDownAlert: transition.alert === "down",
        });
      }

      if (pendingUpdates.length === 0) {
        break;
      }

      const statements = pendingUpdates.map((pending) =>
        db
          .prepare(TRANSITION_CHECK_UPDATE)
          .bind(
            pending.nextStatus,
            pending.nextDeadlineIso,
            pending.incidentId,
            nowIso,
            pending.row.id,
            pending.row.status,
            pending.row.next_deadline_at,
          ),
      );

      const batchResults = yield* db.batch(statements);
      let appliedInBatch = 0;

      for (let i = 0; i < pendingUpdates.length; i += 1) {
        const pending = pendingUpdates[i];
        const result = batchResults[i];
        if (!pending || !result || (result.meta.changes ?? 0) !== 1) {
          continue;
        }

        appliedInBatch += 1;

        if (pending.nextStatus === "grace") {
          transitionedToGrace += 1;
        } else {
          transitionedToDown += 1;
          if (pending.emitDownAlert && pending.incidentId !== null) {
            const event: DownAlertEvent = {
              checkId: pending.row.id,
              checkName: pending.row.name,
              pingKey: pending.row.ping_key,
              incidentId: pending.incidentId,
              previousStatus: pending.row.status,
              transitionedAt: nowIso,
              lastPingAt: pending.row.last_ping_at,
              lastStartAt: pending.row.last_start_at,
            };

            const dispatchResult = yield* dispatcher.dispatchDownAlert(event).pipe(Effect.result);
            if (Result.isSuccess(dispatchResult)) {
              alertsDispatched += 1;
            } else {
              alertErrors += 1;
              yield* Effect.logError("Failed to dispatch down alert", {
                checkId: event.checkId,
                incidentId: event.incidentId,
                error: String(dispatchResult.failure),
              });
            }
          }
        }
      }

      if (rawDueRows.length < batchSize || appliedInBatch === 0) {
        break;
      }
    }

    let prunedByAge = 0;
    let prunedByCount = 0;
    let prunedNotifications = 0;

    if (shouldPrune) {
      const pingPruneResult = yield* pruneOldPings(db, now, {
        pruneAgeBatchSize,
        prunePerCheckLimit,
        maxAgeDays,
        maxPingsPerCheck,
      });
      prunedByAge = pingPruneResult.prunedByAge;
      prunedByCount = pingPruneResult.prunedByCount;
      prunedNotifications = yield* pruneOldNotifications(db, now, {
        pruneNotificationsBatchSize,
        maxNotificationAgeDays,
      });
    }

    return {
      evaluatedAt: nowIso,
      inspected,
      transitionedToGrace,
      transitionedToDown,
      alertsDispatched,
      alertErrors,
      prunedByAge,
      prunedByCount,
      prunedNotifications,
    };
  });
