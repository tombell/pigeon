import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import {
  Channel,
  ChannelDeliveryError,
  ChannelId,
  ChannelNotFound,
  Check,
  CheckId,
  CheckNotFound,
  CheckSchedule,
  CreateChannelPayload,
  CreateCheckPayload,
  DashboardSummary,
  InvalidSchedule,
  makePigeonAuthClientFromHttpClient,
  makePigeonClient,
  Notification,
  NotificationId,
  PigeonApi,
  Ping,
  PingId,
  PingKey,
  PingKeyNotFound,
  Unauthorized,
  UpdateCheckPayload,
  ValidationError,
} from "./index.ts";
import { CronExpression, IanaTimezone, IsoTimestamp } from "./primitives.ts";

const NOW = "2026-11-27T21:00:00.000Z";
const NEXT_HOUR = "2026-11-27T22:00:00.000Z";

const decode = <A, E>(schema: Schema.Codec<A, E>, input: unknown): A =>
  Schema.decodeUnknownSync(schema)(input);

describe("@pigeon/contract primitives", () => {
  it("validates branded IDs and ping keys", () => {
    expect(decode(CheckId, "chk_01")).toBe("chk_01");
    expect(decode(PingId, "png_01")).toBe("png_01");
    expect(decode(ChannelId, "chn_01")).toBe("chn_01");
    expect(decode(NotificationId, "ntf_01")).toBe("ntf_01");
    expect(decode(PingKey, "abc12345_XYZ-99")).toBe("abc12345_XYZ-99");

    expect(() => decode(CheckId, "")).toThrow();
    expect(() => decode(PingKey, "short")).toThrow();
    expect(() => decode(PingKey, "has spaces!!")).toThrow();
  });

  it("validates ISO-8601 timestamps with explicit timezone", () => {
    expect(decode(IsoTimestamp, NOW)).toBe(NOW);
    expect(decode(IsoTimestamp, "2026-11-27T21:00:00+02:00")).toBe("2026-11-27T21:00:00+02:00");
    expect(() => decode(IsoTimestamp, "2026-11-27")).toThrow();
    expect(() => decode(IsoTimestamp, "2026-11-27T21:00:00")).toThrow();
    expect(() => decode(IsoTimestamp, "not-a-date")).toThrow();
  });

  it("validates IANA timezones", () => {
    expect(decode(IanaTimezone, "UTC")).toBe("UTC");
    expect(decode(IanaTimezone, "America/New_York")).toBe("America/New_York");
    expect(decode(IanaTimezone, "Europe/London")).toBe("Europe/London");

    expect(() => decode(IanaTimezone, "")).toThrow();
    expect(() => decode(IanaTimezone, "Mars/Olympus")).toThrow();
    expect(() => decode(IanaTimezone, " UTC ")).toThrow();
  });

  it("validates 5-field cron expressions", () => {
    expect(decode(CronExpression, "0 3 * * *")).toBe("0 3 * * *");
    expect(decode(CronExpression, "*/5 * * * 1-5")).toBe("*/5 * * * 1-5");

    expect(() => decode(CronExpression, "")).toThrow();
    expect(() => decode(CronExpression, "invalid")).toThrow();
    expect(() => decode(CronExpression, "99 * * * *")).toThrow();
    expect(() => decode(CronExpression, "* * *")).toThrow();
    expect(() => decode(CronExpression, "0 0 3 * * *")).toThrow();
  });
});

describe("@pigeon/contract schedule validation", () => {
  it("accepts valid period and cron schedules", () => {
    const period = decode(CheckSchedule, {
      scheduleType: "period",
      periodSeconds: 3600,
      graceSeconds: 300,
    });
    expect(period.scheduleType).toBe("period");

    const cron = decode(CheckSchedule, {
      scheduleType: "cron",
      cronExpr: "30 2 * * *",
      timezone: "America/New_York",
      graceSeconds: 600,
    });
    expect(cron.scheduleType).toBe("cron");

    const zeroGracePeriod = decode(CheckSchedule, {
      scheduleType: "period",
      periodSeconds: 60,
      graceSeconds: 0,
    });
    expect(zeroGracePeriod.graceSeconds).toBe(0);

    const zeroGraceCron = decode(CheckSchedule, {
      scheduleType: "cron",
      cronExpr: "0 * * * *",
      timezone: "UTC",
      graceSeconds: 0,
    });
    expect(zeroGraceCron.graceSeconds).toBe(0);
  });

  it("rejects invalid period and cron schedule payloads", () => {
    // Non-positive period or grace
    expect(() =>
      decode(CreateCheckPayload, {
        name: "Nightly backup",
        schedule: { scheduleType: "period", periodSeconds: 0, graceSeconds: 60 },
      }),
    ).toThrow();

    expect(() =>
      decode(CreateCheckPayload, {
        name: "Nightly backup",
        schedule: { scheduleType: "period", periodSeconds: 60, graceSeconds: -5 },
      }),
    ).toThrow();

    expect(() =>
      decode(CreateCheckPayload, {
        name: "Nightly backup",
        schedule: { scheduleType: "period", periodSeconds: 60.5, graceSeconds: 30 },
      }),
    ).toThrow();

    // Missing or invalid timezone for cron
    expect(() =>
      decode(CreateCheckPayload, {
        name: "Daily report",
        schedule: { scheduleType: "cron", cronExpr: "0 9 * * *", graceSeconds: 300 },
      }),
    ).toThrow();

    expect(() =>
      decode(CreateCheckPayload, {
        name: "Daily report",
        schedule: {
          scheduleType: "cron",
          cronExpr: "0 9 * * *",
          timezone: "Not/A_Zone",
          graceSeconds: 300,
        },
      }),
    ).toThrow();

    // Invalid cron expression
    expect(() =>
      decode(CreateCheckPayload, {
        name: "Daily report",
        schedule: {
          scheduleType: "cron",
          cronExpr: "61 25 * * *",
          timezone: "UTC",
          graceSeconds: 300,
        },
      }),
    ).toThrow();

    // Partial update with invalid schedule also fails
    expect(() =>
      decode(UpdateCheckPayload, {
        schedule: { scheduleType: "cron", cronExpr: "bad", timezone: "UTC", graceSeconds: 60 },
      }),
    ).toThrow();
  });
});

describe("@pigeon/contract domain models", () => {
  const sampleCheck = {
    id: "chk_01",
    pingKey: "backup_key_1234",
    name: "Postgres Nightly Backup",
    description: "pg_dump to R2",
    tags: ["prod", "database"],
    schedule: {
      scheduleType: "cron",
      cronExpr: "0 3 * * *",
      timezone: "UTC",
      graceSeconds: 900,
    },
    status: "up",
    lastPingAt: NOW,
    lastStartAt: null,
    nextDeadlineAt: NEXT_HOUR,
    channelIds: ["chn_01"],
    createdAt: NOW,
    updatedAt: NOW,
  } as const;

  const samplePing = {
    id: "png_01",
    checkId: "chk_01",
    kind: "success",
    receivedAt: NOW,
    body: "backup finished in 12s",
    remoteIp: "203.0.113.10",
    userAgent: "curl/8.7.1",
    exitCode: 0,
    durationMs: 12_000,
    priorStatus: "up",
  } as const;

  const sampleNotification = {
    id: "ntf_01",
    checkId: "chk_01",
    channelId: "chn_01",
    event: "down",
    status: "sent",
    attemptedAt: NOW,
    deliveredAt: NOW,
    error: null,
  } as const;

  it("decodes Check, Ping, Channel, Notification, and DashboardSummary", () => {
    const check = decode(Check, sampleCheck);
    expect(check.status).toBe("up");
    expect(check.schedule.scheduleType).toBe("cron");

    const ping = decode(Ping, samplePing);
    expect(ping.kind).toBe("success");
    expect(ping.durationMs).toBe(12_000);

    const emailChannel = decode(Channel, {
      id: "chn_01",
      name: "Ops Email",
      config: { type: "email", address: "ops@example.com" },
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(emailChannel.config.type).toBe("email");

    const webhookChannel = decode(Channel, {
      id: "chn_02",
      name: "Discord Alerts",
      config: {
        type: "webhook",
        url: "https://discord.com/api/webhooks/123/abc",
        preset: "discord",
        headers: { "X-Custom": "1" },
      },
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(webhookChannel.config.type).toBe("webhook");

    const notification = decode(Notification, sampleNotification);
    expect(notification.event).toBe("down");

    const summary = decode(DashboardSummary, {
      counts: { total: 1, new: 0, up: 1, grace: 0, down: 0, paused: 0 },
      recentlyDown: [],
      upcomingDeadlines: [sampleCheck],
      recentNotifications: [sampleNotification],
      generatedAt: NOW,
    });
    expect(summary.counts.total).toBe(1);
    expect(summary.upcomingDeadlines).toHaveLength(1);
  });

  it("rejects invalid email and webhook channel payloads", () => {
    expect(() =>
      decode(CreateChannelPayload, {
        name: "Bad Email",
        config: { type: "email", address: "not-an-email" },
      }),
    ).toThrow();

    expect(() =>
      decode(CreateChannelPayload, {
        name: "Bad Webhook",
        config: { type: "webhook", url: "ftp://example.com/hook", preset: "generic" },
      }),
    ).toThrow();
  });
});

describe("@pigeon/contract tagged errors", () => {
  it("constructs and round-trips tagged errors with consistent _tag", () => {
    const errors = [
      new CheckNotFound({ checkId: "chk_1", message: "missing" }),
      new PingKeyNotFound({ pingKey: "key_12345678", message: "missing" }),
      new ChannelNotFound({ channelId: "chn_1", message: "missing" }),
      new Unauthorized({ message: "auth required" }),
      new InvalidSchedule({ message: "bad cron", field: "schedule.cronExpr" }),
      new ValidationError({
        message: "invalid input",
        issues: [{ path: "name", message: "required" }],
      }),
      new ChannelDeliveryError({ channelId: "chn_1", message: "upstream 500" }),
    ];

    expect(errors.map((error) => error._tag)).toEqual([
      "CheckNotFound",
      "PingKeyNotFound",
      "ChannelNotFound",
      "Unauthorized",
      "InvalidSchedule",
      "ValidationError",
      "ChannelDeliveryError",
    ]);
  });
});

describe("@pigeon/contract HttpApi & HttpApiClient", () => {
  it("round-trips typed success and tagged error responses through HttpApiBuilder and HttpApiClient", async () => {
    const checkId = decode(CheckId, "chk_01");
    const channelId = decode(ChannelId, "chn_01");
    const pingKey = decode(PingKey, "backup_key_1234");

    const sampleCheck: Check = {
      id: checkId,
      pingKey,
      name: "Nightly Backup",
      description: null,
      tags: ["prod"],
      schedule: { scheduleType: "period", periodSeconds: 3600, graceSeconds: 300 },
      status: "up",
      lastPingAt: NOW,
      lastStartAt: null,
      nextDeadlineAt: NEXT_HOUR,
      channelIds: [channelId],
      createdAt: NOW,
      updatedAt: NOW,
    };

    const HealthTest = HttpApiBuilder.group(PigeonApi, "health", (handlers) =>
      handlers.handle("check", () =>
        Effect.succeed({
          status: "ok" as const,
          service: "pigeon",
          database: "ok" as const,
          schemaVersion: "0001",
          timestamp: NOW,
        }),
      ),
    );

    const ChecksTest = HttpApiBuilder.group(PigeonApi, "checks", (handlers) =>
      handlers
        .handle("list", () => Effect.succeed({ checks: [sampleCheck] }))
        .handle("get", ({ params }) =>
          params.id === checkId
            ? Effect.succeed(sampleCheck)
            : Effect.fail(new CheckNotFound({ checkId: params.id, message: "Not found" })),
        )
        .handle("create", ({ payload }) =>
          Effect.succeed({
            ...sampleCheck,
            name: payload.name,
            schedule: payload.schedule,
          }),
        )
        .handle("update", ({ payload }) =>
          Effect.succeed({
            ...sampleCheck,
            name: payload.name ?? sampleCheck.name,
          }),
        )
        .handle("pause", () => Effect.succeed({ ...sampleCheck, status: "paused" as const }))
        .handle("resume", () => Effect.succeed({ ...sampleCheck, status: "up" as const }))
        .handle("delete", () => Effect.void)
        .handle("previewSchedule", () => Effect.succeed({ occurrences: [] })),
    );

    const PingsTest = HttpApiBuilder.group(PigeonApi, "pings", (handlers) =>
      handlers.handle("list", () => Effect.succeed({ pings: [], nextCursor: null })),
    );

    const PingTest = HttpApiBuilder.group(PigeonApi, "ping", (handlers) =>
      handlers
        .handle("get", ({ params }) =>
          params.key === pingKey
            ? Effect.succeed({
                ok: true,
                pingKey: params.key,
                kind: "success" as const,
                receivedAt: NOW,
              })
            : Effect.fail(new PingKeyNotFound({ pingKey: params.key, message: "Unknown key" })),
        )
        .handle("post", ({ params }) =>
          Effect.succeed({
            ok: true,
            pingKey: params.key,
            kind: "success" as const,
            receivedAt: NOW,
          }),
        )
        .handle("startGet", ({ params }) =>
          Effect.succeed({
            ok: true,
            pingKey: params.key,
            kind: "start" as const,
            receivedAt: NOW,
          }),
        )
        .handle("start", ({ params }) =>
          Effect.succeed({
            ok: true,
            pingKey: params.key,
            kind: "start" as const,
            receivedAt: NOW,
          }),
        )
        .handle("failGet", ({ params }) =>
          Effect.succeed({ ok: true, pingKey: params.key, kind: "fail" as const, receivedAt: NOW }),
        )
        .handle("fail", ({ params }) =>
          Effect.succeed({ ok: true, pingKey: params.key, kind: "fail" as const, receivedAt: NOW }),
        )
        .handle("exitCodeGet", ({ params }) =>
          Effect.succeed({
            ok: true,
            pingKey: params.key,
            kind: "exit_code" as const,
            exitCode: params.exitCode,
            receivedAt: NOW,
          }),
        )
        .handle("exitCode", ({ params }) =>
          Effect.succeed({
            ok: true,
            pingKey: params.key,
            kind: "exit_code" as const,
            exitCode: params.exitCode,
            receivedAt: NOW,
          }),
        ),
    );

    const ChannelsTest = HttpApiBuilder.group(PigeonApi, "channels", (handlers) =>
      handlers
        .handle("list", () => Effect.succeed({ channels: [] }))
        .handle("get", ({ params }) =>
          Effect.fail(new ChannelNotFound({ channelId: params.id, message: "Not found" })),
        )
        .handle("create", ({ payload }) =>
          Effect.succeed({
            id: channelId,
            name: payload.name,
            config: payload.config,
            enabled: payload.enabled ?? true,
            createdAt: NOW,
            updatedAt: NOW,
          }),
        )
        .handle("update", ({ params }) =>
          Effect.fail(new ChannelNotFound({ channelId: params.id, message: "Not found" })),
        )
        .handle("delete", () => Effect.void)
        .handle("test", ({ params }) =>
          Effect.succeed({
            notification: {
              id: decode(NotificationId, "ntf_test"),
              checkId: null,
              channelId: params.id,
              event: "test" as const,
              status: "sent" as const,
              attemptedAt: NOW,
              deliveredAt: NOW,
              error: null,
            },
          }),
        ),
    );

    const DashboardTest = HttpApiBuilder.group(PigeonApi, "dashboard", (handlers) =>
      handlers
        .handle("summary", () =>
          Effect.succeed({
            counts: { total: 1, new: 0, up: 1, grace: 0, down: 0, paused: 0 },
            recentlyDown: [],
            upcomingDeadlines: [sampleCheck],
            recentNotifications: [],
            generatedAt: NOW,
          }),
        )
        .handle("runs", () => Effect.succeed({ histories: [] })),
    );

    const ApiLayer = HttpApiBuilder.layer(PigeonApi).pipe(
      Layer.provide(HealthTest),
      Layer.provide(ChecksTest),
      Layer.provide(PingsTest),
      Layer.provide(PingTest),
      Layer.provide(ChannelsTest),
      Layer.provide(DashboardTest),
      Layer.provide(Etag.layerWeak),
      Layer.provide(HttpPlatform.layer),
      Layer.provide(FileSystem.layerNoop({})),
      Layer.provide(Path.layer),
    );

    const { handler, dispose } = HttpRouter.toWebHandler(ApiLayer);

    try {
      const mockFetch: typeof globalThis.fetch = (input, init) => {
        const request =
          typeof input === "object" && "method" in input ? input : new Request(input, init);
        return handler(request);
      };

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const client = yield* makePigeonClient({
            baseUrl: "https://pigeon.test",
            fetch: mockFetch,
          });

          const health = yield* client.health.check();
          const listed = yield* client.checks.list({ query: {} });
          const created = yield* client.checks.create({
            payload: {
              name: "Cron Job",
              schedule: {
                scheduleType: "cron",
                cronExpr: "*/15 * * * *",
                timezone: "UTC",
                graceSeconds: 120,
              },
            },
          });
          const missingCheck = yield* client.checks
            .get({ params: { id: decode(CheckId, "chk_missing") } })
            .pipe(Effect.flip);
          const pingStart = yield* client.ping.start({ params: { key: pingKey } });
          const pingExit = yield* client.ping.exitCode({
            params: { key: pingKey, exitCode: 2 },
          });
          const missingPing = yield* client.ping
            .get({ params: { key: "unknown_key_999" } })
            .pipe(Effect.flip);
          const dashboard = yield* client.dashboard.summary();

          return {
            health,
            listed,
            created,
            missingCheck,
            pingStart,
            pingExit,
            missingPing,
            dashboard,
          };
        }),
      );

      expect(result.health.status).toBe("ok");
      expect(result.listed.checks).toHaveLength(1);
      expect(result.created.schedule.scheduleType).toBe("cron");
      expect(result.missingCheck._tag).toBe("CheckNotFound");
      expect(result.pingStart.kind).toBe("start");
      expect(result.pingExit.kind).toBe("exit_code");
      expect(result.pingExit.exitCode).toBe(2);
      expect(result.missingPing._tag).toBe("PingKeyNotFound");
      expect(result.dashboard.counts.up).toBe(1);
    } finally {
      await dispose();
    }
  });
});

describe("@pigeon/contract auth client", () => {
  it("decodes the session and a refused login from the auth endpoints", async () => {
    const requests: Array<string> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : "url" in input ? input.url : input.href,
      );
      requests.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (url.pathname === "/api/auth/session") {
        return Response.json({ authenticated: false, mode: "password" });
      }
      return Response.json(
        { _tag: "Unauthorized", message: "Invalid credentials." },
        { status: 401 },
      );
    };

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const auth = yield* makePigeonAuthClientFromHttpClient({ baseUrl: "https://pigeon.test" });
        const session = yield* auth.session();
        const login = yield* auth.login({ payload: { password: "wrong" } }).pipe(Effect.flip);
        return { session, login };
      }).pipe(
        Effect.provide(
          FetchHttpClient.layer.pipe(
            Layer.provide(Layer.succeed(FetchHttpClient.Fetch, mockFetch)),
          ),
        ),
      ),
    );

    expect(result.session).toEqual({ authenticated: false, mode: "password" });
    expect(result.login).toMatchObject({ _tag: "Unauthorized", message: "Invalid credentials." });
    expect(requests).toEqual(["GET /api/auth/session", "POST /api/auth/login"]);
  });
});
