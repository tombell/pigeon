import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";

import { makeEmptyForm } from "#lib/channel-form.ts";

import { makeChannel } from "../../testing/fixtures.ts";
import {
  ChannelEditorEvents,
  ChannelEditorMessage,
  ChannelEditorNoDeps,
  SaveChannel,
} from "./ChannelEditor.ts";

const button = (name: string) => HtmlLocator.role("button", { name });

describe("ChannelEditor", () => {
  it.effect("keeps the dialog open until the new channel is saved", () =>
    Effect.gen(function* () {
      const channel = makeChannel({
        name: "Ops",
        config: { type: "email", address: "ops@example.com" },
      });
      const s = yield* HtmlScene.make(ChannelEditorNoDeps, {
        initial: { ...makeEmptyForm(), name: channel.name, emailAddress: "ops@example.com" },
        presentation: "dialog",
      });
      s.click(button("Create channel"))
        .expect(button("Close"))
        .toBeDisabled()
        .expect(button("Cancel"))
        .toBeDisabled()
        .resolve(SaveChannel, ChannelEditorMessage.SucceededSaveChannel({ channel }))
        .emitted(ChannelEditorEvents.Saved({ channel }));
    }),
  );
});
