import { Channel, ChannelId, CheckId, CreateCheckPayload } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ChannelEditor } from "#components/channels/ChannelEditor.ts";
import { SkeletonBar } from "#components/Skeleton.ts";
import type { SegmentedOption } from "#components/ui.ts";
import {
  BoardPanel,
  Button,
  ButtonLink,
  ErrorBanner,
  FIELD_INPUT_CLASS,
  FIELD_SELECT_CLASS,
  FormField,
  SegmentedControl,
} from "#components/ui.ts";
import { PigeonApi } from "#lib/api.ts";
import { makeEmptyForm } from "#lib/channel-form.ts";
import { formatTimestamp, WEBHOOK_PRESET_LABELS } from "#lib/format.ts";
import { ChecksTag, PreviewSchedule, request } from "#lib/queries.ts";
import { errorOf } from "#lib/results.ts";
import {
  CheckFormValues,
  COMMON_TIMEZONES,
  DurationUnit,
  parseDurationUnit,
  ScheduleType,
  validateCheckForm,
} from "#lib/schedule.ts";

import { AppNavigation, AppRoute } from "../../routes.ts";

const SCHEDULE_TYPE_OPTIONS: ReadonlyArray<SegmentedOption<ScheduleType>> = [
  { value: "period", label: "Simple Period" },
  { value: "cron", label: "Cron + Timezone" },
];

const PERIOD_PRESETS: ReadonlyArray<{
  readonly label: string;
  readonly value: string;
  readonly unit: DurationUnit;
}> = [
  { label: "5m", value: "5", unit: "minutes" },
  { label: "15m", value: "15", unit: "minutes" },
  { label: "1h", value: "1", unit: "hours" },
  { label: "24h", value: "24", unit: "hours" },
  { label: "7d", value: "7", unit: "days" },
];

const CRON_PRESETS: ReadonlyArray<{ readonly label: string; readonly expr: string }> = [
  { label: "Every 5 min", expr: "*/5 * * * *" },
  { label: "Hourly", expr: "0 * * * *" },
  { label: "Daily 03:00", expr: "0 3 * * *" },
  { label: "Weekly Mon 00:00", expr: "0 0 * * 1" },
];

const NUMBER_INPUT_CLASS =
  "w-32 rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink outline-none focus:border-board-amber";

const SECTION_TITLE_CLASS = "text-sm font-bold text-board-amber uppercase";

export const CheckFormMessage = UiSchema.TaggedEnum({
  UpdatedName: { name: Schema.String },
  UpdatedDescription: { description: Schema.String },
  UpdatedTags: { tagsText: Schema.String },
  SelectedScheduleType: { scheduleType: ScheduleType },
  UpdatedPeriodValue: { periodValue: Schema.String },
  SelectedPeriodUnit: { periodUnit: DurationUnit },
  ClickedPeriodPreset: { periodValue: Schema.String, periodUnit: DurationUnit },
  UpdatedCronExpr: { cronExpr: Schema.String },
  UpdatedTimezone: { timezone: Schema.String },
  UpdatedGraceValue: { graceValue: Schema.String },
  SelectedGraceUnit: { graceUnit: DurationUnit },
  ToggledChannel: { id: ChannelId },
  ClickedNewChannel: {},
  CreatedChannel: { channel: Channel },
  ClosedNewChannel: {},
  SubmittedCheckForm: {},
  SucceededSaveCheck: { id: CheckId },
  FailedSaveCheck: { message: Schema.String },
});

/** Creates a check, or updates the one `id` names. */
export class SaveCheck extends Command.Service<SaveCheck>()("pigeon/SaveCheck", {
  args: { id: Schema.NullOr(CheckId), payload: CreateCheckPayload },
  success: CheckFormMessage,
  invalidates: () => [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id, payload }) =>
        request(
          id === null
            ? client.checks.create({ payload })
            : client.checks.update({ params: { id }, payload }),
        ).pipe(
          Effect.match({
            onSuccess: (check) => CheckFormMessage.SucceededSaveCheck({ id: check.id }),
            onFailure: ({ message }) => CheckFormMessage.FailedSaveCheck({ message }),
          }),
        );
    }),
  );
}

/** The schedule this form's values preview, or `undefined` while they don't make one. */
const previewArgs = (values: CheckFormValues) => {
  const { schedule } = validateCheckForm(values);
  return schedule === null ? undefined : { schedule };
};

/**
 * The check form: details, schedule with a live preview of upcoming deadlines, and alert
 * channels. It owns the draft, so a background refetch of the check never discards typing.
 */
export const CheckFormNoDeps = Html.component({
  name: "CheckForm",
  props: Schema.Struct({
    checkId: Schema.NullOr(CheckId),
    channels: Schema.Array(Channel),
    initial: CheckFormValues,
    /** Why the channels or the check failed to load, shown above the form. */
    loadError: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    values: CheckFormValues,
    /** The empty-name error only shows once the user has tried to submit. */
    submitAttempted: Schema.Boolean,
    submitError: Schema.NullOr(Schema.String),
    newChannelOpen: Schema.Boolean,
    /** Channels created from this form, shown before the channel list refetches. */
    createdChannels: Schema.Array(Channel),
  }),
  message: CheckFormMessage,
  queries: {
    // The API evaluates the schedule with the same code as the sweep, so the preview matches
    // when alerts would fire and reports cron or timezone values the browser cannot check.
    preview: {
      query: PreviewSchedule,
      debounce: "300 millis",
      args: ({ model }) => previewArgs(model.values),
    },
  },
}).make({
  init: ($) => ({
    values: $.props.initial,
    submitAttempted: false,
    submitError: null,
    newChannelOpen: false,
    createdChannels: [],
  }),
  update: ($, message) => {
    const set = (change: Partial<CheckFormValues>) =>
      $.evolve({ values: (values) => ({ ...values, ...change }) });
    return CheckFormMessage.match(message, {
      UpdatedName: ({ name }) => set({ name }),
      UpdatedDescription: ({ description }) => set({ description }),
      UpdatedTags: ({ tagsText }) => set({ tagsText }),
      SelectedScheduleType: ({ scheduleType }) => set({ scheduleType }),
      UpdatedPeriodValue: ({ periodValue }) => set({ periodValue }),
      SelectedPeriodUnit: ({ periodUnit }) => set({ periodUnit }),
      ClickedPeriodPreset: ({ periodValue, periodUnit }) => set({ periodValue, periodUnit }),
      UpdatedCronExpr: ({ cronExpr }) => set({ cronExpr }),
      UpdatedTimezone: ({ timezone }) => set({ timezone }),
      UpdatedGraceValue: ({ graceValue }) => set({ graceValue }),
      SelectedGraceUnit: ({ graceUnit }) => set({ graceUnit }),
      ToggledChannel: ({ id }) =>
        $.evolve({
          values: (values) => ({
            ...values,
            channelIds: values.channelIds.includes(id)
              ? values.channelIds.filter((channelId) => channelId !== id)
              : [...values.channelIds, id],
          }),
        }),
      ClickedNewChannel: () => $.evolve({ newChannelOpen: true }),
      CreatedChannel: ({ channel }) =>
        $.evolve({
          newChannelOpen: false,
          createdChannels: (created) => [...created, channel],
          values: (values) => ({ ...values, channelIds: [...values.channelIds, channel.id] }),
        }),
      ClosedNewChannel: () => $.evolve({ newChannelOpen: false }),
      SubmittedCheckForm: () => {
        const { payload } = validateCheckForm($.model.values);
        const attempted = $.evolve({ submitAttempted: true, submitError: () => null });
        return payload === null || invalidScheduleOf($.queries.preview) !== undefined
          ? attempted
          : attempted.run(SaveCheck.make({ id: $.props.checkId, payload }));
      },
      SucceededSaveCheck: ({ id }) =>
        $.run(AppNavigation.CheckDetail.push({ params: { id } }).pipe(Command.asNoop)),
      FailedSaveCheck: ({ message }) => $.evolve({ submitError: () => message }),
    });
  },
  view: (h, model) => {
    const { values } = model;
    const isEditing = h.props.checkId !== null;
    const validation = validateCheckForm(values);
    const preview = h.queries.preview;
    const scheduleError = invalidScheduleOf(preview);
    const cronExprError =
      validation.errors.cronExpr ??
      (scheduleError?.field === "cronExpr" ? scheduleError.message : undefined);
    const timezoneError =
      validation.errors.timezone ??
      (scheduleError?.field === "timezone" ? scheduleError.message : undefined);
    const previewTimezone =
      validation.schedule?.scheduleType === "cron" ? validation.schedule.timezone : undefined;
    const cancelHref =
      h.props.checkId === null
        ? AppRoute.Overview.href()
        : AppRoute.CheckDetail.href({ params: { id: h.props.checkId } });
    const channels = [
      ...h.props.channels,
      ...model.createdChannels.filter(
        (created) => !h.props.channels.some((channel) => channel.id === created.id),
      ),
    ];
    const saving = h.isRunning(SaveCheck);

    const durationSelect = (
      label: string,
      unit: DurationUnit,
      onSelect: (unit: DurationUnit) => typeof CheckFormMessage.Type,
    ) =>
      h.select
        .attr("aria-label", label)
        .value(unit)
        .class(FIELD_SELECT_CLASS)
        .on("change", ({ value }) => onSelect(parseDurationUnit(value)))
        .children(
          DurationUnit.literals.map((option) =>
            h.option.key(option).attr("value", option).children(option),
          ),
        );

    const presetButton = (label: string, message: typeof CheckFormMessage.Type) =>
      Button(h, { variant: "secondary", size: "sm", className: "px-3" })
        .key(label)
        .on("click", message)
        .children(label);

    const basics = BoardPanel(h, { className: "space-y-5" }).children(
      h.h2.class(SECTION_TITLE_CLASS).children("Details"),
      FormField(h, {
        label: "Name",
        htmlFor: "check-name",
        required: true,
        error: model.submitAttempted ? validation.errors.name : undefined,
        children: [
          h.input
            .attrs({ id: "check-name", type: "text", placeholder: "Nightly Postgres backup" })
            .value(values.name)
            .class(FIELD_INPUT_CLASS)
            .on("input", ({ value }) => CheckFormMessage.UpdatedName({ name: value })),
        ],
      }),
      FormField(h, {
        label: "Description",
        htmlFor: "check-description",
        hint: "optional",
        error: validation.errors.description,
        children: [
          h.textarea
            .attrs({
              id: "check-description",
              rows: "2",
              placeholder: "pg_dump to R2 bucket from prod-db-01",
            })
            .value(values.description)
            .class(FIELD_INPUT_CLASS)
            .on("input", ({ value }) =>
              CheckFormMessage.UpdatedDescription({ description: value }),
            ),
        ],
      }),
      FormField(h, {
        label: "Tags",
        htmlFor: "check-tags",
        hint: "comma-separated",
        error: validation.errors.tags,
        children: [
          h.input
            .attrs({ id: "check-tags", type: "text", placeholder: "backups, prod, database" })
            .value(values.tagsText)
            .class(FIELD_INPUT_CLASS)
            .on("input", ({ value }) => CheckFormMessage.UpdatedTags({ tagsText: value })),
        ],
      }),
    );

    const occurrences = AsyncResult.isSuccess(preview) ? preview.value.occurrences : null;
    const previewLoading =
      validation.schedule !== null && (AsyncResult.isInitial(preview) || preview.waiting);
    const timezoneSuffix = previewTimezone ? ` (${previewTimezone})` : "";

    const previewPanel = h.div.class("rounded-md border border-board-edge bg-board p-4").children(
      h.h3
        .class("text-xs font-bold text-board-amber uppercase")
        .children("Next-run & deadline preview"),
      validation.schedule !== null && (occurrences !== null || previewLoading)
        ? h.div.class("mt-3 overflow-x-auto").children(
            h.table.class("w-full text-left text-sm").children(
              h.thead(
                h.tr
                  .class("border-b border-board-edge text-xs font-medium text-board-dim uppercase")
                  .children(
                    h.th.class("pb-2 pr-4 font-normal").children("#"),
                    h.th.class("pb-2 pr-4 font-normal").children(`Expected ping${timezoneSuffix}`),
                    h.th.class("pb-2 font-normal").children(`Grace deadline${timezoneSuffix}`),
                  ),
              ),
              h.tbody
                .class("divide-y divide-board-row text-sm text-board-ink tabular-nums")
                .children(
                  occurrences !== null
                    ? occurrences.map((item, index) =>
                        h.tr
                          .key(item.expectedAt)
                          .children(
                            h.td.class("py-2 pr-4 text-board-faint").children(String(index + 1)),
                            h.td
                              .class("py-2 pr-4")
                              .attr("title", item.expectedAt)
                              .children(formatTimestamp(item.expectedAt, previewTimezone)),
                            h.td
                              .class("py-2 text-board-amber")
                              .attr("title", item.graceEndsAt)
                              .children(formatTimestamp(item.graceEndsAt, previewTimezone)),
                          ),
                      )
                    : [1, 2, 3].map((row) =>
                        h.tr
                          .key(String(row))
                          .attr("aria-hidden", "true")
                          .children(
                            h.td.class("py-2 pr-4 text-board-faint").children(String(row)),
                            h.td.class("py-2 pr-4").children(SkeletonBar(h, "h-5 w-40")),
                            h.td.class("py-2").children(SkeletonBar(h, "h-5 w-40")),
                          ),
                      ),
                ),
            ),
          )
        : h.p
            .class("mt-2.5 text-sm text-board-dim")
            .children(
              scheduleError !== undefined &&
                scheduleError.field !== "cronExpr" &&
                scheduleError.field !== "timezone"
                ? scheduleError.message
                : "Enter a valid schedule and positive grace duration to preview upcoming deadlines.",
            ),
    );

    const schedule = BoardPanel(h, { className: "space-y-5" }).children(
      h.div.class("flex flex-wrap items-center justify-between gap-3").children(
        h.h2.class(SECTION_TITLE_CLASS).children("Schedule"),
        SegmentedControl(h, {
          options: SCHEDULE_TYPE_OPTIONS,
          value: values.scheduleType,
          onSelect: (scheduleType) => CheckFormMessage.SelectedScheduleType({ scheduleType }),
        }),
      ),
      values.scheduleType === "period"
        ? FormField(h, {
            label: "Expected interval (period)",
            htmlFor: "check-period",
            error: validation.errors.period,
            children: [
              h.div.class("flex gap-2.5").children(
                h.input
                  .attrs({ id: "check-period", type: "number", min: "1", step: "1" })
                  .value(values.periodValue)
                  .class(NUMBER_INPUT_CLASS)
                  .on("input", ({ value }) =>
                    CheckFormMessage.UpdatedPeriodValue({ periodValue: value }),
                  ),
                durationSelect("Period unit", values.periodUnit, (periodUnit) =>
                  CheckFormMessage.SelectedPeriodUnit({ periodUnit }),
                ),
              ),
              h.div.class("mt-2.5 flex flex-wrap gap-2").children(
                PERIOD_PRESETS.map((preset) =>
                  presetButton(
                    preset.label,
                    CheckFormMessage.ClickedPeriodPreset({
                      periodValue: preset.value,
                      periodUnit: preset.unit,
                    }),
                  ),
                ),
              ),
            ],
          })
        : h.div.class("grid gap-5 sm:grid-cols-2").children(
            FormField(h, {
              label: "Cron expression (5 fields)",
              htmlFor: "check-cron",
              error: cronExprError,
              children: [
                h.input
                  .attrs({ id: "check-cron", type: "text", placeholder: "0 3 * * *" })
                  .value(values.cronExpr)
                  .class(FIELD_INPUT_CLASS, "font-mono")
                  .on("input", ({ value }) =>
                    CheckFormMessage.UpdatedCronExpr({ cronExpr: value }),
                  ),
                h.div
                  .class("mt-2.5 flex flex-wrap gap-2")
                  .children(
                    CRON_PRESETS.map((preset) =>
                      presetButton(
                        preset.label,
                        CheckFormMessage.UpdatedCronExpr({ cronExpr: preset.expr }),
                      ),
                    ),
                  ),
              ],
            }),
            FormField(h, {
              label: "IANA timezone",
              htmlFor: "check-timezone",
              helpText: [
                "Evaluated with DST awareness (e.g. UTC, Europe/London, America/New_York).",
              ],
              error: timezoneError,
              children: [
                h.input
                  .attrs({
                    id: "check-timezone",
                    type: "text",
                    list: "pigeon-timezones",
                    placeholder: "UTC",
                  })
                  .value(values.timezone)
                  .class(FIELD_INPUT_CLASS)
                  .on("input", ({ value }) =>
                    CheckFormMessage.UpdatedTimezone({ timezone: value }),
                  ),
                h.datalist
                  .attr("id", "pigeon-timezones")
                  .children(COMMON_TIMEZONES.map((tz) => h.option.key(tz).attr("value", tz))),
              ],
            }),
          ),
      FormField(h, {
        label: "Grace period",
        htmlFor: "check-grace",
        helpText: ["Extra leeway after the expected ping before alerting as down."],
        error: validation.errors.grace,
        children: [
          h.div.class("flex gap-2.5").children(
            h.input
              .attrs({ id: "check-grace", type: "number", min: "0", step: "1" })
              .value(values.graceValue)
              .class(NUMBER_INPUT_CLASS)
              .on("input", ({ value }) =>
                CheckFormMessage.UpdatedGraceValue({ graceValue: value }),
              ),
            durationSelect("Grace unit", values.graceUnit, (graceUnit) =>
              CheckFormMessage.SelectedGraceUnit({ graceUnit }),
            ),
          ),
        ],
      }),
      previewPanel,
    );

    const channelsSection = BoardPanel(h, { className: "space-y-4" }).children(
      h.div.class("flex flex-wrap items-center justify-between gap-3").children(
        h.div(
          h.h2.class(SECTION_TITLE_CLASS).children("Notification channels"),
          h.p
            .class("mt-1.5 text-sm text-board-dim")
            .children(
              "Choose which channels receive down, fail, and recovery alerts for this check.",
            ),
        ),
        h.div.class("flex items-center gap-4").children(
          // Opens in a new tab so following it never discards the check being edited.
          h.a
            .attrs({ href: AppRoute.Channels.href(), target: "_blank", rel: "noopener" })
            .class("text-xs text-board-amber uppercase transition hover:text-board-ink")
            .children("Manage channels ↗"),
          channels.length > 0 &&
            Button(h, { variant: "secondary", size: "sm" })
              .on("click", CheckFormMessage.ClickedNewChannel())
              .children("+ New channel"),
        ),
      ),
      channels.length === 0
        ? h.div
            .class(
              "rounded-md border border-dashed border-board-edge bg-board p-5 text-sm text-board-dim",
            )
            .children(
              h.p(
                "No notification channels yet. Add an email address or webhook to receive alerts.",
              ),
              Button(h, { variant: "primary", size: "sm", className: "mt-4" })
                .on("click", CheckFormMessage.ClickedNewChannel())
                .children("+ New channel"),
            )
        : h.div.class("grid gap-3 sm:grid-cols-2").children(
            channels.map((channel) => {
              const checked = values.channelIds.includes(channel.id);
              return h.label
                .key(channel.id)
                .class(
                  "flex cursor-pointer items-start gap-3.5 rounded-md border p-3.5 transition",
                  checked
                    ? "border-board-amber/50 bg-board-amber/5"
                    : "border-board-edge bg-board hover:border-board-faint",
                )
                .children(
                  h.input
                    .attr("type", "checkbox")
                    .checked(checked)
                    .class("mt-1 h-4 w-4 rounded border-board-faint bg-board accent-board-amber")
                    .on("change", CheckFormMessage.ToggledChannel({ id: channel.id })),
                  h.div
                    .class("min-w-0 flex-1")
                    .children(
                      h.div
                        .class("flex items-center gap-2")
                        .children(
                          h.span
                            .class("truncate text-sm font-semibold text-board-ink")
                            .children(channel.name),
                          !channel.enabled &&
                            h.span
                              .class(
                                "rounded border border-board-edge bg-board-selected px-2 py-0.5 text-xs text-board-dim uppercase",
                              )
                              .children("Disabled"),
                        ),
                      h.div
                        .class("mt-1 truncate text-xs text-board-dim")
                        .children(
                          channel.config.type === "email"
                            ? `Email · ${channel.config.address}`
                            : `${WEBHOOK_PRESET_LABELS[channel.config.preset]} · ${channel.config.url}`,
                        ),
                    ),
                );
            }),
          ),
    );

    return h.div(
      h.div.class("mx-auto max-w-4xl space-y-6").children(
        h.div(
          h.a
            .attr("href", cancelHref)
            .class("inline-block text-xs text-board-dim transition hover:text-board-amber")
            .children(isEditing ? "← FLIGHT LOG" : "← ARRIVALS"),
          h.h1
            .class("mt-2.5 text-2xl font-bold text-board-amber uppercase sm:text-[28px]")
            .children(isEditing ? "Edit check" : "Create check"),
          h.p
            .class("mt-1 text-xs text-board-dim uppercase")
            .children("Schedule, grace window and alert channels"),
        ),
        h.props.loadError !== null && ErrorBanner(h, { message: h.props.loadError }),
        model.submitError !== null && ErrorBanner(h, { message: model.submitError }),
        h.form
          .class("space-y-6")
          .attr("novalidate", "")
          .on("submit", CheckFormMessage.SubmittedCheckForm())
          .children(
            basics,
            schedule,
            channelsSection,
            h.div.class("flex items-center justify-end gap-3").children(
              ButtonLink(h, cancelHref, { variant: "secondary", size: "md" }).children("Cancel"),
              Button(h, { type: "submit", variant: "primary", size: "md", className: "px-5" })
                .disabled(saving)
                .children(
                  saving
                    ? isEditing
                      ? "Saving…"
                      : "Creating…"
                    : isEditing
                      ? "Save changes"
                      : "Create check",
                ),
            ),
          ),
      ),
      // Outside the `space-y` stack: the dialog sits in the top layer.
      model.newChannelOpen &&
        ChannelEditor(h, {
          key: "new-channel",
          props: { initial: makeEmptyForm(), presentation: "dialog" },
          onEmit: {
            Saved: ({ channel }) => CheckFormMessage.CreatedChannel({ channel }),
            Closed: () => CheckFormMessage.ClosedNewChannel(),
          },
        }),
    );
  },
});

/** The API's verdict on the previewed schedule, when it rejected it. */
const invalidScheduleOf = (
  preview: AsyncResult.AsyncResult<
    unknown,
    { readonly reason: string; readonly field: string | null; readonly message: string }
  >,
) => {
  const error = AsyncResult.isFailure(preview) ? errorOf(preview) : undefined;
  return error?.reason === "InvalidSchedule" ? error : undefined;
};

export const CheckForm = CheckFormNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(PreviewSchedule.layer, SaveCheck.layer).pipe(Layer.provide(PigeonApi.layer)),
  ),
);
