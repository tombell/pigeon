import { CheckNotFound, PigeonApi, Unauthorized } from "@pigeon/contract";
import { SERVICE_NAME } from "@pigeon/core";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { AssetsFetcher, AuthConfig } from "./auth/index.ts";
import {
  createAuthRuntime,
  makeAssetsFallbackRoutes,
  makeAuthMiddleware,
  makeAuthRoutes,
} from "./auth/index.ts";
import {
  Notifier,
  createChannel,
  deleteChannel,
  getChannelById,
  listChannels,
  makeNotifierLayer,
  updateChannel,
} from "./notifications/index.ts";
import type { DbClient, EmailTransport } from "./notifications/index.ts";

const TestEmailPayload = Schema.Struct({
  to: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
});

export interface PigeonApiDeps {
  readonly db: DbClient<RuntimeContext>;
  readonly email: EmailTransport<RuntimeContext>;
  readonly fromEmail: string;
  readonly alertEmail: string;
  readonly publicUrl?: string | null;
  readonly webhookTimeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly isDev: boolean;
  readonly auth: AuthConfig;
  readonly assets?: AssetsFetcher | undefined;
}

export const makePigeonHttpLayer = (deps: PigeonApiDeps) => {
  const HealthLive = HttpApiBuilder.group(PigeonApi, "health", (handlers) =>
    handlers.handle("check", () =>
      Effect.gen(function* () {
        const row = yield* deps.db
          .prepare("SELECT value FROM _pigeon_meta WHERE key = ?")
          .bind("schema_version")
          .first<{ value: string }>()
          .pipe(
            Effect.map((result) => ({ ok: true as const, value: result?.value ?? null })),
            Effect.catchDefect(() => Effect.succeed({ ok: false as const, value: null })),
          );

        return {
          status: row.ok ? ("ok" as const) : ("degraded" as const),
          service: SERVICE_NAME,
          database: row.ok ? ("ok" as const) : ("error" as const),
          schemaVersion: row.value,
          timestamp: new Date().toISOString(),
        };
      }),
    ),
  );

  const PingLive = HttpApiBuilder.group(PigeonApi, "ping", (handlers) =>
    handlers
      .handle("get", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "success" as const,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("post", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "success" as const,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("startGet", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "start" as const,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("start", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "start" as const,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("failGet", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "fail" as const,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("fail", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "fail" as const,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("exitCodeGet", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "exit_code" as const,
          exitCode: params.exitCode,
          receivedAt: new Date().toISOString(),
        }),
      )
      .handle("exitCode", ({ params }) =>
        Effect.succeed({
          ok: true,
          pingKey: params.key,
          kind: "exit_code" as const,
          exitCode: params.exitCode,
          receivedAt: new Date().toISOString(),
        }),
      ),
  );

  const ChecksLive = HttpApiBuilder.group(PigeonApi, "checks", (handlers) =>
    handlers
      .handle("list", () => Effect.succeed({ checks: [] }))
      .handle("get", ({ params }) =>
        Effect.fail(
          new CheckNotFound({ checkId: params.id, message: `Check ${params.id} not found` }),
        ),
      )
      .handle("create", () => Effect.fail(new Unauthorized({ message: "Not implemented yet" })))
      .handle("update", ({ params }) =>
        Effect.fail(
          new CheckNotFound({ checkId: params.id, message: `Check ${params.id} not found` }),
        ),
      )
      .handle("pause", ({ params }) =>
        Effect.fail(
          new CheckNotFound({ checkId: params.id, message: `Check ${params.id} not found` }),
        ),
      )
      .handle("resume", ({ params }) =>
        Effect.fail(
          new CheckNotFound({ checkId: params.id, message: `Check ${params.id} not found` }),
        ),
      )
      .handle("delete", ({ params }) =>
        Effect.fail(
          new CheckNotFound({ checkId: params.id, message: `Check ${params.id} not found` }),
        ),
      ),
  );

  const PingsLive = HttpApiBuilder.group(PigeonApi, "pings", (handlers) =>
    handlers.handle("list", ({ params }) =>
      Effect.fail(
        new CheckNotFound({ checkId: params.id, message: `Check ${params.id} not found` }),
      ),
    ),
  );

  const ChannelsLive = HttpApiBuilder.group(PigeonApi, "channels", (handlers) =>
    Effect.gen(function* () {
      const notifier = yield* Notifier;
      return handlers
        .handle("list", () => listChannels(deps.db).pipe(Effect.map((channels) => ({ channels }))))
        .handle("get", ({ params }) => getChannelById(deps.db, params.id))
        .handle("create", ({ payload }) => createChannel(deps.db, payload))
        .handle("update", ({ params, payload }) => updateChannel(deps.db, params.id, payload))
        .handle("delete", ({ params }) => deleteChannel(deps.db, params.id))
        .handle("test", ({ params, payload }) =>
          Effect.gen(function* () {
            const channel = yield* getChannelById(deps.db, params.id);
            const notification = yield* notifier.sendTest({
              channel,
              message: payload?.message,
            });
            return { notification };
          }),
        );
    }),
  );

  const DashboardLive = HttpApiBuilder.group(PigeonApi, "dashboard", (handlers) =>
    handlers.handle("summary", () =>
      Effect.succeed({
        counts: { total: 0, new: 0, up: 0, grace: 0, down: 0, paused: 0 },
        recentlyDown: [],
        upcomingDeadlines: [],
        recentNotifications: [],
        generatedAt: new Date().toISOString(),
      }),
    ),
  );

  const DevEmailRoute = HttpRouter.add(
    "POST",
    "/api/dev/test-email",
    Effect.gen(function* () {
      if (!deps.isDev) {
        return HttpServerResponse.text("Not Found", { status: 404 });
      }
      const req = yield* HttpServerRequest.HttpServerRequest;
      const rawBody = yield* req.json.pipe(Effect.orElseSucceed(() => ({})));
      const body = yield* Schema.decodeUnknownEffect(TestEmailPayload)(rawBody).pipe(
        Effect.orElseSucceed((): typeof TestEmailPayload.Type => ({})),
      );
      const to = body.to && body.to.length > 0 ? body.to : deps.alertEmail;
      const subject =
        body.subject && body.subject.length > 0 ? body.subject : "[Pigeon] Test alert email";
      const text =
        body.text && body.text.length > 0
          ? body.text
          : "This is a simulated Pigeon alert email generated during alchemy dev.";

      yield* deps.email.send({
        from: deps.fromEmail,
        to,
        subject,
        text,
      });

      return yield* HttpServerResponse.json({
        sent: true,
        from: deps.fromEmail,
        to,
        subject,
      });
    }).pipe(
      Effect.catch((error) =>
        HttpServerResponse.json(
          {
            sent: false,
            error: String(error),
          },
          { status: 500 },
        ),
      ),
    ),
  );

  const NotifierLive = makeNotifierLayer({
    db: deps.db,
    email: deps.email,
    fromEmail: deps.fromEmail,
    defaultAlertEmail: deps.alertEmail,
    publicUrl: deps.publicUrl,
    webhookTimeoutMs: deps.webhookTimeoutMs,
    fetch: deps.fetch,
  });

  const authRuntime = createAuthRuntime(deps.auth);
  const AuthRoutes = makeAuthRoutes(authRuntime, deps.isDev);
  const AuthMiddleware = makeAuthMiddleware(authRuntime, deps.isDev);

  const ApiLayer = HttpApiBuilder.layer(PigeonApi).pipe(
    Layer.provide(HealthLive),
    Layer.provide(PingLive),
    Layer.provide(ChecksLive),
    Layer.provide(PingsLive),
    Layer.provide(ChannelsLive),
    Layer.provide(DashboardLive),
    Layer.provide(NotifierLive),
    Layer.provide(Etag.layerWeak),
    Layer.provide(HttpPlatform.layer),
  );

  const BaseRoutes = Layer.mergeAll(ApiLayer, DevEmailRoute, AuthRoutes, AuthMiddleware);
  const AssetsRoutes = deps.assets ? makeAssetsFallbackRoutes(deps.assets) : Layer.empty;

  return Layer.mergeAll(BaseRoutes, AssetsRoutes);
};
