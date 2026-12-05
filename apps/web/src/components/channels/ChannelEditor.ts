import {
  Channel,
  ChannelId,
  ChannelType,
  CreateChannelPayload,
  WebhookPreset,
} from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { PigeonApi } from "#lib/api.ts";
import type { HeaderRow } from "#lib/channel-form.ts";
import { ChannelFormState, validateChannelForm } from "#lib/channel-form.ts";
import { WEBHOOK_PRESET_LABELS } from "#lib/format.ts";
import { ChannelsTag, request } from "#lib/queries.ts";

import { Modal } from "../Modal.ts";
import { Button, ErrorBanner, FIELD_INPUT_CLASS, FormField, SegmentedControl } from "../ui.ts";

const WEBHOOK_PRESETS: ReadonlyArray<WebhookPreset> = ["discord", "slack", "ntfy", "generic"];

const GENERIC_WEBHOOK_EXAMPLE = JSON.stringify(
  {
    service: "pigeon",
    event: "down",
    occurredAt: "2026-12-01T03:15:00.000Z",
    message: 'Check "Nightly Postgres backup" missed its expected deadline and is now DOWN.',
    check: {
      id: "chk_01j9...",
      name: "Nightly Postgres backup",
      status: "down",
      lastPingAt: "2026-11-30T03:00:12.000Z",
      nextDeadlineAt: "2026-12-01T03:15:00.000Z",
      url: "https://pigeon.example.com/checks/chk_01j9...",
    },
    incidentId: "inc_01j9...",
    exitCode: null,
    pingSnippet: null,
  },
  null,
  2,
);

const WEBHOOK_PLACEHOLDERS: Record<WebhookPreset, string> = {
  discord: "https://discord.com/api/webhooks/...",
  slack: "https://hooks.slack.com/services/...",
  ntfy: "https://ntfy.sh/my-pigeon-alerts",
  generic: "https://example.com/webhooks/pigeon",
};

const HEADER_INPUT_CLASS =
  "rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber";

export const ChannelEditorMessage = UiSchema.TaggedEnum({
  UpdatedChannelName: { name: Schema.String },
  SelectedChannelType: { type: ChannelType },
  UpdatedEmailAddress: { address: Schema.String },
  SelectedWebhookPreset: { preset: WebhookPreset },
  UpdatedWebhookUrl: { url: Schema.String },
  ClickedAddHeader: {},
  UpdatedHeaderName: { index: Schema.Number, key: Schema.String },
  UpdatedHeaderValue: { index: Schema.Number, value: Schema.String },
  ClickedRemoveHeader: { index: Schema.Number },
  ToggledChannelEnabled: { enabled: Schema.Boolean },
  SubmittedChannelForm: {},
  ClickedClose: {},
  SucceededSaveChannel: { channel: Channel },
  FailedSaveChannel: { message: Schema.String },
});

export const ChannelEditorEvents = UiSchema.TaggedEnum({
  Saved: { channel: Channel },
  Closed: {},
});

/** Creates a channel, or updates the one `id` names. */
export class SaveChannel extends Command.Service<SaveChannel>()("pigeon/SaveChannel", {
  args: { id: Schema.NullOr(ChannelId), payload: CreateChannelPayload },
  success: ChannelEditorMessage,
  invalidates: () => [ChannelsTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id, payload }) =>
        request(
          id === null
            ? client.channels.create({ payload })
            : client.channels.update({ params: { id }, payload }),
        ).pipe(
          Effect.match({
            onSuccess: (channel) => ChannelEditorMessage.SucceededSaveChannel({ channel }),
            onFailure: ({ message }) => ChannelEditorMessage.FailedSaveChannel({ message }),
          }),
        );
    }),
  );
}

const evolveHeaders = (
  headers: ReadonlyArray<HeaderRow>,
  index: number,
  change: Partial<HeaderRow>,
): ReadonlyArray<HeaderRow> => headers.map((row, i) => (i === index ? { ...row, ...change } : row));

/**
 * Create or edit a notification channel (email, or a webhook with optional headers). The editor
 * owns its draft and saves it; the parent hears `Saved` and `Closed`. As a `dialog` it draws
 * itself in a modal, as the check form's "New channel" does.
 */
export const ChannelEditorNoDeps = Html.component({
  name: "ChannelEditor",
  props: Schema.Struct({
    initial: ChannelFormState,
    presentation: Schema.Literals(["inline", "dialog"]),
  }),
  model: Schema.Struct({ form: ChannelFormState, error: Schema.NullOr(Schema.String) }),
  message: ChannelEditorMessage,
  events: ChannelEditorEvents,
}).make({
  init: ($) => ({ form: $.props.initial, error: null }),
  update: {
    UpdatedChannelName: ($, { name }) => $.evolve({ form: (form) => ({ ...form, name }) }),
    SelectedChannelType: ($, { type }) => $.evolve({ form: (form) => ({ ...form, type }) }),
    UpdatedEmailAddress: ($, { address }) =>
      $.evolve({ form: (form) => ({ ...form, emailAddress: address }) }),
    SelectedWebhookPreset: ($, { preset }) => $.evolve({ form: (form) => ({ ...form, preset }) }),
    UpdatedWebhookUrl: ($, { url }) => $.evolve({ form: (form) => ({ ...form, webhookUrl: url }) }),
    ClickedAddHeader: ($) =>
      $.evolve({
        form: (form) => ({ ...form, headers: [...form.headers, { key: "", value: "" }] }),
      }),
    UpdatedHeaderName: ($, { index, key }) =>
      $.evolve({
        form: (form) => ({ ...form, headers: evolveHeaders(form.headers, index, { key }) }),
      }),
    UpdatedHeaderValue: ($, { index, value }) =>
      $.evolve({
        form: (form) => ({ ...form, headers: evolveHeaders(form.headers, index, { value }) }),
      }),
    ClickedRemoveHeader: ($, { index }) =>
      $.evolve({
        form: (form) => ({ ...form, headers: form.headers.filter((_, i) => i !== index) }),
      }),
    ToggledChannelEnabled: ($, { enabled }) => $.evolve({ form: (form) => ({ ...form, enabled }) }),
    SubmittedChannelForm: ($) => {
      const { payload, error } = validateChannelForm($.model.form);
      return payload === null
        ? $.evolve({ error: () => error ?? "Invalid channel settings." })
        : $.evolve({ error: () => null }).run(
            SaveChannel.make({ id: $.model.form.editingId, payload }),
          );
    },
    ClickedClose: ($) => $.emit(ChannelEditorEvents.Closed()),
    SucceededSaveChannel: ($, { channel }) => $.emit(ChannelEditorEvents.Saved({ channel })),
    FailedSaveChannel: ($, { message }) => $.evolve({ error: () => message }),
  },
  view: (h, { form, error }) => {
    const saving = h.isRunning(SaveChannel);
    const inDialog = h.props.presentation === "dialog";

    // The kit's dialog parts label the dialog and focus the name field; inline, a plain id does.
    const fields = (
      title: ReturnType<typeof h.h2.attr>,
      nameInput: ReturnType<typeof h.input.attr>,
    ) =>
      h.form
        .attr("novalidate", "")
        .attr("aria-labelledby", inDialog ? undefined : "channel-form-title")
        .class(
          "space-y-5",
          inDialog ? "p-6" : "rounded-md border border-board-edge bg-board-deep/40 p-5",
        )
        .on("submit", ChannelEditorMessage.SubmittedChannelForm())
        .children(
          h.div
            .class("flex items-center justify-between gap-3")
            .children(
              title
                .class("text-sm font-bold text-board-amber uppercase")
                .children(form.editingId !== null ? "Edit channel" : "New notification channel"),
              h.button
                .attr("type", "button")
                .class("text-xs text-board-dim uppercase transition hover:text-board-ink")
                .disabled(saving)
                .on("click", ChannelEditorMessage.ClickedClose())
                .children("Close"),
            ),
          error !== null && ErrorBanner(h, { message: error }),
          h.div.class("grid gap-5 sm:grid-cols-2").children(
            FormField(h, {
              label: "Channel name",
              htmlFor: "channel-name",
              required: true,
              children: [
                nameInput
                  .attrs({
                    id: "channel-name",
                    type: "text",
                    placeholder: form.type === "email" ? "Ops email" : "Ops Discord #alerts",
                  })
                  .value(form.name)
                  .class(FIELD_INPUT_CLASS)
                  .on("input", ({ value }) =>
                    ChannelEditorMessage.UpdatedChannelName({ name: value }),
                  ),
              ],
            }),
            FormField(h, {
              label: "Channel type",
              children: [
                SegmentedControl(h, {
                  options: [
                    { value: "email", label: "Email" },
                    { value: "webhook", label: "Webhook" },
                  ],
                  value: form.type,
                  onSelect: (type) => ChannelEditorMessage.SelectedChannelType({ type }),
                }),
              ],
            }),
          ),
          form.type === "email"
            ? FormField(h, {
                label: "Destination email address",
                htmlFor: "channel-email",
                required: true,
                helpText: [
                  "Must be a verified destination address in ",
                  h.a
                    .attrs({
                      href: "https://developers.cloudflare.com/email-service/get-started/route-emails/",
                      target: "_blank",
                      rel: "noopener noreferrer",
                    })
                    .class(
                      "text-board-dim underline decoration-board-edge underline-offset-2 transition hover:text-board-amber hover:decoration-board-amber",
                    )
                    .children("Cloudflare Email Routing"),
                  ".",
                ],
                children: [
                  h.input
                    .attrs({ id: "channel-email", type: "email", placeholder: "ops@example.com" })
                    .value(form.emailAddress)
                    .class(FIELD_INPUT_CLASS)
                    .on("input", ({ value }) =>
                      ChannelEditorMessage.UpdatedEmailAddress({ address: value }),
                    ),
                ],
              })
            : h.div.class("space-y-5").children(
                FormField(h, {
                  label: "Webhook preset",
                  children: [
                    h.div.class("grid grid-cols-2 gap-2.5 sm:grid-cols-4").children(
                      WEBHOOK_PRESETS.map((preset) =>
                        h.button
                          .key(preset)
                          .attr("type", "button")
                          .class(
                            "rounded-md border px-3.5 py-2 text-xs uppercase transition",
                            form.preset === preset
                              ? "border-board-amber/50 bg-board-amber/10 text-board-amber"
                              : "border-board-edge bg-board text-board-ink hover:border-board-faint",
                          )
                          .on("click", ChannelEditorMessage.SelectedWebhookPreset({ preset }))
                          .children(WEBHOOK_PRESET_LABELS[preset]),
                      ),
                    ),
                  ],
                }),
                FormField(h, {
                  label: "Webhook URL",
                  htmlFor: "channel-url",
                  required: true,
                  children: [
                    h.input
                      .attrs({
                        id: "channel-url",
                        type: "url",
                        placeholder: WEBHOOK_PLACEHOLDERS[form.preset],
                      })
                      .value(form.webhookUrl)
                      .class(FIELD_INPUT_CLASS)
                      .on("input", ({ value }) =>
                        ChannelEditorMessage.UpdatedWebhookUrl({ url: value }),
                      ),
                  ],
                }),
                form.preset === "generic" &&
                  h.div
                    .class("rounded-md border border-board-edge bg-board p-4")
                    .children(
                      h.div
                        .class("flex flex-wrap items-baseline justify-between gap-2")
                        .children(
                          h.span
                            .class("text-xs font-bold text-board-amber uppercase")
                            .children("Example JSON payload"),
                          h.span
                            .class("text-xs text-board-dim")
                            .children(
                              "POST · application/json · event: down | fail | recovery | test",
                            ),
                        ),
                      h.pre
                        .class(
                          "mt-2.5 overflow-x-auto rounded border border-board-edge bg-board-deep/60 p-3 font-mono text-xs leading-6 text-board-ink",
                        )
                        .children(GENERIC_WEBHOOK_EXAMPLE),
                    ),
                h.div.class("space-y-2.5").children(
                  h.div
                    .class("flex items-center justify-between")
                    .children(
                      h.span
                        .class("text-xs font-medium text-board-dim uppercase")
                        .children("Custom headers (optional)"),
                      h.button
                        .attr("type", "button")
                        .class("text-xs text-board-amber uppercase transition hover:text-board-ink")
                        .on("click", ChannelEditorMessage.ClickedAddHeader())
                        .children("+ Add header"),
                    ),
                  form.headers.map((row, index) =>
                    h.div
                      .key(String(index))
                      .class("flex gap-2.5")
                      .children(
                        h.input
                          .attrs({
                            type: "text",
                            placeholder: "Authorization",
                            "aria-label": "Header name",
                          })
                          .value(row.key)
                          .class("w-1/3", HEADER_INPUT_CLASS)
                          .on("input", ({ value }) =>
                            ChannelEditorMessage.UpdatedHeaderName({ index, key: value }),
                          ),
                        h.input
                          .attrs({
                            type: "text",
                            placeholder: "Bearer ...",
                            "aria-label": "Header value",
                          })
                          .value(row.value)
                          .class("flex-1", HEADER_INPUT_CLASS)
                          .on("input", ({ value }) =>
                            ChannelEditorMessage.UpdatedHeaderValue({ index, value }),
                          ),
                        Button(h, { variant: "danger", size: "sm", className: "px-3" })
                          .on("click", ChannelEditorMessage.ClickedRemoveHeader({ index }))
                          .children("Remove"),
                      ),
                  ),
                ),
              ),
          h.div.class("flex flex-wrap items-center justify-between gap-3 pt-2").children(
            h.label
              .class("inline-flex cursor-pointer items-center gap-2.5 text-sm text-board-ink")
              .children(
                h.input
                  .attr("type", "checkbox")
                  .checked(form.enabled)
                  .class("h-4 w-4 rounded border-board-faint bg-board accent-board-amber")
                  .on("change", ({ checked }) =>
                    ChannelEditorMessage.ToggledChannelEnabled({ enabled: checked }),
                  ),
                "Channel enabled",
              ),
            h.div.class("flex items-center gap-3").children(
              Button(h, { variant: "secondary", size: "md" })
                .disabled(saving)
                .on("click", ChannelEditorMessage.ClickedClose())
                .children("Cancel"),
              Button(h, { type: "submit", variant: "primary", size: "md" })
                .disabled(saving)
                .children(
                  saving ? "Saving…" : form.editingId !== null ? "Save changes" : "Create channel",
                ),
            ),
          ),
        );

    return inDialog
      ? Modal(h, {
          key: "dialog",
          open: true,
          busy: saving,
          className: "max-w-2xl",
          onClose: ChannelEditorMessage.ClickedClose(),
          content: (dialog) => [fields(dialog.title(h.h2), dialog.initialFocus(h.input))],
        })
      : fields(h.h2.attr("id", "channel-form-title"), h.input.attr("id", "channel-name"));
  },
});

/** The channel editor with its save wired to the API. Requires the platform `HttpClient`. */
export const ChannelEditor = ChannelEditorNoDeps.pipe(
  Component.provide(SaveChannel.layer.pipe(Layer.provide(PigeonApi.layer))),
);
