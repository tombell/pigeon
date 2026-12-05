import type { Check } from "@pigeon/contract";
import { CheckId } from "@pigeon/contract";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Command, Component, Head, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CheckForm } from "#components/check-form/CheckForm.ts";
import { CheckFormSkeleton } from "#components/Skeleton.ts";
import { ErrorBanner } from "#components/ui.ts";
import { PigeonApi } from "#lib/api.ts";
import { buildDocumentTitle } from "#lib/board.ts";
import { GetCheck, ListChannels, loadedCheck } from "#lib/queries.ts";
import { errorOf, isPending, valueOf } from "#lib/results.ts";
import type { CheckFormValues } from "#lib/schedule.ts";
import { detectLocalTimezone, splitDuration } from "#lib/schedule.ts";

const makeDefaultValues = (): CheckFormValues => ({
  name: "",
  description: "",
  tagsText: "",
  scheduleType: "period",
  periodValue: "1",
  periodUnit: "hours",
  cronExpr: "0 3 * * *",
  timezone: detectLocalTimezone(),
  graceValue: "10",
  graceUnit: "minutes",
  channelIds: [],
});

const valuesFromCheck = (check: Check): CheckFormValues => {
  const grace = splitDuration(check.schedule.graceSeconds);
  const common = {
    name: check.name,
    description: check.description ?? "",
    tagsText: check.tags.join(", "),
    graceValue: grace.value,
    graceUnit: grace.unit,
    channelIds: [...check.channelIds],
  };
  if (check.schedule.scheduleType === "period") {
    const period = splitDuration(check.schedule.periodSeconds);
    return {
      ...common,
      scheduleType: "period",
      periodValue: period.value,
      periodUnit: period.unit,
      cronExpr: "0 3 * * *",
      timezone: detectLocalTimezone(),
    };
  }
  return {
    ...common,
    scheduleType: "cron",
    periodValue: "1",
    periodUnit: "hours",
    cronExpr: check.schedule.cronExpr,
    timezone: check.schedule.timezone,
  };
};

export const CheckFormPageMessage = UiSchema.TaggedEnum({ ClickedRetry: { id: CheckId } });
export const RetryCheck = Command.make("RetryCheck", { args: { id: CheckId } }, ({ id }) =>
  GetCheck.invalidate({ id }),
);

/**
 * New and edit check pages. Waits for the channels, and the check being edited, then mounts the
 * form with its starting values. Only the first load waits: a background refetch leaves the
 * form and what has been typed alone.
 */
export const CheckFormPageNoDeps = Html.component({
  name: "CheckFormPage",
  props: Schema.Struct({ checkId: Schema.NullOr(CheckId) }),
  model: Schema.Struct({}),
  message: CheckFormPageMessage,
  queries: {
    channels: { query: ListChannels, args: () => ({}) },
    check: {
      query: GetCheck,
      args: ({ props }) => (props.checkId === null ? undefined : { id: props.checkId }),
    },
  },
}).make({
  init: () => ({}),
  update: { ClickedRetry: ($, { id }) => $.run(RetryCheck.make({ id }).pipe(Command.asNoop)) },
  head: ({ props, queries }) => {
    const check = loadedCheck(queries.check);
    return [
      Head.title(
        buildDocumentTitle(
          props.checkId === null ? "New Check" : check ? `Edit ${check.name}` : "Edit Check",
        ),
      ),
    ];
  },
  view: (h) => {
    const { checkId } = h.props;
    const channels = h.queries.channels;
    const check = h.queries.check;
    if (isPending(channels) || (checkId !== null && isPending(check))) {
      return CheckFormSkeleton(h, checkId !== null);
    }
    const existing = loadedCheck(check);
    if (checkId !== null && existing === undefined) {
      return ErrorBanner(h, {
        message: errorOf(check)?.message ?? "Couldn’t load this check.",
        onRetry: CheckFormPageMessage.ClickedRetry({ id: checkId }),
      });
    }
    const loadError = errorOf(channels) ?? (checkId === null ? undefined : errorOf(check));
    return CheckForm(h, {
      // Each check starts the form from its own values.
      key: checkId ?? "new",
      props: {
        checkId,
        channels: valueOf(channels)?.channels ?? [],
        initial: existing ? valuesFromCheck(existing) : makeDefaultValues(),
        loadError: loadError?.message ?? null,
      },
    });
  },
});

export const CheckFormPage = CheckFormPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(GetCheck.layer, ListChannels.layer).pipe(Layer.provide(PigeonApi.layer)),
  ),
);
