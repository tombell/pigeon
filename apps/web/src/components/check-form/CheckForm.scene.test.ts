import { assert, describe, it } from "@effect/vitest";
import { CheckId } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ChannelEditor, ChannelEditorEvents } from "#components/channels/ChannelEditor.ts";
import { ApiError } from "#lib/api.ts";
import { makeEmptyForm } from "#lib/channel-form.ts";
import type { CheckFormValues } from "#lib/schedule.ts";

import { AppNavigation } from "../../routes.ts";
import { childrenOf, makeChannel } from "../../testing/fixtures.ts";
import { CheckFormMessage, CheckFormNoDeps, SaveCheck } from "./CheckForm.ts";

const initial: CheckFormValues = {
  name: "",
  description: "",
  tagsText: "",
  scheduleType: "period",
  periodValue: "1",
  periodUnit: "hours",
  cronExpr: "0 3 * * *",
  timezone: "UTC",
  graceValue: "10",
  graceUnit: "minutes",
  channelIds: [],
};

const ops = makeChannel({ id: "chn_1", name: "Ops webhook" });
const props = { checkId: null, channels: [ops], initial, loadError: null };

const preview = {
  occurrences: [
    { expectedAt: "2026-11-27T13:00:00.000Z", graceEndsAt: "2026-11-27T13:10:00.000Z" },
    { expectedAt: "2026-11-27T14:00:00.000Z", graceEndsAt: "2026-11-27T14:10:00.000Z" },
  ],
};

const name = HtmlLocator.label("Name *");
const create = HtmlLocator.role("button", { name: "Create check" });

describe("CheckForm", () => {
  it.effect("flags a missing name only once the user submits", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormNoDeps, props);
      s.loaded("preview", preview)
        .expect(Locator.text("Check name is required."))
        .toBeAbsent()
        .click(create)
        .expectNone()
        .expect(Locator.text("Check name is required."))
        .toExist()
        .type(name, "Nightly backup")
        .expect(Locator.text("Check name is required."))
        .toBeAbsent();
    }),
  );

  it.effect("creates the check and opens its flight log", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormNoDeps, props);
      const id = CheckId.make("chk_new");
      s.loaded("preview", preview)
        .type(name, "Nightly backup")
        .type(HtmlLocator.label("Tags (comma-separated)"), "db, prod")
        .click(HtmlLocator.role("checkbox", { name: /Ops webhook/ }))
        .click(create)
        .expectExact(
          SaveCheck.make({
            id: null,
            payload: {
              name: "Nightly backup",
              description: null,
              tags: ["db", "prod"],
              schedule: { scheduleType: "period", periodSeconds: 3600, graceSeconds: 600 },
              channelIds: [ops.id],
            },
          }),
        )
        .expect(HtmlLocator.role("button", { name: "Creating…" }))
        .toBeDisabled()
        .resolve(SaveCheck, CheckFormMessage.SucceededSaveCheck({ id }))
        .expectExact(AppNavigation.CheckDetail.push({ params: { id } }))
        .resolve(Router.Push, "navigated");
    }),
  );

  it.effect("shows why the server refused to save", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormNoDeps, {
        ...props,
        checkId: CheckId.make("chk_1"),
        initial: { ...initial, name: "Nightly backup" },
      });
      s.loaded("preview", preview)
        .click(HtmlLocator.role("button", { name: "Save changes" }))
        .expect(HtmlLocator.role("button", { name: "Saving…" }))
        .toBeDisabled()
        .resolve(SaveCheck, CheckFormMessage.FailedSaveCheck({ message: "Check not found" }))
        .expect(Locator.text("Check not found"))
        .toExist()
        .expect(HtmlLocator.role("button", { name: "Save changes" }))
        .toBeDisabled(false);
    }),
  );

  it.effect("previews a preset period's deadlines", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormNoDeps, props);
      s.loaded("preview", preview)
        .click(HtmlLocator.role("button", { name: "15m" }))
        .expect(HtmlLocator.label("Expected interval (period)", { exact: false }))
        .toHaveValue("15")
        // The previous schedule's deadlines stay up while the new ones load.
        .expect(Locator.tag("tbody"))
        .toExist();
      assert.deepStrictEqual(s.queryInfo.find((query) => query.name === "preview")?.args, {
        schedule: { scheduleType: "period", periodSeconds: 900, graceSeconds: 600 },
      });
      s.loaded("preview", { occurrences: [preview.occurrences[0]!] })
        .expect(Locator.tag("tr"))
        .toHaveCount(2);
    }),
  );

  it.effect("shows the server's verdict on a cron expression and won't save it", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormNoDeps, {
        ...props,
        initial: { ...initial, name: "Nightly backup" },
      });
      s.loaded("preview", preview)
        .click(HtmlLocator.role("button", { name: "Cron + Timezone" }))
        .loaded("preview", preview)
        .type(HtmlLocator.label("Cron expression (5 fields)", { exact: false }), "99 * * * *")
        .loadFailed(
          "preview",
          new ApiError({
            message: "Expected a value between 0 and 59",
            reason: "InvalidSchedule",
            field: "cronExpr",
            status: null,
          }),
        )
        .expect(Locator.text("Expected a value between 0 and 59"))
        .toExist()
        .click(create)
        .expectNone();
    }),
  );

  it.effect("creates a channel in a dialog and selects it", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CheckFormNoDeps, props);
      const pager = makeChannel({ id: "chn_2", name: "Pager" });
      s.loaded("preview", preview).click(HtmlLocator.role("button", { name: "+ New channel" }));
      assert.deepStrictEqual(childrenOf(s.root, ChannelEditor), [
        { key: "new-channel", props: { initial: makeEmptyForm(), presentation: "dialog" } },
      ]);
      s.childEmit(ChannelEditor, "new-channel", ChannelEditorEvents.Saved({ channel: pager }))
        .expect(HtmlLocator.role("checkbox", { name: /Pager/ }))
        .toBeChecked();
      assert.deepStrictEqual(childrenOf(s.root, ChannelEditor), []);
    }),
  );
});
