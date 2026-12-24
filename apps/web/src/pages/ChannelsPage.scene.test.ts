import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { ChannelEditor, ChannelEditorEvents } from "#components/channels/ChannelEditor.ts";
import { formFromChannel, makeEmptyForm } from "#lib/channel-form.ts";
import { formatTimestamp } from "#lib/format.ts";

import { childrenOf, makeChannel } from "../testing/fixtures.ts";
import {
  ChannelsPageMessage,
  ChannelsPageNoDeps,
  DeleteChannel,
  RefreshChannels,
  TestChannel,
  ToggleChannel,
} from "./ChannelsPage.ts";

const webhook = makeChannel({ id: "chn_1", name: "Ops webhook" });
const email = makeChannel({
  id: "chn_2",
  name: "On-call email",
  config: { type: "email", address: "oncall@example.com" },
  enabled: false,
});

const button = (name: string) => HtmlLocator.role("button", { name });

describe("ChannelsPage", () => {
  it.effect("lists channels with their type, target and state", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      s.keepPending("channels")
        .expect(HtmlLocator.role("status", { name: "Loading channels" }))
        .toExist()
        .loaded("channels", { channels: [webhook, email] })
        .expect(HtmlLocator.role("heading", { level: 3 }))
        .toHaveCount(2)
        .expect(Locator.text("https://hooks.example.com/pigeon"))
        .toExist()
        .expect(Locator.text("oncall@example.com"))
        .toExist()
        .expect(button("Disable"))
        .toExist()
        .expect(button("Enable"))
        .toExist();
    }),
  );

  it.effect("invites the first channel when there are none", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      s.loaded("channels", { channels: [] })
        .expect(HtmlLocator.role("heading", { name: "No notification channels yet" }))
        .toExist()
        .click(button("Add your first channel"));
      assert.deepStrictEqual(childrenOf(s.root, ChannelEditor), [
        { key: "editor-1", props: { initial: makeEmptyForm(), presentation: "inline" } },
      ]);
    }),
  );

  it.effect("toggles channels independently", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      s.loaded("channels", { channels: [webhook, email] })
        .click(button("Disable"))
        // A second toggle may start while the first is in flight.
        .keepPending(ToggleChannel)
        .click(button("Enable"))
        .expectExact(
          ToggleChannel.make({ id: webhook.id, enabled: false }),
          ToggleChannel.make({ id: email.id, enabled: true }),
        )
        .expect(button("Disabling…"))
        .toBeDisabled()
        .expect(button("Enabling…"))
        .toBeDisabled()
        .resolve(ToggleChannel, ChannelsPageMessage.SucceededToggleChannel())
        .expect(button("Disable"))
        .toBeDisabled(false)
        .resolve(
          ToggleChannel,
          ChannelsPageMessage.FailedToggleChannel({ message: "Channel is gone." }),
        )
        .expect(Locator.text("Channel is gone."))
        .toExist()
        .click(button("Retry"))
        .expect(Locator.text("Channel is gone."))
        .toBeAbsent()
        .resolve(RefreshChannels, Component.noop);
    }),
  );

  it.effect("enables channel actions when returning after their commands were interrupted", () =>
    Effect.gen(function* () {
      const channels = { channels: [webhook] };
      const before = Story.start(ChannelsPageNoDeps, {});
      before
        .loaded("channels", channels)
        .send(ChannelsPageMessage.ClickedToggleChannel({ channel: webhook }))
        .keepPending(ToggleChannel)
        .send(ChannelsPageMessage.ClickedTestChannel({ channel: webhook }))
        .expectExact(ToggleChannel, TestChannel);
      const after = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      after
        .given(before.model, { channels })
        .expect(button("Disable"))
        .toBeDisabled(false)
        .expect(button("Send test"))
        .toBeDisabled(false);
    }),
  );

  it.effect("sends a test notification and reports how it went", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      const deliveredAt = "2026-11-27T12:00:00.000Z";
      s.loaded("channels", { channels: [webhook] })
        .click(button("Send test"))
        .expectExact(TestChannel.make({ id: webhook.id, name: webhook.name }))
        .expect(button("Sending…"))
        .toBeDisabled()
        .resolve(
          TestChannel,
          ChannelsPageMessage.SucceededTestChannel({ id: webhook.id, deliveredAt }),
        )
        .expect(HtmlLocator.role("status"))
        .toHaveText(`Test notification sent (${formatTimestamp(deliveredAt)}).`)
        .click(button("Send test"))
        .resolve(
          TestChannel,
          ChannelsPageMessage.FailedTestChannel({ id: webhook.id, message: "HTTP 500" }),
        )
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Test failed: HTTP 500")
        .expect(HtmlLocator.role("status"))
        .toBeAbsent();
    }),
  );

  it.effect("edits a channel inline and closes the editor once it saves", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      s.loaded("channels", { channels: [webhook] }).click(button("Edit"));
      assert.deepStrictEqual(childrenOf(s.root, ChannelEditor), [
        { key: "editor-1", props: { initial: formFromChannel(webhook), presentation: "inline" } },
      ]);
      s.childEmit(ChannelEditor, "editor-1", ChannelEditorEvents.Saved({ channel: webhook }));
      assert.deepStrictEqual(childrenOf(s.root, ChannelEditor), []);
      // Reopening starts a fresh editor rather than the closed one's draft.
      s.click(button("+ Add channel"));
      assert.deepStrictEqual(
        childrenOf(s.root, ChannelEditor).map((editor) => editor.key),
        ["editor-2"],
      );
      s.childEmit(ChannelEditor, "editor-2", ChannelEditorEvents.Closed());
      assert.deepStrictEqual(childrenOf(s.root, ChannelEditor), []);
    }),
  );

  it.effect("asks before deleting a channel", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ChannelsPageNoDeps, {});
      s.loaded("channels", { channels: [webhook] })
        .click(button("Delete"))
        .expect(Locator.text('Delete "Ops webhook"?', { exact: false }))
        .toExist()
        .click(button("Delete channel"))
        .expectExact(DeleteChannel.make({ id: webhook.id }))
        .expect(button("Deleting…"))
        .toBeDisabled()
        .resolve(DeleteChannel, ChannelsPageMessage.SucceededDeleteChannel())
        .expect(HtmlLocator.role("heading", { name: "Delete notification channel?" }))
        .toBeAbsent();
    }),
  );
});
