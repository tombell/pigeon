import "./load-env.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";

import { pigeonHostname } from "./apps/api/src/domain.ts";
import PigeonWorker, { PigeonWorkerRouting } from "./apps/api/src/index.ts";
import { pingAccessProps } from "./scripts/ping-access.ts";
import { pigeonProviders } from "./scripts/ping-worker-provider.ts";

const issueEmail = (process.env.PIGEON_ISSUE_EMAIL || process.env.PIGEON_ALERT_EMAIL)?.trim();
const hostname = pigeonHostname(process.env.PIGEON_DOMAIN);

export default Alchemy.Stack(
  "pigeon",
  {
    providers: pigeonProviders(
      !process.env.ALCHEMY_DEV && process.env.PIGEON_PING_ALLOWED_IP ? hostname : undefined,
    ),
    state: process.env.ALCHEMY_DEV ? Alchemy.localState() : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const pingAccess = pingAccessProps(process.env);
    const app = pingAccess
      ? yield* Cloudflare.Access.Application("PigeonPingAccess", pingAccess)
      : undefined;

    // The hostname is known, but it can only be published once Access is ready.
    const workerHostname =
      app && hostname
        ? Output.map(app.domain, (protectedPath) => {
            if (protectedPath !== `${hostname}/ping/*`) {
              throw new Error("The ping Access application must protect PIGEON_DOMAIN/ping/*.");
            }
            return hostname;
          })
        : hostname;
    const worker = yield* Effect.provideService(PigeonWorker, PigeonWorkerRouting, {
      domain: workerHostname ? { name: workerHostname } : undefined,
      workersDev: app ? false : undefined,
    });

    // Email the operator when the Worker itself starts failing. Workers Issues
    // notifications are account-level Cloudflare resources, so skip them in
    // local dev.
    if (issueEmail && !process.env.ALCHEMY_DEV) {
      const policy = yield* Cloudflare.Alerting.NotificationPolicy("PigeonIssuePolicy", {
        alertType: "workers_observability_real_time_issue",
        description: "Email when the Pigeon Worker records a Workers Issue",
        mechanisms: { email: [{ id: issueEmail }] },
      });

      yield* Cloudflare.Workers.IssueAutomation("PigeonIssueAlerts", {
        policyId: policy.policyId,
        service: worker.workerName,
        afterOccurrences: 1,
      });
    }

    return {
      url: worker.url,
    };
  }),
);
