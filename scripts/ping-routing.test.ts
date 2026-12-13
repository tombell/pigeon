import type * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Apply from "alchemy/Apply";
import * as Output from "alchemy/Output";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { Stage } from "alchemy/Stage";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, expect, it, vi } from "vitest";

interface WorkerReconcileInput {
  readonly news: Cloudflare.Workers.WorkerProps<{ readonly PIGEON_ACCESS_AUD?: string }>;
  readonly bindings: ReadonlyArray<{
    readonly data?: { readonly bindings?: ReadonlyArray<Cloudflare.Workers.WorkerBinding> };
  }>;
}

const unexpectedDelete = () => Effect.die("Unexpected deletion");
const publishWorker = vi.fn(
  (_input: WorkerReconcileInput): Effect.Effect<Cloudflare.Workers.Worker["Attributes"]> =>
    Effect.die("Unexpected Worker deployment"),
);
const reconcileAccess = vi.fn(
  (_input: {
    id: string;
    news: Cloudflare.Access.ApplicationProps;
  }): Effect.Effect<Cloudflare.Access.ApplicationAttributes> =>
    Effect.die("Access policy rejected"),
);

vi.mock("alchemy", async (original) => {
  const alchemy = await original<typeof Alchemy>();
  return { ...alchemy, localState: alchemy.inMemoryState };
});
vi.mock("../load-env.ts", () => ({}));
vi.mock("@alchemy.run/cloudflare", async (original) => {
  const cf = await original<typeof Cloudflare>();
  return {
    ...cf,
    state: () => Alchemy.inMemoryState(),

    providers: () =>
      Layer.mergeAll(
        Provider.effect(
          cf.Workers.Worker,
          Effect.succeed({ reconcile: publishWorker, delete: unexpectedDelete }),
        ),
        Provider.succeed(cf.Access.Application, {
          reconcile: reconcileAccess,
          delete: unexpectedDelete,
        }),
        Provider.succeed(cf.D1.Database, {
          reconcile: () =>
            Effect.succeed({
              accountId: "test",
              databaseId: "test-db",
              databaseName: "pigeon",
              jurisdiction: "default",
              readReplication: undefined,
              migrationsDir: undefined,
              migrationsTable: undefined,
              migrationsHashes: {},
              importHashes: {},
            }),
          delete: unexpectedDelete,
        }),
      ),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  publishWorker.mockReset();
  publishWorker.mockImplementation(() => Effect.die("Unexpected Worker deployment"));
  reconcileAccess.mockReset();
  reconcileAccess.mockImplementation(() => Effect.die("Access policy rejected"));
});

async function compileRouting(options?: {
  authMode?: string;
  allowedEmails?: string;
  accessAppId?: string;
  accessAud?: string;
  allowedIp?: string;
  dev?: string;
}) {
  vi.stubEnv("PIGEON_AUTH_MODE", options?.authMode ?? "password");
  vi.stubEnv("PIGEON_AUTH_SECRET", "test-only");
  vi.stubEnv("PIGEON_ACCESS_TEAM_DOMAIN", "myteam.cloudflareaccess.com");
  vi.stubEnv("PIGEON_ACCESS_ALLOWED_EMAILS", options?.allowedEmails);
  vi.stubEnv("PIGEON_ACCESS_APP_ID", options?.accessAppId);
  vi.stubEnv("PIGEON_ACCESS_AUD", options?.accessAud);
  vi.stubEnv("PIGEON_DOMAIN", "  Pigeon.Example.com/  ");
  vi.stubEnv("PIGEON_PING_ALLOWED_IP", options?.allowedIp);
  vi.stubEnv("PIGEON_PING_ACCESS_APP_ID", undefined);
  vi.stubEnv("PIGEON_ISSUE_EMAIL", "");
  vi.stubEnv("PIGEON_ALERT_EMAIL", "");
  vi.stubEnv("ALCHEMY_DEV", options?.dev);
  vi.resetModules();
  const { default: stack } = await import("../alchemy.run.ts");
  return Effect.runPromise(
    stack.pipe(
      Effect.provideService(Stage, "test"),
      Effect.provide(PlatformServices),
      Effect.scoped,
    ),
  );
}

function applyStack(stack: Awaited<ReturnType<typeof compileRouting>>) {
  return Plan.make(stack).pipe(
    Effect.flatMap((plan) => Apply.apply(plan)),
    Effect.provideContext(stack.services),
    Effect.provideService(Stage, stack.stage),
    Effect.provide(PlatformServices),
    Effect.scoped,
  );
}

it("blocks Worker publication when the ping Access policy fails", async () => {
  const stack = await compileRouting({ allowedIp: "203.0.113.42" });
  const app = stack.resources.PigeonPingAccess!;
  const worker = stack.resources.PigeonWorker!;
  const props = worker.Props;
  expect(stack.resources.PigeonAccess).toBeUndefined();
  expect(props.workersDev).toBe(false);
  expect(Object.keys(Output.upstreamAny(props.domain))).toEqual([app.FQN]);
  const name = await Effect.runPromise(
    Output.evaluate(props.domain.name, { [app.FQN]: { domain: app.Props.domain } }).pipe(
      Effect.provideContext(stack.services),
    ),
  );
  expect(name).toBe("pigeon.example.com");
  await expect(Effect.runPromise(applyStack(stack))).rejects.toThrow("Access policy rejected");
  expect(publishWorker).not.toHaveBeenCalled();
});

it("provisions dashboard Access, gates domain publication, and binds aud into PIGEON_ACCESS_AUD", async () => {
  const managedAud = "managed-dashboard-aud-tag";
  reconcileAccess.mockImplementation(({ id, news }) =>
    Effect.succeed({
      applicationId: id === "PigeonAccess" ? "app-dashboard" : "app-ping",
      aud: id === "PigeonAccess" ? managedAud : "ping-aud-tag",
      domain: news.domain ?? "",
      destinations: undefined,
      oauthConfiguration: undefined,
      saasApp: undefined,
      type: news.type,
      name: news.name ?? id,
      accountId: "test",
      createdAt: undefined,
      updatedAt: undefined,
    }),
  );
  publishWorker.mockImplementation(() =>
    Effect.succeed({
      workerId: "worker-id",
      workerName: "pigeon-test",
      namespace: undefined,
      logpush: undefined,
      accountId: "test",
      url: "https://pigeon.example.com",
      urls: ["https://pigeon.example.com"],
      domain: { name: "pigeon.example.com", aliases: [], redirects: [] },
      tags: undefined,
      durableObjectNamespaces: {},
      routes: [],
      crons: [],
    }),
  );

  const stack = await compileRouting({
    authMode: "access",
    allowedEmails: "you@example.com",
    accessAud: "stale-manual-aud",
    allowedIp: "203.0.113.42",
  });
  const dashboardApp = stack.resources.PigeonAccess!;
  const pingApp = stack.resources.PigeonPingAccess!;
  const worker = stack.resources.PigeonWorker!;
  const props = worker.Props;

  expect(props.workersDev).toBe(false);
  expect(Object.keys(Output.upstreamAny(props.domain)).sort()).toEqual(
    [dashboardApp.FQN, pingApp.FQN].sort(),
  );

  await Effect.runPromise(applyStack(stack));

  expect(publishWorker).toHaveBeenCalledTimes(1);
  const workerCall = publishWorker.mock.calls[0]![0];
  expect(workerCall.news.domain).toEqual({ name: "pigeon.example.com" });
  expect(workerCall.news.workersDev).toBe(false);
  const allWorkerBindings = workerCall.bindings.flatMap((entry) => entry.data?.bindings ?? []);
  expect(allWorkerBindings).toContainEqual({
    type: "plain_text",
    name: "PIGEON_ACCESS_AUD",
    text: managedAud,
  });
  expect(workerCall.news.env?.PIGEON_ACCESS_AUD).toBe(managedAud);
});

it("blocks Worker publication when the dashboard Access application fails", async () => {
  const stack = await compileRouting({
    authMode: "access",
    allowedEmails: "you@example.com",
  });
  const dashboardApp = stack.resources.PigeonAccess!;
  const worker = stack.resources.PigeonWorker!;

  expect(stack.resources.PigeonPingAccess).toBeUndefined();
  expect(worker.Props.workersDev).toBe(false);
  expect(Object.keys(Output.upstreamAny(worker.Props.domain))).toEqual([dashboardApp.FQN]);
  await expect(
    Effect.runPromise(
      Output.evaluate(worker.Props.domain.name, {
        [dashboardApp.FQN]: { domain: "other.example.com" },
      }).pipe(Effect.provideContext(stack.services)),
    ),
  ).rejects.toThrow("The dashboard Access application must protect PIGEON_DOMAIN.");

  await expect(Effect.runPromise(applyStack(stack))).rejects.toThrow("Access policy rejected");
  expect(publishWorker).not.toHaveBeenCalled();
});

it.each([
  { authMode: "password" },
  { authMode: "password", allowedIp: "203.0.113.42", dev: "1" },
  { authMode: "access", allowedEmails: "you@example.com", allowedIp: "203.0.113.42", dev: "1" },
])("normalizes unrestricted and local routes (%j)", async (options) => {
  const stack = await compileRouting(options);
  expect(stack.resources.PigeonAccess).toBeUndefined();
  expect(stack.resources.PigeonPingAccess).toBeUndefined();
  expect(stack.resources.PigeonWorker!.Props.domain).toEqual({ name: "pigeon.example.com" });
  expect(stack.resources.PigeonWorker!.Props.workersDev).toBeUndefined();
});
