import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

type WorkerProvider = Provider.ProviderService<Cloudflare.Workers.Worker>;

// The Access application gates publication, but its configured hostname is already
// known. Let the normal Worker diff compare that hostname and all other inputs.
// Apply still gets the original Output and waits for Access when publishing changes.
function withPingHostname(provider: WorkerProvider, hostname: string): WorkerProvider {
  const diff = provider.diff?.bind(provider);
  if (!diff) {
    return provider;
  }
  return {
    ...provider,
    diff(input) {
      const news = input.news;
      if (!news || !("domain" in news)) {
        return diff(input);
      }
      const domain = news.domain;
      if (
        input.fqn === "PigeonWorker" &&
        domain &&
        typeof domain === "object" &&
        "name" in domain &&
        Output.isOutput(domain.name) &&
        Object.hasOwn(Output.upstreamAny(domain.name), "PigeonPingAccess")
      ) {
        return diff({ ...input, news: { ...news, domain: { ...domain, name: hostname } } });
      }
      return diff(input);
    },
  };
}

export function pigeonProviders(hostname: string | undefined) {
  const providers = Cloudflare.providers();
  if (!hostname) {
    return providers;
  }
  const worker = Cloudflare.Workers.Worker;
  return Provider.effect(
    worker,
    Effect.gen(function* () {
      const registration = (yield* Cloudflare.Providers).get<Cloudflare.Workers.Worker>(
        worker.Type,
      );
      if (!registration?.modes) {
        throw new Error("Expected the Cloudflare Worker's live and local providers.");
      }
      return {
        ...registration,
        modes: {
          ...registration.modes,
          live: Effect.map(registration.modes.live, (live) => withPingHostname(live, hostname)),
        },
      };
    }),
  ).pipe(Layer.provideMerge(providers));
}
