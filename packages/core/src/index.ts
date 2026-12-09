export const SERVICE_NAME = "pigeon" as const;

export {
  computeRetentionCutoff,
  NOTIFICATION_RETENTION_POLICY,
  PING_RETENTION_POLICY,
} from "./retention.ts";
export { buildRunHistory } from "./run-history.ts";
export {
  computeNextDeadlines,
  computeNextExpectedAt,
  formatUtcTimestamp,
  ScheduleError,
  toUtcDateTime,
  validateSchedule,
} from "./schedule.ts";
export { applyPing, type CheckState, evaluateSweep, type PingEvent } from "./state-machine.ts";
