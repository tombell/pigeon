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

const unexpectedDelete = () => Effect.die("Unexpected deletion");
const publishWorker = vi.fn(() => Effect.die("Unexpected Worker deployment"));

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
          reconcile: () => Effect.die("Access policy rejected"),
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

afterEach(() => vi.unstubAllEnvs());

async function compileRouting(allowedIp?: string, dev?: string) {
  vi.stubEnv("PIGEON_AUTH_MODE", "password");
  vi.stubEnv("PIGEON_AUTH_SECRET", "test-only");
  vi.stubEnv("PIGEON_DOMAIN", "  Pigeon.Example.com/  ");
  vi.stubEnv("PIGEON_PING_ALLOWED_IP", allowedIp);
  vi.stubEnv("PIGEON_PING_ACCESS_APP_ID", undefined);
  vi.stubEnv("PIGEON_ISSUE_EMAIL", "");
  vi.stubEnv("PIGEON_ALERT_EMAIL", "");
  vi.stubEnv("ALCHEMY_DEV", dev);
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

it("blocks Worker publication when the ping Access policy fails", async () => {
  const stack = await compileRouting("203.0.113.42");
  const app = stack.resources.PigeonPingAccess!;
  const worker = stack.resources.PigeonWorker!;
  const props = worker.Props;
  expect(props.workersDev).toBe(false);
  expect(Object.keys(Output.upstreamAny(props.domain))).toEqual([app.FQN]);
  const name = await Effect.runPromise(
    Output.evaluate(props.domain.name, { [app.FQN]: { domain: app.Props.domain } }).pipe(
      Effect.provideContext(stack.services),
    ),
  );
  expect(name).toBe("pigeon.example.com");
  const deploy = Plan.make(stack).pipe(
    Effect.flatMap((plan) => Apply.apply(plan)),
    Effect.provideContext(stack.services),
    Effect.provideService(Stage, stack.stage),
    Effect.provide(PlatformServices),
    Effect.scoped,
  );
  await expect(Effect.runPromise(deploy)).rejects.toThrow("Access policy rejected");
  expect(publishWorker).not.toHaveBeenCalled();
});

it.each([
  [undefined, undefined],
  ["203.0.113.42", "1"],
])("normalizes unrestricted and local routes", async (ips, dev) => {
  const stack = await compileRouting(ips, dev);
  expect(stack.resources.PigeonPingAccess).toBeUndefined();
  expect(stack.resources.PigeonWorker!.Props.domain).toEqual({ name: "pigeon.example.com" });
  expect(stack.resources.PigeonWorker!.Props.workersDev).toBeUndefined();
});
