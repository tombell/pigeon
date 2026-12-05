import { Channel, ChannelId } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ChannelEditor } from "#components/channels/ChannelEditor.ts";
import { ConfirmDialog } from "#components/Modal.ts";
import { ChannelsViewSkeleton } from "#components/Skeleton.ts";
import { BoardPanel, Button, ErrorBanner } from "#components/ui.ts";
import { PigeonApi } from "#lib/api.ts";
import { buildDocumentTitle } from "#lib/board.ts";
import { ChannelFormState, formFromChannel, makeEmptyForm } from "#lib/channel-form.ts";
import { formatTimestamp, WEBHOOK_PRESET_LABELS } from "#lib/format.ts";
import { ChannelsTag, ChecksTag, ListChannels, request } from "#lib/queries.ts";
import { errorOf, isPending, valueOf } from "#lib/results.ts";

/** The last "Send test" of a channel. */
const TestOutcome = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("success"), message: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String }),
]);
type TestOutcome = typeof TestOutcome.Type;

export const ChannelsPageMessage = UiSchema.TaggedEnum({
  ClickedAddChannel: {},
  ClickedEditChannel: { channel: Channel },
  SavedChannel: {},
  ClosedEditor: {},
  ClickedToggleChannel: { channel: Channel },
  SucceededToggleChannel: {},
  FailedToggleChannel: { message: Schema.String },
  ClickedTestChannel: { channel: Channel },
  SucceededTestChannel: { id: ChannelId, deliveredAt: Schema.String },
  FailedTestChannel: { id: ChannelId, message: Schema.String },
  ClickedDeleteChannel: { channel: Channel },
  CancelledDelete: {},
  ConfirmedDelete: {},
  SucceededDeleteChannel: {},
  FailedDeleteChannel: { message: Schema.String },
  ClickedRefresh: {},
});

/** Enables or disables a channel. Toggles of different channels run side by side. */
export class ToggleChannel extends Command.Service<ToggleChannel>()("pigeon/ToggleChannel", {
  args: { id: ChannelId, enabled: Schema.Boolean },
  success: ChannelsPageMessage,
  group: ["id"],
  invalidates: () => [ChannelsTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id, enabled }) =>
        request(client.channels.update({ params: { id }, payload: { enabled } })).pipe(
          Effect.match({
            onSuccess: () => ChannelsPageMessage.SucceededToggleChannel(),
            onFailure: ({ message }) => ChannelsPageMessage.FailedToggleChannel({ message }),
          }),
        );
    }),
  );
}

/** Sends a test notification through a channel. */
export class TestChannel extends Command.Service<TestChannel>()("pigeon/TestChannel", {
  args: { id: ChannelId, name: Schema.String },
  success: ChannelsPageMessage,
  group: ["id"],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id, name }) =>
        request(
          client.channels.test({
            params: { id },
            payload: { message: `Test alert from Pigeon dashboard for "${name}".` },
          }),
        ).pipe(
          Effect.match({
            onSuccess: ({ notification }) =>
              ChannelsPageMessage.SucceededTestChannel({
                id,
                deliveredAt: notification.deliveredAt ?? notification.attemptedAt,
              }),
            onFailure: ({ message }) => ChannelsPageMessage.FailedTestChannel({ id, message }),
          }),
        );
    }),
  );
}

/** Deletes a channel, which also unsubscribes every check from it. */
export class DeleteChannel extends Command.Service<DeleteChannel>()("pigeon/DeleteChannel", {
  args: { id: ChannelId },
  success: ChannelsPageMessage,
  invalidates: () => [ChannelsTag, ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id }) =>
        request(client.channels.delete({ params: { id } })).pipe(
          Effect.match({
            onSuccess: () => ChannelsPageMessage.SucceededDeleteChannel(),
            onFailure: ({ message }) => ChannelsPageMessage.FailedDeleteChannel({ message }),
          }),
        );
    }),
  );
}

export class RefreshChannels extends Command.Service<RefreshChannels>()("pigeon/RefreshChannels", {
  invalidates: () => [ChannelsTag],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export const ChannelsPageNoDeps = Html.component({
  name: "ChannelsPage",
  model: Schema.Struct({
    /** The open editor, if any. Each open gets a new key, so it starts from `initial`. */
    editor: Schema.NullOr(Schema.Struct({ key: Schema.Number, initial: ChannelFormState })),
    editorOpens: Schema.Number,
    deleteTarget: Schema.NullOr(Channel),
    tests: Schema.Record(Schema.String, TestOutcome),
    actionError: Schema.NullOr(Schema.String),
  }),
  message: ChannelsPageMessage,
  queries: { channels: { query: ListChannels, args: () => ({}) } },
}).make({
  init: () => ({
    editor: null,
    editorOpens: 0,
    deleteTarget: null,
    tests: {},
    actionError: null,
  }),
  update: ($, message) => {
    const openEditor = (initial: ChannelFormState) =>
      $.evolve({
        editor: () => ({ key: $.model.editorOpens + 1, initial }),
        editorOpens: (opens) => opens + 1,
      });
    const setTest = (id: ChannelId, outcome: TestOutcome) =>
      $.evolve({ tests: (tests) => ({ ...tests, [id]: outcome }) });

    return ChannelsPageMessage.match(message, {
      ClickedAddChannel: () => openEditor(makeEmptyForm()),
      ClickedEditChannel: ({ channel }) => openEditor(formFromChannel(channel)),
      SavedChannel: () => $.evolve({ editor: () => null }),
      ClosedEditor: () => $.evolve({ editor: () => null }),
      ClickedToggleChannel: ({ channel }) =>
        $.evolve({ actionError: () => null }).run(
          ToggleChannel.make({ id: channel.id, enabled: !channel.enabled }),
        ),
      SucceededToggleChannel: () => $.model,
      FailedToggleChannel: ({ message }) => $.evolve({ actionError: () => message }),
      ClickedTestChannel: ({ channel }) =>
        $.run(TestChannel.make({ id: channel.id, name: channel.name })),
      SucceededTestChannel: ({ id, deliveredAt }) =>
        setTest(id, {
          kind: "success",
          message: `Test notification sent (${formatTimestamp(deliveredAt)}).`,
        }),
      FailedTestChannel: ({ id, message }) => setTest(id, { kind: "error", message }),
      ClickedDeleteChannel: ({ channel }) => $.evolve({ deleteTarget: () => channel }),
      CancelledDelete: () => $.evolve({ deleteTarget: () => null }),
      ConfirmedDelete: () =>
        $.model.deleteTarget === null
          ? $.model
          : $.run(DeleteChannel.make({ id: $.model.deleteTarget.id })),
      SucceededDeleteChannel: () => $.evolve({ deleteTarget: () => null }),
      FailedDeleteChannel: ({ message }) =>
        $.evolve({ deleteTarget: () => null, actionError: () => message }),
      ClickedRefresh: () => $.evolve({ actionError: () => null }).run(RefreshChannels.make()),
    });
  },
  head: () => [Head.title(buildDocumentTitle("Channels"))],
  view: (h, model) => {
    const result = h.queries.channels;
    if (isPending(result)) {
      return ChannelsViewSkeleton(h);
    }
    const channels = valueOf(result)?.channels ?? [];
    const error = model.actionError ?? errorOf(result)?.message ?? null;

    const card = (channel: Channel) => {
      const sending = h.isRunning(TestChannel, { id: channel.id });
      const test = sending ? undefined : model.tests[channel.id];
      const toggling = h.isRunning(ToggleChannel, { id: channel.id });
      return h.article
        .key(channel.id)
        .class("rounded px-2 py-4 transition hover:bg-board-hover")
        .children(
          h.div.class("flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between").children(
            h.div
              .class("min-w-0 flex-1")
              .children(
                h.div
                  .class("flex flex-wrap items-center gap-2.5")
                  .children(
                    h.h3.class("text-base font-bold text-board-ink").children(channel.name),
                    h.span
                      .class(
                        "rounded border border-board-edge bg-board-selected px-2.5 py-0.5 text-xs text-board-ink uppercase",
                      )
                      .children(
                        channel.config.type === "email"
                          ? "Email"
                          : WEBHOOK_PRESET_LABELS[channel.config.preset],
                      ),
                    h.span
                      .class(
                        "rounded border px-2.5 py-0.5 text-xs uppercase",
                        channel.enabled
                          ? "border-board-green/30 bg-board-green/10 text-board-green"
                          : "border-board-edge bg-board text-board-dim",
                      )
                      .children(channel.enabled ? "Enabled" : "Disabled"),
                  ),
                h.p
                  .class("mt-2 truncate text-sm text-board-dim")
                  .children(
                    channel.config.type === "email" ? channel.config.address : channel.config.url,
                  ),
                test?.kind === "success" &&
                  h.p
                    .attr("role", "status")
                    .class(
                      "mt-3 rounded-md border border-board-green/30 bg-board-green/10 px-3.5 py-2 text-sm text-board-green",
                    )
                    .children(test.message),
                test?.kind === "error" &&
                  h.p
                    .attr("role", "alert")
                    .class(
                      "mt-3 rounded-md border border-board-red/30 bg-board-red/10 px-3.5 py-2 text-sm text-board-red",
                    )
                    .children(`Test failed: ${test.message}`),
              ),
            h.div.class("flex flex-wrap items-center gap-2.5 sm:shrink-0").children(
              Button(h, { variant: "secondary" })
                .disabled(toggling)
                .on("click", ChannelsPageMessage.ClickedToggleChannel({ channel }))
                .children(
                  toggling
                    ? channel.enabled
                      ? "Disabling…"
                      : "Enabling…"
                    : channel.enabled
                      ? "Disable"
                      : "Enable",
                ),
              Button(h, { variant: "accent" })
                .disabled(sending)
                .on("click", ChannelsPageMessage.ClickedTestChannel({ channel }))
                .children(sending ? "Sending…" : "Send test"),
              Button(h, { variant: "secondary" })
                .on("click", ChannelsPageMessage.ClickedEditChannel({ channel }))
                .children("Edit"),
              Button(h, { variant: "danger" })
                .on("click", ChannelsPageMessage.ClickedDeleteChannel({ channel }))
                .children("Delete"),
            ),
          ),
        );
    };

    return BoardPanel(h, { padding: "board", className: "font-board text-board-ink" })
      .attr("aria-label", "Notification channels")
      .children(
        h.div
          .class("flex flex-wrap items-center justify-between gap-4 sm:min-h-13")
          .children(
            h.h1
              .class("text-2xl leading-tight font-bold text-board-amber uppercase sm:text-[28px]")
              .children("Notification channels"),
            Button(h, { variant: "primary", size: "md" })
              .on("click", ChannelsPageMessage.ClickedAddChannel())
              .children("+ Add channel"),
          ),
        error !== null &&
          h.div
            .class("mt-5")
            .children(
              ErrorBanner(h, { message: error, onRetry: ChannelsPageMessage.ClickedRefresh() }),
            ),
        model.editor !== null &&
          h.div.class("mt-5").children(
            ChannelEditor(h, {
              key: `editor-${model.editor.key}`,
              props: { initial: model.editor.initial, presentation: "inline" },
              onEmit: {
                Saved: () => ChannelsPageMessage.SavedChannel(),
                Closed: () => ChannelsPageMessage.ClosedEditor(),
              },
            }),
          ),
        channels.length === 0
          ? h.div
              .class("mt-5 border-t border-board-edge py-12 text-center")
              .children(
                h.h2
                  .class("text-base font-bold text-board-ink uppercase")
                  .children("No notification channels yet"),
                h.p
                  .class("mx-auto mt-2.5 max-w-lg text-sm leading-6 text-board-dim")
                  .children(
                    "Add an email address or a Discord, Slack, ntfy, or custom JSON webhook to receive alerts when checks go down or recover.",
                  ),
                Button(h, { variant: "primary", size: "md", className: "mt-6" })
                  .on("click", ChannelsPageMessage.ClickedAddChannel())
                  .children("Add your first channel"),
              )
          : h.div
              .class("mt-5 divide-y divide-board-row border-t border-board-edge")
              .children(channels.map(card)),
        ConfirmDialog(h, {
          key: "confirm-delete",
          open: model.deleteTarget !== null,
          title: "Delete notification channel?",
          description:
            model.deleteTarget === null
              ? ""
              : `Delete "${model.deleteTarget.name}"? Checks using this channel will no longer receive alerts through it.`,
          confirmLabel: "Delete channel",
          busy: h.isRunning(DeleteChannel),
          onCancel: ChannelsPageMessage.CancelledDelete(),
          onConfirm: ChannelsPageMessage.ConfirmedDelete(),
        }),
      );
  },
});

export const ChannelsPage = ChannelsPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ListChannels.layer,
      ToggleChannel.layer,
      TestChannel.layer,
      DeleteChannel.layer,
      RefreshChannels.layer,
    ).pipe(Layer.provide(PigeonApi.layer)),
  ),
);
