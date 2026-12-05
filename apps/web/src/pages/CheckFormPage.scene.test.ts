import { assert, describe, it } from "@effect/vitest";
import { CheckId } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import { CheckForm } from "#components/check-form/CheckForm.ts";
import { ApiError } from "#lib/api.ts";

import { childrenOf, makeChannel, makeCheck } from "../testing/fixtures.ts";
import { CheckFormPageNoDeps, RetryCheck } from "./CheckFormPage.ts";

const channels = { channels: [makeChannel()] };

describe("CheckFormPage", () => {
  it.effect("waits for the check, then edits it from its saved values", () =>
    Effect.gen(function* () {
      const id = CheckId.make("chk_1");
      const check = makeCheck({
        id: "chk_1",
        name: "Nightly backup",
        tags: ["db", "prod"],
        schedule: {
          scheduleType: "cron",
          cronExpr: "0 3 * * *",
          timezone: "Europe/London",
          graceSeconds: 1800,
        },
        channelIds: ["chn_1"],
      });
      const s = yield* HtmlScene.make(CheckFormPageNoDeps, { checkId: id });
      s.keepPending("check")
        .loaded("channels", channels)
        .expect(HtmlLocator.role("status", { name: "Loading check" }))
        .toExist();
      assert.deepStrictEqual(childrenOf(s.root, CheckForm), []);
      s.loadFailed(
        "check",
        new ApiError({
          message: "Check unavailable",
          reason: "Unreachable",
          field: null,
          status: null,
        }),
      );
      assert.deepStrictEqual(childrenOf(s.root, CheckForm), []);
      s.click(HtmlLocator.role("button", { name: "Retry" }))
        .expectExact(RetryCheck.make({ id }))
        .resolve(RetryCheck, undefined)
        .loaded("check", check);
      const [form] = childrenOf(s.root, CheckForm);
      assert.strictEqual(form?.key, "chk_1");
      assert.deepInclude(form?.props, {
        checkId: id,
        loadError: null,
        initial: {
          name: "Nightly backup",
          description: "",
          tagsText: "db, prod",
          scheduleType: "cron",
          periodValue: "1",
          periodUnit: "hours",
          cronExpr: "0 3 * * *",
          timezone: "Europe/London",
          graceValue: "30",
          graceUnit: "minutes",
          channelIds: ["chn_1"],
        },
      });
    }),
  );

  it.effect("still offers the form when channels fail to load", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormPageNoDeps, { checkId: null });
      s.loadFailed(
        "channels",
        new ApiError({
          message: "Unable to reach the Pigeon API.",
          reason: "Unreachable",
          field: null,
          status: null,
        }),
      );
      const [form] = childrenOf(s.root, CheckForm);
      assert.strictEqual(form?.key, "new");
      assert.deepInclude(form?.props, {
        checkId: null,
        channels: [],
        loadError: "Unable to reach the Pigeon API.",
      });
    }),
  );
});
