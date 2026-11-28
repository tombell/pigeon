export const SERVICE_NAME = "pigeon" as const;

export {
  computeNotificationRetentionCutoff,
  computePingRetentionCutoff,
  NOTIFICATION_RETENTION_POLICY,
  PING_RETENTION_POLICY,
} from "./retention.ts";
export { buildRunHistory, type RunHistoryInput, type RunPing } from "./run-history.ts";
export {
  computeGraceDeadline,
  computeNextDeadlines,
  computeNextExpectedAt,
  type CronEvaluationOptions,
  type CronScheduleConfig,
  type DstOverlapPolicy,
  formatUtcTimestamp,
  parseCronSchedule,
  type PeriodScheduleConfig,
  type ScheduleConfig,
  type ScheduleDeadlines,
  ScheduleError,
  toUtcDateTime,
  validateSchedule,
} from "./schedule.ts";
export {
  type AlertTransitionKind,
  applyPing,
  type CheckState,
  type CheckStatus,
  computeRunDurationMs,
  evaluateSweep,
  isFailurePing,
  type PingEvent,
  type PingKind,
  type PingTransition,
  type SweepTransition,
} from "./state-machine.ts";
