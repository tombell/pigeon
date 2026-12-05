import { Check, CheckId, PingKind } from "@pigeon/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { clockTicks } from "#components/clock.ts";
import { CopyButton } from "#components/CopyButton.ts";
import { FlightLogRow } from "#components/flight-log/FlightLogRow.ts";
import { GateCell } from "#components/flight-log/GateCell.ts";
import { ConfirmDialog } from "#components/Modal.ts";
import {
  CheckDetailSkeleton,
  FlightLogHeader,
  FlightLogRowsSkeleton,
  SkeletonBar,
} from "#components/Skeleton.ts";
import { SplitFlap } from "#components/SplitFlap.ts";
import { BoardPanel, Button, ButtonLink, ErrorBanner } from "#components/ui.ts";
import { PigeonApi } from "#lib/api.ts";
import { BOARD_STATUS_FLAP, BOARD_STATUS_LABELS, buildDocumentTitle } from "#lib/board.ts";
import {
  formatRelativeTime,
  formatSeconds,
  formatTimestamp,
  WEBHOOK_PRESET_LABELS,
} from "#lib/format.ts";
import {
  GetCheck,
  ListChannels,
  loadedCheck,
  ListPings,
  ChecksTag,
  request,
} from "#lib/queries.ts";
import { errorOf, isPending, valueOf } from "#lib/results.ts";
import {
  buildCrontabSnippet,
  buildCurlWithLogsSnippet,
  buildPingUrls,
  buildSystemdSnippet,
} from "#lib/snippets.ts";

import { AppNavigation, AppRoute } from "../routes.ts";

const SnippetTab = Schema.Literals(["curl", "crontab", "systemd"]);
type SnippetTab = typeof SnippetTab.Type;

const PING_KIND_FILTERS: ReadonlyArray<readonly [PingKind | undefined, string]> = [
  [undefined, "ALL"],
  ["success", "ARRIVED"],
  ["start", "DEPARTED"],
  ["fail", "FAILED"],
  ["exit_code", "EXIT CODE"],
];

const NAME_TILES = 18;
const DEFAULT_EMAIL_CHANNEL_ID = "chn_default_email";

export const CheckDetailPageMessage = UiSchema.TaggedEnum({
  SelectedSnippetTab: { tab: SnippetTab },
  SelectedPingKind: { kind: Schema.optional(PingKind) },
  ClickedLoadOlderPings: {},
  ClickedRefresh: {},
  ClickedTogglePause: {},
  SucceededTogglePause: {},
  FailedTogglePause: { message: Schema.String },
  ClickedDelete: {},
  CancelledDelete: {},
  ConfirmedDelete: {},
  SucceededDeleteCheck: {},
  FailedDeleteCheck: { message: Schema.String },
  TickedClock: { now: Schema.Number },
  SettledFlightLogQuery: {},
});

/** Pauses an active check, or resumes a paused one. */
export class TogglePause extends Command.Service<TogglePause>()("pigeon/TogglePause", {
  args: { check: Check },
  success: CheckDetailPageMessage,
  invalidates: () => [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ check }) =>
        request(
          check.status === "paused"
            ? client.checks.resume({ params: { id: check.id } })
            : client.checks.pause({ params: { id: check.id } }),
        ).pipe(
          Effect.match({
            onSuccess: () => CheckDetailPageMessage.SucceededTogglePause(),
            onFailure: ({ message }) => CheckDetailPageMessage.FailedTogglePause({ message }),
          }),
        );
    }),
  );
}

/** Deletes a check and invalidates its detail, ping history and board entries. */
export class DeleteCheck extends Command.Service<DeleteCheck>()("pigeon/DeleteCheck", {
  args: { id: CheckId },
  success: CheckDetailPageMessage,
  invalidates: () => [ChecksTag],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { client } = yield* PigeonApi;
      return ({ id }) =>
        request(client.checks.delete({ params: { id } })).pipe(
          Effect.match({
            onSuccess: () => CheckDetailPageMessage.SucceededDeleteCheck(),
            onFailure: ({ message }) => CheckDetailPageMessage.FailedDeleteCheck({ message }),
          }),
        );
    }),
  );
}

/** Refetches the check and the channels; the page resets its ping history itself. */
export class RefreshCheck extends Command.Service<RefreshCheck>()("pigeon/RefreshCheck", {
  invalidates: () => [GetCheck, ListChannels],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const settledFlightLogQuery = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  isPending(result) ? undefined : CheckDetailPageMessage.SettledFlightLogQuery();

export const CheckDetailPageNoDeps = Html.component({
  name: "CheckDetailPage",
  props: Schema.Struct({ id: CheckId, publicBaseUrl: Schema.String }),
  model: Schema.Struct({
    snippetTab: SnippetTab,
    /** Ping kind shown in the history; every kind when absent. */
    kind: Schema.optional(PingKind),
    confirmDelete: Schema.Boolean,
    now: Schema.NullOr(Schema.Number),
    /** Why the last pause, resume or delete failed. */
    actionError: Schema.NullOr(Schema.String),
    /** Set once the whole page has loaded, so later filter changes skeleton only the pings. */
    loadedOnce: Schema.Boolean,
  }),
  message: CheckDetailPageMessage,
  queries: {
    check: {
      query: GetCheck,
      args: ({ props }) => ({ id: props.id }),
      onChange: settledFlightLogQuery,
    },
    pings: {
      query: ListPings,
      args: ({ props, model }) => ({ checkId: props.id, kind: model.kind }),
      // Another kind's pings would mislead: show the skeleton instead.
      dropPrevious: true,
      onChange: settledFlightLogQuery,
    },
    channels: { query: ListChannels, args: () => ({}), onChange: settledFlightLogQuery },
  },
}).make({
  init: () => ({
    snippetTab: "curl" as const,
    confirmDelete: false,
    now: null,
    actionError: null,
    loadedOnce: false,
  }),
  update: ($, message) =>
    CheckDetailPageMessage.match(message, {
      SelectedSnippetTab: ({ tab }) => $.evolve({ snippetTab: tab }),
      SelectedPingKind: ({ kind }) => $.set({ ...$.model, kind }),
      ClickedLoadOlderPings: () => $.loadMore("pings"),
      ClickedRefresh: () =>
        $.evolve({ actionError: () => null })
          .reset("pings")
          .run(RefreshCheck.make()),
      ClickedTogglePause: () => {
        const check = valueOf($.queries.check);
        return check === undefined
          ? $.model
          : $.evolve({ actionError: () => null }).run(TogglePause.make({ check }));
      },
      SucceededTogglePause: () => $.model,
      FailedTogglePause: ({ message }) => $.evolve({ actionError: () => message }),
      ClickedDelete: () => $.evolve({ confirmDelete: true }),
      CancelledDelete: () => $.evolve({ confirmDelete: false }),
      ConfirmedDelete: () => $.run(DeleteCheck.make({ id: $.props.id })),
      SucceededDeleteCheck: () =>
        $.evolve({ confirmDelete: false }).run(
          AppNavigation.Overview.replace().pipe(Command.asNoop),
        ),
      FailedDeleteCheck: ({ message }) =>
        $.evolve({ confirmDelete: false, actionError: () => message }),
      TickedClock: ({ now }) => $.evolve({ now: () => now }),
      SettledFlightLogQuery: () =>
        isPending($.queries.check) || isPending($.queries.pings) || isPending($.queries.channels)
          ? $.model
          : $.evolve({ loadedOnce: true }),
    }),
  subscriptions: () => [
    clockTicks("now", "30 seconds", (now) => CheckDetailPageMessage.TickedClock({ now })),
  ],
  head: ({ queries }) => [
    Head.title(buildDocumentTitle(loadedCheck(queries.check)?.name ?? "Flight Log")),
  ],
  view: (h, model) => {
    const checkResult = h.queries.check;
    const pingsResult = h.queries.pings;
    const channelsResult = h.queries.channels;
    const check = loadedCheck(checkResult);
    const pingData = valueOf(pingsResult);
    const more = pingData?.more;
    const error =
      errorOf(checkResult)?.message ??
      (more?._tag === "Failed" ? more.error.message : undefined) ??
      errorOf(pingsResult)?.message ??
      errorOf(channelsResult)?.message ??
      model.actionError ??
      undefined;

    if (
      isPending(checkResult) ||
      (!model.loadedOnce && (isPending(pingsResult) || isPending(channelsResult)))
    ) {
      return CheckDetailSkeleton(h);
    }

    if (check === undefined) {
      return h.div.class("space-y-4 font-board").children(
        error !== undefined &&
          ErrorBanner(h, { message: error, onRetry: CheckDetailPageMessage.ClickedRefresh() }),
        ButtonLink(h, AppRoute.Overview.href(), {
          variant: "secondary",
          className: "inline-block",
        }).children("← ARRIVALS"),
      );
    }

    const { publicBaseUrl } = h.props;
    const now = new Date(model.now ?? Date.now());
    const channels = valueOf(channelsResult)?.channels ?? [];
    const channelsLoading = isPending(channelsResult);
    const pings = pingData?.items ?? [];
    const pingUrls = buildPingUrls(publicBaseUrl, check.pingKey);
    const snippetContent =
      model.snippetTab === "curl"
        ? buildCurlWithLogsSnippet(publicBaseUrl, check.pingKey)
        : model.snippetTab === "crontab"
          ? buildCrontabSnippet(publicBaseUrl, check)
          : buildSystemdSnippet(publicBaseUrl, check);
    const assignedChannels = channels.filter((channel) => check.channelIds.includes(channel.id));
    const firstChannel = assignedChannels[0];
    const defaultEmailChannel = channels.find(
      (channel) => channel.id === DEFAULT_EMAIL_CHANNEL_ID && channel.enabled,
    );
    const checkTimezone =
      check.schedule.scheduleType === "cron" ? check.schedule.timezone : undefined;
    const maxDurationMs = Math.max(0, ...pings.map((ping) => ping.durationMs ?? 0));
    const toggling = h.isRunning(TogglePause);
    const paused = check.status === "paused";

    const sendWordDetail = channelsLoading
      ? [SkeletonBar(h, "h-3.5 w-24")]
      : assignedChannels.length > 1
        ? [
            assignedChannels
              .slice(1)
              .map((channel) => channel.name)
              .join(", "),
          ]
        : assignedChannels.length === 0 && defaultEmailChannel?.config.type === "email"
          ? [defaultEmailChannel.config.address]
          : [];

    return BoardPanel(h, { padding: "board", className: "font-board text-board-ink" })
      .attr("aria-label", `Flight log for ${check.name}`)
      .children(
        h.div.class("flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between").children(
          h.div.class("min-w-0").children(
            h.a
              .attr("href", AppRoute.Overview.href())
              .class("inline-block text-xs text-board-dim transition hover:text-board-amber")
              .children("← ARRIVALS"),
            h.h1.class("mt-2.5 text-sm font-bold text-board-amber").children("FLIGHT LOG"),
            h.div.class("mt-2.5 flex flex-wrap items-center gap-3.5").children(
              SplitFlap(h, {
                key: "name",
                props: {
                  text: check.name,
                  width: Math.min(NAME_TILES, Math.max(8, check.name.length)),
                  className: "",
                },
              }),
              SplitFlap(h, {
                key: "status",
                props: {
                  text: BOARD_STATUS_LABELS[check.status],
                  width: 8,
                  className: BOARD_STATUS_FLAP[check.status],
                },
              }),
            ),
            check.name.length > NAME_TILES &&
              h.p.class("mt-2 text-sm text-board-ink").children(check.name),
            check.description &&
              h.p.class("mt-2.5 text-sm leading-6 text-board-dim").children(check.description),
            check.tags.length > 0 &&
              h.div.class("mt-2.5 flex flex-wrap items-center gap-2").children(
                check.tags.map((tag) =>
                  h.a
                    .key(tag)
                    .attr("href", AppRoute.Overview.href({ search: { tag } }))
                    .class(
                      "rounded border border-board-edge px-2 py-0.5 text-xs text-board-dim transition hover:border-board-amber/40 hover:text-board-amber",
                    )
                    .children(`#${tag}`),
                ),
              ),
          ),
          h.div.class("flex flex-wrap items-center gap-2.5 sm:shrink-0").children(
            Button(h, { variant: "secondary" })
              .disabled(toggling)
              .on("click", CheckDetailPageMessage.ClickedTogglePause())
              .children(
                toggling ? (paused ? "RESUMING…" : "PAUSING…") : paused ? "RESUME" : "PAUSE",
              ),
            ButtonLink(h, AppRoute.CheckEdit.href({ params: { id: check.id } }), {
              variant: "secondary",
            }).children("EDIT"),
            Button(h, { variant: "danger" })
              .on("click", CheckDetailPageMessage.ClickedDelete())
              .children("DELETE"),
          ),
        ),
        error !== undefined &&
          h.div
            .class("mt-5")
            .children(
              ErrorBanner(h, { message: error, onRetry: CheckDetailPageMessage.ClickedRefresh() }),
            ),
        h.div.class("mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4").children(
          GateCell(h, {
            label: "SCHEDULE",
            detail: [
              `grace ${formatSeconds(check.schedule.graceSeconds)}${
                checkTimezone ? ` · ${checkTimezone}` : ""
              }`,
            ],
            children: [
              check.schedule.scheduleType === "period"
                ? `every ${formatSeconds(check.schedule.periodSeconds)}`
                : h.span.class("font-mono").children(check.schedule.cronExpr),
            ],
          }),
          GateCell(h, {
            label: "LAST WORD",
            detail: [formatTimestamp(check.lastPingAt, checkTimezone)],
            children: [formatRelativeTime(check.lastPingAt, now)],
          }),
          GateCell(h, {
            label: check.status === "grace" ? "GRACE ENDS" : "NEXT DUE",
            detail: [formatTimestamp(check.nextDeadlineAt, checkTimezone)],
            children: [check.nextDeadlineAt ? formatRelativeTime(check.nextDeadlineAt, now) : "—"],
          }),
          GateCell(h, {
            label: "SEND WORD TO",
            detail: sendWordDetail,
            children: [
              channelsLoading
                ? SkeletonBar(h, "my-0.5 h-5 w-28")
                : firstChannel !== undefined
                  ? h.span(
                      `${firstChannel.name} `,
                      h.span
                        .class("text-board-dim")
                        .children(
                          `(${
                            firstChannel.config.type === "email"
                              ? "Email"
                              : WEBHOOK_PRESET_LABELS[firstChannel.config.preset]
                          })`,
                        ),
                    )
                  : h.span
                      .class("text-board-dim")
                      .children(defaultEmailChannel ? "Default email (fallback)" : "None selected"),
            ],
          }),
        ),
        h.div
          .class(
            "mt-3.5 flex items-center gap-3 rounded-md border border-board-edge px-4 py-2.5 text-sm",
          )
          .children(
            h.span.class("text-xs font-medium text-board-dim").children("PING"),
            h.code
              .class("min-w-0 flex-1 truncate font-mono text-xs text-board-ink sm:text-[13px]")
              .children(pingUrls.success),
            CopyButton(h, { key: "ping-url", props: { text: pingUrls.success, label: "COPY" } }),
          ),
        h.details.class("group mt-3.5 rounded-md border border-board-edge").children(
          h.summary
            .class(
              "cursor-pointer list-none px-4 py-2.5 text-xs font-medium text-board-dim hover:text-board-ink",
            )
            .children(
              h.span.class("group-open:hidden").children("▸"),
              h.span.class("hidden group-open:inline").children("▾"),
              " INTEGRATION SNIPPETS",
            ),
          h.div.class("border-t border-board-edge p-4").children(
            h.div.class("flex flex-wrap items-center justify-between gap-2.5").children(
              h.div.class("flex gap-1.5").children(
                SnippetTab.literals.map((tab) =>
                  h.button
                    .key(tab)
                    .attr("type", "button")
                    .attr("aria-pressed", model.snippetTab === tab ? "true" : "false")
                    .class(
                      "rounded px-3 py-1.5 text-xs transition",
                      model.snippetTab === tab
                        ? "bg-board-selected text-board-ink"
                        : "text-board-dim hover:text-board-ink",
                    )
                    .on("click", CheckDetailPageMessage.SelectedSnippetTab({ tab }))
                    .children(tab.toUpperCase()),
                ),
              ),
              CopyButton(h, {
                key: "snippet",
                props: { text: snippetContent, label: "COPY SNIPPET" },
              }),
            ),
            h.pre
              .class(
                "mt-3 overflow-x-auto rounded border border-board-edge p-3.5 font-mono text-xs leading-6 text-board-ink sm:text-[13px]",
              )
              .children(snippetContent),
          ),
        ),
        h.div
          .class(
            "mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-board-edge pt-5",
          )
          .children(
            h.h2.class("text-sm font-bold text-board-amber").children("PING HISTORY"),
            h.div.class("flex flex-wrap items-center gap-1.5").children(
              PING_KIND_FILTERS.map(([kind, label]) =>
                h.button
                  .key(label)
                  .attr("type", "button")
                  .attr("aria-pressed", model.kind === kind ? "true" : "false")
                  .class(
                    "rounded px-2.5 py-1.5 text-xs transition",
                    model.kind === kind
                      ? "bg-board-selected text-board-ink"
                      : "text-board-dim hover:text-board-ink",
                  )
                  .on(
                    "click",
                    CheckDetailPageMessage.SelectedPingKind(kind === undefined ? {} : { kind }),
                  )
                  .children(label),
              ),
              h.button
                .attr("type", "button")
                .class("px-2.5 py-1.5 text-xs text-board-dim hover:text-board-ink")
                .on("click", CheckDetailPageMessage.ClickedRefresh())
                .children("REFRESH"),
            ),
          ),
        FlightLogHeader(h),
        isPending(pingsResult)
          ? // Blank for the first 150ms, so a fast response paints without a flash.
            h.div.class("skeleton-enter min-h-24").children(FlightLogRowsSkeleton(h))
          : pings.length === 0
            ? h.p
                .class("py-10 text-center text-sm text-board-dim")
                .children(
                  model.kind === undefined
                    ? "NO WORD YET · RUN A SNIPPET ABOVE TO SEND THE FIRST PING"
                    : "NO MATCHING PINGS",
                )
            : h.ul.children(
                pings.map((ping) =>
                  FlightLogRow(h, {
                    key: ping.id,
                    props: { ping, now: now.getTime(), maxDurationMs },
                  }),
                ),
              ),
        (more?._tag === "Available" || more?._tag === "Loading" || more?._tag === "Failed") &&
          h.div.class("flex justify-center pt-4").children(
            Button(h, { variant: "secondary" })
              .disabled(more._tag === "Loading")
              .on("click", CheckDetailPageMessage.ClickedLoadOlderPings())
              .children(more._tag === "Loading" ? "LOADING…" : "LOAD OLDER PINGS"),
          ),
        ConfirmDialog(h, {
          key: "confirm-delete",
          open: model.confirmDelete,
          title: "Delete check?",
          description: `This will permanently delete "${check.name}" and its ping history. Any jobs pinging its key will receive 404 responses.`,
          confirmLabel: "Delete check",
          busy: h.isRunning(DeleteCheck),
          onCancel: CheckDetailPageMessage.CancelledDelete(),
          onConfirm: CheckDetailPageMessage.ConfirmedDelete(),
        }),
      );
  },
});

export const CheckDetailPage = CheckDetailPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      GetCheck.layer,
      ListPings.layer,
      ListChannels.layer,
      TogglePause.layer,
      DeleteCheck.layer,
      RefreshCheck.layer,
    ).pipe(Layer.provide(PigeonApi.layer)),
  ),
);
