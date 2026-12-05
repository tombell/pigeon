import type * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Apply from "alchemy/Apply";
import { havePropsChanged } from "alchemy/Diff";
import * as Output from "alchemy/Output";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { Stage } from "alchemy/Stage";
import { State } from "alchemy/State";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { afterEach, assert, expect, it, vi } from "vitest";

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

    providers: () => {
      const worker = cf.Workers.Worker;
      const live: Provider.ProviderService<Cloudflare.Workers.Worker> = {
        list: () => Effect.succeed([]),
        diff: ({ news, olds }) =>
          Effect.succeed({
            action: havePropsChanged(olds, news) ? "update" : "noop",
          }),
        reconcile: publishWorker,
        delete: () => Effect.die("Unexpected Worker deletion"),
      };
      const noWrites = {
        reconcile: () => Effect.die("Unexpected cloud write"),
        delete: () => Effect.die("Unexpected cloud deletion"),
      };
      return Layer.effect(
        cf.Providers,
        Provider.collection([worker, cf.Access.Application, cf.D1.Database]),
      ).pipe(
        Layer.provide(
          Layer.mergeAll(
            Provider.succeed(cf.D1.Database, noWrites),
            Provider.succeed(cf.Access.Application, {
              ...noWrites,
              reconcile: () => Effect.die("Access policy rejected"),
            }),
            Provider.effect(
              worker,
              Effect.succeed({
                ...live,
                modes: { live: Effect.succeed(live), local: Effect.succeed(live) },
              }),
            ),
          ),
        ),
      );
    },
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

it("waits for Access at publication and skips a Worker update for IP-only changes", async () => {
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
  // Seed a previous deployment with a different IP list, then use Alchemy's
  // planner to distinguish policy-only changes from combined changes.
  await Effect.runPromise(
    Effect.gen(function* () {
      const state = yield* yield* State;
      const outputs = {
        PigeonWorker: { workerName: "pigeon", url: "https://pigeon.example.com" },
        PigeonPingAccess: { domain: app.Props.domain },
        PigeonDb: { databaseId: "test-db" },
      };
      for (const [fqn, attr] of Object.entries(outputs)) {
        const resource = stack.resources[fqn]!;
        const prior = yield* Output.evaluate(resource.Props, outputs);
        const bindings = yield* Output.evaluate(stack.bindings[resource.FQN] ?? [], outputs);
        yield* state.set({
          stack: stack.name,
          stage: stack.stage,
          fqn: resource.FQN,
          value: {
            status: "created",
            fqn: resource.FQN,
            logicalId: resource.LogicalId,
            resourceType: resource.Type,
            namespace: resource.Namespace,
            instanceId: resource.FQN,
            providerVersion: 0,
            downstream: [],
            bindings,
            props:
              resource === app
                ? {
                    ...prior,
                    policies: [{ ...prior.policies[0], include: [{ ip: "192.0.2.1/32" }] }],
                  }
                : prior,
            attr,
          },
        });
      }
      const rotation = yield* Plan.make(stack);
      expect(rotation.resources.PigeonPingAccess?.action).toBe("update");
      expect(rotation.resources.PigeonWorker?.action).toBe("noop");
      worker.Props = { ...worker.Props, tags: ["worker-change"] };
      const combined = yield* Plan.make(stack);
      const plannedWorker = combined.resources.PigeonWorker!;
      assert(plannedWorker.action === "update");
      expect(Object.keys(Output.upstreamAny(plannedWorker.props))).toContain(app.FQN);
      const result = yield* Effect.exit(Apply.apply(combined));
      assert(Exit.isFailure(result));
      expect(Cause.pretty(result.cause)).toContain("Access policy rejected");
      expect(publishWorker).not.toHaveBeenCalled();
    }).pipe(
      Effect.provideContext(stack.services),
      Effect.provideService(Stage, stack.stage),
      Effect.provide(PlatformServices),
      Effect.scoped,
    ),
  );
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
