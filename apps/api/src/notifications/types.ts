import type {
  Channel,
  CheckId,
  CheckStatus,
  Notification,
  NotificationEvent,
} from "@pigeon/contract";

/**
 * Minimal check snapshot needed to render and audit a notification.
 */
export interface NotificationCheckContext {
  readonly id: CheckId;
  readonly name: string;
  readonly status: CheckStatus;
  readonly lastPingAt: string | null;
  readonly nextDeadlineAt: string | null;
  readonly currentIncidentId?: string | null;
}

/**
 * Input for check lifecycle notifications (`down`, `fail`, `recovery`).
 */
export interface NotifyCheckInput {
  readonly check: NotificationCheckContext;
  readonly event: Exclude<NotificationEvent, "test">;
  readonly incidentId?: string | null;
  readonly occurredAt?: string;
  readonly exitCode?: number | null;
  readonly pingSnippet?: string | null;
  /**
   * Explicit channels to notify. When omitted, the notifier resolves enabled
   * channels linked via `check_channels` (falling back to the default env email
   * channel when a check has no linked channels).
   */
  readonly channels?: ReadonlyArray<Channel>;
}

/**
 * Input for operator-triggered test alerts (`test`).
 */
export interface NotifyTestInput {
  readonly channel: Channel;
  readonly message?: string;
  readonly check?: NotificationCheckContext | null;
  readonly occurredAt?: string;
}

export type NotificationSkipReason = "duplicate_incident" | "not_down" | "channel_disabled";

/**
 * Per-channel delivery outcome returned by `Notifier.notifyCheck`.
 */
export interface NotificationDeliveryResult {
  readonly channelId: Channel["id"];
  readonly notification: Notification | null;
  readonly skipped: boolean;
  readonly skipReason?: NotificationSkipReason;
}

/**
 * Generic JSON webhook payload emitted for `preset = "generic"`.
 */
export interface GenericWebhookPayload {
  readonly service: "pigeon";
  readonly event: NotificationEvent;
  readonly occurredAt: string;
  readonly message: string;
  readonly check: {
    readonly id: CheckId;
    readonly name: string;
    readonly status: CheckStatus;
    readonly lastPingAt: string | null;
    readonly nextDeadlineAt: string | null;
    readonly url: string | null;
  } | null;
  readonly incidentId: string | null;
  readonly exitCode: number | null;
  readonly pingSnippet: string | null;
}
