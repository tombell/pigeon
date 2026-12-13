import "./load-env.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";

import { pigeonHostname } from "./apps/api/src/domain.ts";
import PigeonWorker, { PigeonWorkerConfig } from "./apps/api/src/index.ts";
import { dashboardAccessProps } from "./scripts/dashboard-access.ts";
import { pingAccessProps } from "./scripts/ping-access.ts";

const issueEmail = (process.env.PIGEON_ISSUE_EMAIL || process.env.PIGEON_ALERT_EMAIL)?.trim();
const hostname = pigeonHostname(process.env.PIGEON_DOMAIN);

export default Alchemy.Stack(
  "pigeon",
  {
    providers: Cloudflare.providers(),
    state: process.env.ALCHEMY_DEV ? Alchemy.localState() : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const dashboardAccess = dashboardAccessProps(process.env);
    const dashboardApp = dashboardAccess
      ? yield* Cloudflare.Access.Application("PigeonAccess", dashboardAccess)
      : undefined;

    const pingAccess = pingAccessProps(process.env);
    const pingApp = pingAccess
      ? yield* Cloudflare.Access.Application("PigeonPingAccess", pingAccess)
      : undefined;

    const accessGuards: Array<Output.Output<void>> = [];
    if (dashboardApp && hostname) {
      accessGuards.push(
        Output.map(dashboardApp.domain, (protectedDomain) => {
          if (protectedDomain !== hostname) {
            throw new Error("The dashboard Access application must protect PIGEON_DOMAIN.");
          }
        }),
      );
    }
    if (pingApp && hostname) {
      accessGuards.push(
        Output.map(pingApp.domain, (protectedPath) => {
          if (protectedPath !== `${hostname}/ping/*`) {
            throw new Error("The ping Access application must protect PIGEON_DOMAIN/ping/*.");
          }
        }),
      );
    }

    // The hostname is known, but it can only be published once Access is ready.
    const workerHostname =
      hostname && accessGuards.length > 0
        ? Output.map(Output.all(...accessGuards), () => hostname)
        : hostname;
    const worker = yield* Effect.provideService(PigeonWorker, PigeonWorkerConfig, {
      domain: workerHostname ? { name: workerHostname } : undefined,
      workersDev: dashboardApp || pingApp ? false : undefined,
      env: dashboardApp ? { PIGEON_ACCESS_AUD: dashboardApp.aud } : undefined,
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
