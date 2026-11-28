import { MAX_PING_BODY_BYTES } from "@pigeon/contract";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { ScheduleError } from "./schedule.ts";
import { toUtcDateTime } from "./schedule.ts";

/**
 * Ping retention policy matching `migrations/0002_core_schema.sql`:
 * - Global age cap: delete pings older than 30 days
 * - Per-check count cap: retain at most the latest 100 pings per check
 * - Payload body cap: at most 10,240 bytes (10 KB UTF-8) per ping
 */
export const PING_RETENTION_POLICY = {
  maxAgeDays: 30,
  maxPingsPerCheck: 100,
  maxBodyBytes: MAX_PING_BODY_BYTES,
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
 * Computes the UTC cutoff instant before which pings are eligible for global
 * age-based retention pruning (`received_at < cutoff`).
 */
export const computePingRetentionCutoff = (
  nowInput: DateTime.DateTime.Input,
  maxAgeDays: number = PING_RETENTION_POLICY.maxAgeDays,
): Effect.Effect<DateTime.Utc, ScheduleError> =>
  Effect.map(toUtcDateTime(nowInput), (now) => DateTime.subtract(now, { days: maxAgeDays }));

/**
 * Computes the UTC cutoff instant before which notifications are eligible for
 * age-based retention pruning (`created_at < cutoff`).
 */
export const computeNotificationRetentionCutoff = (
  nowInput: DateTime.DateTime.Input,
  maxAgeDays: number = NOTIFICATION_RETENTION_POLICY.maxAgeDays,
): Effect.Effect<DateTime.Utc, ScheduleError> =>
  Effect.map(toUtcDateTime(nowInput), (now) => DateTime.subtract(now, { days: maxAgeDays }));
