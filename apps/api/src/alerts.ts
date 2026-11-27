import { CheckId } from "@pigeon/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { NotifierService } from "./notifications/index.ts";

const decodeCheckIdSync = Schema.decodeUnknownSync(CheckId);

/**
 * Domain event emitted once per incident when a check transitions into `down`
 * during a due-check sweep.
 */
export interface DownAlertEvent {
  readonly checkId: string;
  readonly checkName: string;
  readonly pingKey: string;
  readonly incidentId: string;
  readonly previousStatus: "up" | "grace";
  readonly transitionedAt: string;
  readonly lastPingAt: string | null;
  readonly lastStartAt: string | null;
}

/**
 * Effect service port for dispatching outbound alerts when a check enters `down`.
 *
 * Notification channel delivery (email & webhooks) is implemented separately
 * and wired in by providing a concrete `AlertDispatcher` layer.
 */
export interface AlertDispatcherService {
  readonly dispatchDownAlert: (event: DownAlertEvent) => Effect.Effect<void, unknown>;
}

export class AlertDispatcher extends Context.Service<AlertDispatcher, AlertDispatcherService>()(
  "pigeon/AlertDispatcher",
) {}

/**
 * Default logging-only `AlertDispatcher` layer used until notification channel
 * delivery is wired in.
 */
export const AlertDispatcherLogLive = Layer.succeed(AlertDispatcher, {
  dispatchDownAlert: (event) =>
    Effect.logWarning("Check transitioned to down (logging-only AlertDispatcher active)", {
      checkId: event.checkId,
      checkName: event.checkName,
      incidentId: event.incidentId,
      previousStatus: event.previousStatus,
      transitionedAt: event.transitionedAt,
    }),
});

/**
 * Concrete `AlertDispatcher` layer backed by the real `Notifier` service
 * (Cloudflare Email Sending + webhooks with per-incident deduplication).
 */
export const makeNotifierAlertDispatcherLayer = <R = never>(
  notifier: NotifierService<R>,
): Layer.Layer<AlertDispatcher, never, R> =>
  Layer.effect(
    AlertDispatcher,
    Effect.gen(function* () {
      const services = yield* Effect.context<R>();
      return {
        dispatchDownAlert: (event) =>
          notifier
            .notifyCheck({
              check: {
                id: decodeCheckIdSync(event.checkId),
                name: event.checkName,
                status: "down",
                lastPingAt: event.lastPingAt,
                nextDeadlineAt: null,
                currentIncidentId: event.incidentId,
              },
              event: "down",
              incidentId: event.incidentId,
              occurredAt: event.transitionedAt,
            })
            .pipe(Effect.provide(services), Effect.asVoid),
      };
    }),
  );
