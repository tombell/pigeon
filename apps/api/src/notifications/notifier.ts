import type * as Cloudflare from "@alchemy.run/cloudflare";
import { ChannelDeliveryError, Notification, NotificationId } from "@pigeon/contract";
import type { Channel, CheckId, NotificationEvent, NotificationStatus } from "@pigeon/contract";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { DbClient } from "#src/db.ts";

import { resolveChannelsForCheck } from "./channels.ts";
import {
  formatEmailMessage,
  formatWebhookRequest,
  redactSecrets,
  truncateUtf8Bytes,
} from "./format.ts";
import type { FormatMessageInput } from "./format.ts";
import type { NotificationDeliveryResult, NotifyCheckInput, NotifyTestInput } from "./types.ts";

export const DEFAULT_WEBHOOK_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_SNIPPET_CHARS = 512;

export interface EmailTransport<R = never> {
  readonly send: (message: Cloudflare.Email.SendEmailMessage) => Effect.Effect<unknown, unknown, R>;
}

export interface NotifierDeps<R = never> {
  readonly db: DbClient<R>;
  readonly email: EmailTransport<R>;
  readonly fromEmail: string;
  readonly defaultAlertEmail?: string | null;
  readonly publicUrl?: string | null;
  readonly webhookTimeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly now?: () => string;
}

export interface NotifierService<R = never> {
  /**
   * Deliver a check lifecycle notification (`down`, `fail`, `recovery`) to all
   * target channels, persisting every attempt in `notifications` and enforcing
   * incident-level deduplication and recovery gating.
   */
  readonly notifyCheck: (
    input: NotifyCheckInput,
  ) => Effect.Effect<ReadonlyArray<NotificationDeliveryResult>, never, R>;

  /**
   * Deliver an operator-triggered `test` notification to a single channel and
   * persist the attempt in `notifications`. Fails with `ChannelDeliveryError`
   * if delivery fails (after recording the failed row).
   */
  readonly sendTest: (
    input: NotifyTestInput,
  ) => Effect.Effect<Notification, ChannelDeliveryError, R>;
}

export interface NotificationRow {
  readonly id: string;
  readonly check_id: string | null;
  readonly channel_id: string;
  readonly incident_id?: string | null;
  readonly event: NotificationEvent;
  readonly status: NotificationStatus;
  readonly attempt_count?: number;
  readonly created_at: string;
  readonly last_attempt_at: string | null;
  readonly sent_at: string | null;
  readonly error: string | null;
}

const decodeNotificationSync = Schema.decodeUnknownSync(Notification);

export const rowToNotification = (row: NotificationRow): Notification =>
  decodeNotificationSync({
    id: row.id,
    checkId: row.check_id,
    channelId: row.channel_id,
    event: row.event,
    status: row.status,
    attemptedAt: row.last_attempt_at ?? row.created_at,
    deliveredAt: row.sent_at,
    error: row.error,
  });

const decodeNotificationIdSync = Schema.decodeUnknownSync(NotificationId);

const generateNotificationId = (): NotificationId =>
  decodeNotificationIdSync(`ntf_${crypto.randomUUID().replaceAll("-", "")}`);

const extractErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === "string" && msg.length > 0) {
      return msg;
    }
  }
  return String(error);
};

const sendWebhook = (
  fetchImpl: typeof globalThis.fetch,
  channel: Extract<Channel["config"], { readonly type: "webhook" }>,
  input: FormatMessageInput,
  timeoutMs: number,
): Effect.Effect<void, string> =>
  Effect.tryPromise({
    try: async () => {
      const formatted = formatWebhookRequest(channel.preset, input);
      const headers = {
        ...formatted.headers,
        ...(channel.headers ?? {}),
      };

      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort(new Error(`Webhook request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      try {
        const response = await fetchImpl(channel.url, {
          method: "POST",
          headers,
          body: formatted.body,
          signal: controller.signal,
        });

        if (!response.ok) {
          let bodySnippet = "";
          try {
            const rawText = await response.text();
            bodySnippet = rawText.trim().slice(0, MAX_RESPONSE_SNIPPET_CHARS);
          } catch {
            // Ignore unreadable response body.
          }
          const statusLine = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
          throw new Error(bodySnippet.length > 0 ? `${statusLine}: ${bodySnippet}` : statusLine);
        }
      } finally {
        clearTimeout(timer);
      }
    },
    catch: (error) => {
      const secretValues: Array<string> = [channel.url];
      if (channel.headers) {
        for (const value of Object.values(channel.headers)) {
          secretValues.push(value);
        }
      }
      const redacted = redactSecrets(extractErrorMessage(error), secretValues);
      return truncateUtf8Bytes(redacted);
    },
  });

const deliverToChannel = <R>(
  deps: NotifierDeps<R>,
  channel: Channel,
  input: FormatMessageInput,
): Effect.Effect<void, string, R> => {
  if (channel.config.type === "email") {
    const formatted = formatEmailMessage(input);
    const to = channel.config.address;
    return deps.email
      .send({
        from: deps.fromEmail,
        to,
        subject: formatted.subject,
        text: formatted.text,
      })
      .pipe(
        Effect.asVoid,
        Effect.mapError((error) => truncateUtf8Bytes(extractErrorMessage(error))),
        Effect.catchDefect((defect) => Effect.fail(truncateUtf8Bytes(extractErrorMessage(defect)))),
      );
  }

  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const timeoutMs = deps.webhookTimeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
  return sendWebhook(fetchImpl, channel.config, input, timeoutMs);
};

const insertNotificationAttempt = <R>(
  db: DbClient<R>,
  params: {
    readonly id: NotificationId;
    readonly checkId: CheckId | null;
    readonly channelId: Channel["id"];
    readonly incidentId: string | null;
    readonly event: NotificationEvent;
    readonly nowIso: string;
  },
): Effect.Effect<{ readonly inserted: boolean }, never, R> =>
  db
    .prepare(
      `INSERT OR IGNORE INTO notifications (
         id, check_id, channel_id, incident_id, event, status, attempt_count, created_at, last_attempt_at
       ) VALUES (?, ?, ?, ?, ?, 'pending', 1, ?, ?)`,
    )
    .bind(
      params.id,
      params.checkId,
      params.channelId,
      params.incidentId,
      params.event,
      params.nowIso,
      params.nowIso,
    )
    .run()
    .pipe(Effect.map((result) => ({ inserted: (result.meta?.changes ?? 0) > 0 })));

const findExistingIncidentNotification = <R>(
  db: DbClient<R>,
  params: {
    readonly checkId: CheckId;
    readonly channelId: Channel["id"];
    readonly incidentId: string;
    readonly event: "down" | "recovery";
  },
): Effect.Effect<Notification | null, never, R> =>
  db
    .prepare(
      `SELECT id, check_id, channel_id, incident_id, event, status, attempt_count, created_at, last_attempt_at, sent_at, error
       FROM notifications
       WHERE check_id = ? AND channel_id = ? AND incident_id = ? AND event = ?
       LIMIT 1`,
    )
    .bind(params.checkId, params.channelId, params.incidentId, params.event)
    .first<NotificationRow>()
    .pipe(Effect.map((row) => (row ? rowToNotification(row) : null)));

const hasPriorDownNotification = <R>(
  db: DbClient<R>,
  checkId: CheckId,
  incidentId: string,
): Effect.Effect<boolean, never, R> =>
  db
    .prepare(
      `SELECT 1 AS found
       FROM notifications
       WHERE check_id = ? AND incident_id = ? AND event IN ('down', 'fail')
       LIMIT 1`,
    )
    .bind(checkId, incidentId)
    .first<{ found: number }>()
    .pipe(Effect.map((row) => row !== null));

const markNotificationSent = <R>(
  db: DbClient<R>,
  id: NotificationId,
  sentAtIso: string,
): Effect.Effect<void, never, R> =>
  db
    .prepare("UPDATE notifications SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?")
    .bind(sentAtIso, id)
    .run()
    .pipe(Effect.asVoid);

const markNotificationFailed = <R>(
  db: DbClient<R>,
  id: NotificationId,
  error: string,
): Effect.Effect<void, never, R> =>
  db
    .prepare("UPDATE notifications SET status = 'failed', error = ? WHERE id = ?")
    .bind(truncateUtf8Bytes(error), id)
    .run()
    .pipe(Effect.asVoid);

/**
 * Create a `NotifierService` backed by the provided D1 database, Cloudflare
 * Email Sending binding, and webhook `fetch` transport.
 */
export const makeNotifier = <R = never>(deps: NotifierDeps<R>): NotifierService<R> => {
  const now = deps.now ?? (() => new Date().toISOString());

  const deliverAndRecord = (params: {
    readonly channel: Channel;
    readonly checkId: CheckId | null;
    readonly incidentId: string | null;
    readonly event: NotificationEvent;
    readonly formatInput: FormatMessageInput;
  }): Effect.Effect<NotificationDeliveryResult, never, R> =>
    Effect.gen(function* () {
      const attemptedAt = now();
      const notificationId = generateNotificationId();

      const { inserted } = yield* insertNotificationAttempt(deps.db, {
        id: notificationId,
        checkId: params.checkId,
        channelId: params.channel.id,
        incidentId: params.incidentId,
        event: params.event,
        nowIso: attemptedAt,
      });

      if (
        !inserted &&
        params.checkId &&
        params.incidentId &&
        (params.event === "down" || params.event === "recovery")
      ) {
        const existing = yield* findExistingIncidentNotification(deps.db, {
          checkId: params.checkId,
          channelId: params.channel.id,
          incidentId: params.incidentId,
          event: params.event,
        });
        yield* Effect.logInfo("Skipping duplicate incident notification", {
          checkId: params.checkId,
          channelId: params.channel.id,
          incidentId: params.incidentId,
          event: params.event,
        });
        return {
          channelId: params.channel.id,
          notification: existing,
          skipped: true,
          skipReason: "duplicate_incident" as const,
        };
      }

      const deliveryOutcome = yield* deliverToChannel(
        deps,
        params.channel,
        params.formatInput,
      ).pipe(
        Effect.match({
          onSuccess: () => ({ ok: true as const }),
          onFailure: (error) => ({ ok: false as const, error }),
        }),
      );

      if (deliveryOutcome.ok) {
        const sentAt = now();
        yield* markNotificationSent(deps.db, notificationId, sentAt);
        yield* Effect.logInfo("Notification delivered", {
          notificationId,
          checkId: params.checkId,
          channelId: params.channel.id,
          channelType: params.channel.config.type,
          preset: params.channel.config.type === "webhook" ? params.channel.config.preset : null,
          event: params.event,
        });
        return {
          channelId: params.channel.id,
          notification: decodeNotificationSync({
            id: notificationId,
            checkId: params.checkId,
            channelId: params.channel.id,
            event: params.event,
            status: "sent",
            attemptedAt,
            deliveredAt: sentAt,
            error: null,
          }),
          skipped: false,
        };
      }

      const safeError = truncateUtf8Bytes(deliveryOutcome.error);
      yield* markNotificationFailed(deps.db, notificationId, safeError);
      yield* Effect.logWarning("Notification delivery failed", {
        notificationId,
        checkId: params.checkId,
        channelId: params.channel.id,
        channelType: params.channel.config.type,
        preset: params.channel.config.type === "webhook" ? params.channel.config.preset : null,
        event: params.event,
        error: safeError,
      });

      return {
        channelId: params.channel.id,
        notification: decodeNotificationSync({
          id: notificationId,
          checkId: params.checkId,
          channelId: params.channel.id,
          event: params.event,
          status: "failed",
          attemptedAt,
          deliveredAt: null,
          error: safeError,
        }),
        skipped: false,
      };
    });

  return {
    notifyCheck: (input) =>
      Effect.gen(function* () {
        const occurredAt = input.occurredAt ?? now();
        const channels =
          input.channels !== undefined
            ? input.channels
            : yield* resolveChannelsForCheck(
                deps.db,
                input.check.id,
                deps.defaultAlertEmail,
                occurredAt,
              );

        if (channels.length === 0) {
          return [];
        }

        const rawIncidentId = input.incidentId ?? input.check.currentIncidentId ?? null;

        // Recovery requires an active incident that previously alerted `down`.
        if (input.event === "recovery") {
          if (!rawIncidentId) {
            yield* Effect.logInfo("Skipping recovery notification without incident ID", {
              checkId: input.check.id,
            });
            return channels.map((channel) => ({
              channelId: channel.id,
              notification: null,
              skipped: true,
              skipReason: "not_down" as const,
            }));
          }

          const wasDown = yield* hasPriorDownNotification(deps.db, input.check.id, rawIncidentId);
          if (!wasDown) {
            yield* Effect.logInfo(
              "Skipping recovery notification for check that never alerted down",
              {
                checkId: input.check.id,
                incidentId: rawIncidentId,
              },
            );
            return channels.map((channel) => ({
              channelId: channel.id,
              notification: null,
              skipped: true,
              skipReason: "not_down" as const,
            }));
          }
        }

        const incidentId =
          input.event === "down"
            ? (rawIncidentId ?? `inc_${input.check.id}_${input.check.lastPingAt ?? "initial"}`)
            : rawIncidentId;

        return yield* Effect.forEach(
          channels,
          (channel) => {
            if (!channel.enabled) {
              return Effect.succeed<NotificationDeliveryResult>({
                channelId: channel.id,
                notification: null,
                skipped: true,
                skipReason: "channel_disabled",
              });
            }

            return deliverAndRecord({
              channel,
              checkId: input.check.id,
              incidentId,
              event: input.event,
              formatInput: {
                event: input.event,
                occurredAt,
                check: input.check,
                channelName: channel.name,
                incidentId,
                exitCode: input.exitCode,
                pingSnippet: input.pingSnippet,
                publicUrl: deps.publicUrl,
              },
            });
          },
          { concurrency: 5 },
        );
      }),

    sendTest: (input) =>
      Effect.gen(function* () {
        const occurredAt = input.occurredAt ?? now();
        const result = yield* deliverAndRecord({
          channel: input.channel,
          checkId: input.check?.id ?? null,
          incidentId: null,
          event: "test",
          formatInput: {
            event: "test",
            occurredAt,
            check: input.check ?? null,
            channelName: input.channel.name,
            testMessage: input.message ?? null,
            publicUrl: deps.publicUrl,
          },
        });

        if (!result.notification || result.notification.status === "failed") {
          return yield* Effect.fail(
            new ChannelDeliveryError({
              channelId: input.channel.id,
              message: result.notification?.error ?? "Failed to deliver test notification",
            }),
          );
        }

        return result.notification;
      }),
  };
};

/**
 * Effect service tag for the Pigeon `Notifier`.
 */
export class Notifier extends Context.Service<Notifier, NotifierService<RuntimeContext>>()(
  "pigeon/Notifier",
) {}

/**
 * Build a `Layer` providing the `Notifier` Effect service for the Cloudflare Worker.
 */
export const makeNotifierLayer = (deps: NotifierDeps<RuntimeContext>): Layer.Layer<Notifier> =>
  Layer.succeed(Notifier, makeNotifier(deps));
