import "./load-env.ts";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

import PigeonWorker from "./apps/api/src/index.ts";
import { pingAccessProps } from "./scripts/ping-access.ts";

const issueEmail = (process.env.PIGEON_ISSUE_EMAIL || process.env.PIGEON_ALERT_EMAIL)?.trim();

export default Alchemy.Stack(
  "pigeon",
  {
    providers: Cloudflare.providers(),
    state: process.env.ALCHEMY_DEV ? Alchemy.localState() : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const pingAccess = pingAccessProps(process.env);
    if (pingAccess) {
      yield* Cloudflare.Access.Application("PigeonPingAccess", pingAccess);
    }

    const worker = yield* PigeonWorker;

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
