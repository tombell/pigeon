import { useStore } from "@nanostores/preact";
import type { TargetedSubmitEvent } from "preact";
import { useMemo, useState } from "preact/hooks";

import { Button, ButtonLink } from "#components/Button.tsx";
import { BasicsSection } from "#components/check-form/BasicsSection.tsx";
import { ChannelsSection } from "#components/check-form/ChannelsSection.tsx";
import { NewChannelDialog } from "#components/check-form/NewChannelDialog.tsx";
import { ScheduleSection } from "#components/check-form/ScheduleSection.tsx";
import { ErrorBanner } from "#components/ErrorBanner.tsx";
import { CheckFormSkeleton } from "#components/Skeleton.tsx";
import { formatApiError } from "#lib/api.ts";
import { buildDocumentTitle } from "#lib/board.ts";
import { navigate, paths } from "#lib/router.ts";
import type { CheckFormValues } from "#lib/schedule.ts";
import { detectLocalTimezone, splitDuration, validateCheckForm } from "#lib/schedule.ts";
import type { Channel, Check } from "#lib/schemas.ts";
import { $channels, $currentCheck, api, isQueryPending, revalidateCheckData } from "#lib/stores.ts";
import { useDelayedLoading } from "#lib/useDelayedLoading.ts";
import { useDocumentTitle } from "#lib/useDocumentTitle.ts";
import { useSchedulePreview } from "#lib/useSchedulePreview.ts";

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
  if (check.schedule.scheduleType === "period") {
    const period = splitDuration(check.schedule.periodSeconds);
    return {
      name: check.name,
      description: check.description ?? "",
      tagsText: check.tags.join(", "),
      scheduleType: "period",
      periodValue: period.value,
      periodUnit: period.unit,
      cronExpr: "0 3 * * *",
      timezone: detectLocalTimezone(),
      graceValue: grace.value,
      graceUnit: grace.unit,
      channelIds: [...check.channelIds],
    };
  }

  return {
    name: check.name,
    description: check.description ?? "",
    tagsText: check.tags.join(", "),
    scheduleType: "cron",
    periodValue: "1",
    periodUnit: "hours",
    cronExpr: check.schedule.cronExpr,
    timezone: check.schedule.timezone,
    graceValue: grace.value,
    graceUnit: grace.unit,
    channelIds: [...check.channelIds],
  };
};

export function CheckFormView({ checkId }: { readonly checkId?: string }) {
  const channelsResult = useStore($channels);
  const checkResult = useStore($currentCheck);
  const existingCheck = checkId ? (checkResult.data ?? null) : null;

  useDocumentTitle(
    buildDocumentTitle(
      checkId ? (existingCheck ? `Edit ${existingCheck.name}` : "Edit Check") : "New Check",
    ),
  );

  // Only wait on the first load: a background revalidation (e.g. on window focus) must not
  // unmount the form and discard what has been typed.
  const waitingForChannels = isQueryPending(channelsResult);
  const waitingForCheck = checkId !== undefined && isQueryPending(checkResult);
  const waiting = waitingForChannels || waitingForCheck;
  const showSkeleton = useDelayedLoading(waiting);
  if (waiting) {
    return showSkeleton ? <CheckFormSkeleton isEditing={checkId !== undefined} /> : null;
  }

  const loadError = channelsResult.error ?? (checkId ? checkResult.error : undefined);

  return (
    <CheckForm
      // Remount when switching checks so the form starts from that check's values.
      key={checkId ?? "new"}
      checkId={checkId ?? null}
      channels={channelsResult.data?.channels ?? []}
      initialValues={existingCheck ? valuesFromCheck(existingCheck) : makeDefaultValues()}
      loadError={loadError ? formatApiError(loadError) : null}
    />
  );
}

function CheckForm({
  checkId,
  channels,
  initialValues,
  loadError,
}: {
  readonly checkId: string | null;
  readonly channels: ReadonlyArray<Channel>;
  readonly initialValues: CheckFormValues;
  readonly loadError: string | null;
}) {
  const isEditing = checkId !== null;
  const [values, setValues] = useState<CheckFormValues>(initialValues);
  const [submitting, setSubmitting] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  // Channels created from this form, shown straight away rather than after the list refetches.
  const [createdChannels, setCreatedChannels] = useState<ReadonlyArray<Channel>>([]);

  const allChannels = useMemo(
    () => [
      ...channels,
      ...createdChannels.filter((created) => !channels.some((c) => c.id === created.id)),
    ],
    [channels, createdChannels],
  );

  const validation = useMemo(() => validateCheckForm(values), [values]);

  const preview = useSchedulePreview(api, validation.schedule);
  const scheduleError = preview.invalid;
  const cronExprError =
    validation.errors.cronExpr ??
    (scheduleError?.field === "cronExpr" ? scheduleError.message : undefined);
  const timezoneError =
    validation.errors.timezone ??
    (scheduleError?.field === "timezone" ? scheduleError.message : undefined);

  const toggleChannel = (channelId: string) => {
    setValues((prev) => {
      const exists = prev.channelIds.includes(channelId);
      return {
        ...prev,
        channelIds: exists
          ? prev.channelIds.filter((id) => id !== channelId)
          : [...prev.channelIds, channelId],
      };
    });
  };

  const handleChannelCreated = (channel: Channel) => {
    setCreatedChannels((prev) => [...prev, channel]);
    setValues((prev) => ({ ...prev, channelIds: [...prev.channelIds, channel.id] }));
    setNewChannelOpen(false);
  };

  const handleSubmit = async (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitAttempted(true);
    setSubmitError(null);

    const payload = validation.payload;
    if (!payload || scheduleError) {
      return;
    }

    setSubmitting(true);
    try {
      const saved = await (checkId
        ? api.checks.update(checkId, payload)
        : api.checks.create(payload));
      revalidateCheckData();
      navigate(paths.checkDetail(saved.id));
    } catch (error) {
      setSubmitError(formatApiError(error));
      setSubmitting(false);
    }
  };

  const previewTimezone =
    validation.schedule?.scheduleType === "cron" ? validation.schedule.timezone : undefined;
  const cancelHref = checkId ? paths.checkDetail(checkId) : paths.overview();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <a
          href={cancelHref}
          className="inline-block text-xs text-board-dim transition hover:text-board-amber"
        >
          {isEditing ? "← FLIGHT LOG" : "← ARRIVALS"}
        </a>
        <h1 className="mt-2.5 text-2xl font-bold text-board-amber uppercase sm:text-[28px]">
          {isEditing ? "Edit check" : "Create check"}
        </h1>
        <p className="mt-1 text-xs text-board-dim uppercase">
          Schedule, grace window and alert channels
        </p>
      </div>

      {loadError && <ErrorBanner message={loadError} />}
      {submitError && <ErrorBanner message={submitError} />}

      <form
        className="space-y-6"
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        noValidate
      >
        <BasicsSection
          values={values}
          setValues={setValues}
          errors={validation.errors}
          showNameError={submitAttempted}
        />

        <ScheduleSection
          values={values}
          setValues={setValues}
          errors={validation.errors}
          cronExprError={cronExprError}
          timezoneError={timezoneError}
          preview={preview}
          scheduleError={scheduleError}
          previewTimezone={previewTimezone}
        />

        <ChannelsSection
          channels={allChannels}
          selectedIds={values.channelIds}
          onToggle={toggleChannel}
          onAddChannel={() => setNewChannelOpen(true)}
        />

        <div className="flex items-center justify-end gap-3">
          <ButtonLink href={cancelHref} variant="secondary" size="md">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" size="md" className="px-5" disabled={submitting}>
            {submitting
              ? isEditing
                ? "Saving…"
                : "Creating…"
              : isEditing
                ? "Save changes"
                : "Create check"}
          </Button>
        </div>
      </form>

      <NewChannelDialog
        open={newChannelOpen}
        onClose={() => setNewChannelOpen(false)}
        onCreated={handleChannelCreated}
      />
    </div>
  );
}
