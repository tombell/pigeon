import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ScheduleError } from "./schedule.ts";
import { toUtcDateTime } from "./schedule.ts";

/**
 * Ping retention policy matching `migrations/0002_core_schema.sql`:
 * - Global age cap: delete pings older than 30 days
 * - Per-check count cap: retain at most the latest 100 pings per check
 */
export const PING_RETENTION_POLICY = {
  maxAgeDays: 30,
  maxPingsPerCheck: 100,
} as const;

/**
 * Notification delivery log retention policy matching `idx_notifications_created_at`
 * in `migrations/0002_core_schema.sql`:
 * - Global age cap: delete notification rows older than 30 days
 */
export const NOTIFICATION_RETENTION_POLICY = {
  maxAgeDays: 30,
} as const;

/**
 * Computes the UTC cutoff instant before which records are eligible for
 * age-based retention pruning (`timestamp < cutoff`).
 */
export const computeRetentionCutoff = (
  nowInput: DateTime.DateTime.Input,
  maxAgeDays: number = PING_RETENTION_POLICY.maxAgeDays,
): Effect.Effect<DateTime.Utc, ScheduleError> =>
  Effect.map(toUtcDateTime(nowInput), (now) => DateTime.subtract(now, { days: maxAgeDays }));
