import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import type { Input, InputProps } from "alchemy/Input";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { makeNotifierAlertDispatcherLayer } from "./alerts.ts";
import { makePigeonHttpLayer } from "./api.ts";
import type { AssetsFetcher } from "./auth/index.ts";
import { resolveAuthConfig } from "./auth/index.ts";
import { pigeonPublicUrl } from "./domain.ts";
import { makeNotifier } from "./notifications/index.ts";
import { runDueCheckSweep } from "./sweep.ts";

export const PigeonDb = Cloudflare.D1.Database("PigeonDb", {
  migrations: "./migrations",
});

const sendEmailProps: Cloudflare.Email.SendEmailProps = {};
if (process.env.PIGEON_ALERT_EMAIL) {
  sendEmailProps.destinationAddress = process.env.PIGEON_ALERT_EMAIL;
}
if (process.env.PIGEON_FROM_EMAIL) {
  sendEmailProps.allowedSenderAddresses = [process.env.PIGEON_FROM_EMAIL];
}

export const PigeonEmail = Cloudflare.Email.SendEmail("PigeonEmail", sendEmailProps);

export const PigeonWorkerConfig = Context.Reference<
  InputProps<Pick<Cloudflare.Workers.WorkerProps, "domain" | "workersDev">> & {
    readonly env?: { readonly PIGEON_ACCESS_AUD?: Input<string> };
  }
>("PigeonWorkerConfig", { defaultValue: () => ({}) });

const workerProps: Cloudflare.Workers.WorkerProps = {
  main: import.meta.url,
  assets: {
    directory: "./apps/web/dist",
    notFoundHandling: "single-page-application",
    // Run the Worker first for everything except hashed static assets so the
    // Worker enforces auth on /api/* and the dashboard SPA while keeping
    // /assets/* reachable unauthenticated for the fallback login page.
    runWorkerFirst: ["/*", "!/assets/*"],
  },
  // Passing `observability` replaces Alchemy's default, so keep the default
  // logs settings alongside Workers Issues.
  observability: {
    enabled: true,
    logs: { enabled: true, invocationLogs: true },
    issues: { enabled: true },
  },
};

const isAssetsFetcher = (value: unknown): value is AssetsFetcher =>
  typeof value === "object" &&
  value !== null &&
  "fetch" in value &&
  typeof (value as { fetch?: unknown }).fetch === "function";

export default class PigeonWorker extends Cloudflare.Workers.Worker<PigeonWorker>()(
  "PigeonWorker",
  Effect.map(PigeonWorkerConfig, (config) => ({ ...workerProps, ...config })),
  Effect.gen(function* () {
    const db = yield* Cloudflare.D1.QueryDatabase(PigeonDb);
    const email = yield* Cloudflare.Email.Send(PigeonEmail);
    const workerEnv = yield* Cloudflare.Workers.WorkerEnvironment;

    const isDev = yield* Alchemy.ALCHEMY_DEV;
    const phase = yield* Alchemy.ALCHEMY_PHASE;
    const workerConfig = yield* PigeonWorkerConfig;
    const fromEmail = yield* Config.String("PIGEON_FROM_EMAIL").pipe(
      Config.withDefault("alerts@pigeon.local"),
    );
    const alertEmail = yield* Config.String("PIGEON_ALERT_EMAIL").pipe(
      Config.withDefault("ops@pigeon.local"),
    );
    const configuredPublicUrl = yield* Config.String("PIGEON_PUBLIC_URL").pipe(
      Config.withDefault(""),
    );
    const configuredDomain = yield* Config.String("PIGEON_DOMAIN").pipe(Config.withDefault(""));
    const publicUrl = pigeonPublicUrl(configuredPublicUrl, configuredDomain);

    const rawAuthMode = yield* Config.String("PIGEON_AUTH_MODE").pipe(Config.option);
    const rawAuthSecret = yield* Config.Redacted("PIGEON_AUTH_SECRET").pipe(Config.option);
    const rawAccessTeamDomain = yield* Config.String("PIGEON_ACCESS_TEAM_DOMAIN").pipe(
      Config.option,
    );
    const rawAccessAud =
      phase === "plan" && workerConfig.env?.PIGEON_ACCESS_AUD !== undefined
        ? Option.none()
        : yield* Config.String("PIGEON_ACCESS_AUD").pipe(Config.option);
    const rawAccessAllowedEmails = yield* Config.String("PIGEON_ACCESS_ALLOWED_EMAILS").pipe(
      Config.option,
    );

    const auth = resolveAuthConfig({
      rawMode: Option.getOrUndefined(rawAuthMode),
      secret: Option.getOrUndefined(Option.map(rawAuthSecret, Redacted.value)),
      teamDomain: Option.getOrUndefined(rawAccessTeamDomain),
      audience: Option.getOrUndefined(rawAccessAud),
      allowedEmails: Option.getOrUndefined(rawAccessAllowedEmails),
      isDev,
    });

    if (phase !== "plan" && auth.mode === "misconfigured") {
      yield* Effect.logWarning("Pigeon auth is misconfigured and will fail closed", {
        configuredMode: auth.configuredMode,
        reason: auth.reason,
      });
    }

    const notifier = makeNotifier({
      db,
      email,
      fromEmail,
      defaultAlertEmail: alertEmail,
      publicUrl,
    });
    const AlertDispatcherNotifierLive = makeNotifierAlertDispatcherLayer(notifier);

    yield* Cloudflare.Workers.cron("* * * * *", (controller) =>
      runDueCheckSweep(db, {
        now: new Date(controller.scheduledTime),
      }).pipe(
        Effect.provide(AlertDispatcherNotifierLive),
        Effect.tap((summary) =>
          Effect.logInfo("Pigeon scheduled sweep completed", {
            cron: controller.cron,
            ...summary,
          }),
        ),
        Effect.tapError((error) =>
          Effect.logError("Pigeon scheduled sweep failed", {
            cron: controller.cron,
            scheduledTime: controller.scheduledTime,
            error: String(error),
          }),
        ),
      ),
    );

    const assets = isAssetsFetcher(workerEnv.ASSETS) ? workerEnv.ASSETS : undefined;

    const fetch = yield* HttpRouter.toHttpEffect(
      makePigeonHttpLayer({
        db,
        email,
        fromEmail,
        alertEmail,
        notifier,
        isDev,
        auth,
        assets,
        waitUntil: (effect) => Cloudflare.Workers.waitUntil(effect),
      }),
    );

    return {
      fetch,
    };
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Cloudflare.D1.QueryDatabaseBinding,
        Cloudflare.Email.SendBinding,
        Cloudflare.Workers.CronEventSourceLive,
      ),
    ),
  ),
) {}
