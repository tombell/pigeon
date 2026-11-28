import { useStore } from "@nanostores/preact";
import type { TargetedSubmitEvent } from "preact";
import { useMemo, useState } from "preact/hooks";

import { ChannelPicker } from "../components/check-form/ChannelPicker.tsx";
import { SchedulePreviewPanel } from "../components/check-form/SchedulePreviewPanel.tsx";
import { ErrorBanner } from "../components/ErrorBanner.tsx";
import { formatApiError } from "../lib/api.ts";
import { navigate, paths } from "../lib/router.ts";
import type { CheckFormValues, DurationUnit } from "../lib/schedule.ts";
import {
  COMMON_TIMEZONES,
  detectLocalTimezone,
  parseDurationUnit,
  splitDuration,
  validateCheckForm,
} from "../lib/schedule.ts";
import type { Channel, Check } from "../lib/schemas.ts";
import { $channels, $currentCheck, api, revalidateCheckData } from "../lib/stores.ts";
import { useSchedulePreview } from "../lib/useSchedulePreview.ts";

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

  // Only wait on the first load: a background revalidation (e.g. on window focus) must not
  // unmount the form and discard what has been typed.
  const waitingForChannels = !channelsResult.data && channelsResult.loading;
  const waitingForCheck = checkId !== undefined && !existingCheck && checkResult.loading;
  if (waitingForChannels || waitingForCheck) {
    return (
      <div className="rounded-2xl border border-board-edge bg-board p-10 text-center text-sm text-board-dim">
        {checkId ? "Loading check..." : "Loading form..."}
      </div>
    );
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

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-[0.28em] text-board-amber uppercase">
            {isEditing ? "Edit check" : "Create check"}
          </h1>
          <p className="mt-1 text-sm text-board-dim">
            Configure the expected schedule, grace window, and alert channels.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate(checkId ? paths.checkDetail(checkId) : paths.overview())}
          className="rounded-lg border border-board-edge px-3 py-1.5 text-xs font-medium text-board-ink transition hover:border-board-faint hover:text-board-ink"
        >
          Cancel
        </button>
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
        {/* Basics */}
        <section className="space-y-4 rounded-2xl border border-board-edge bg-board p-5 sm:p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-board-ink">Details</h2>

          <div>
            <label htmlFor="check-name" className="block text-sm font-medium text-board-ink">
              Name <span className="text-board-red">*</span>
            </label>
            <input
              id="check-name"
              type="text"
              value={values.name}
              onInput={({ currentTarget: { value } }) =>
                setValues((prev) => ({ ...prev, name: value }))
              }
              placeholder="Nightly Postgres backup"
              className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
            />
            {submitAttempted && validation.errors.name && (
              <p className="mt-1 text-xs text-board-red">{validation.errors.name}</p>
            )}
          </div>

          <div>
            <label htmlFor="check-description" className="block text-sm font-medium text-board-ink">
              Description <span className="text-xs font-normal text-board-faint">(optional)</span>
            </label>
            <textarea
              id="check-description"
              rows={2}
              value={values.description}
              onInput={({ currentTarget: { value } }) =>
                setValues((prev) => ({ ...prev, description: value }))
              }
              placeholder="pg_dump to R2 bucket from prod-db-01"
              className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
            />
            {validation.errors.description && (
              <p className="mt-1 text-xs text-board-red">{validation.errors.description}</p>
            )}
          </div>

          <div>
            <label htmlFor="check-tags" className="block text-sm font-medium text-board-ink">
              Tags <span className="text-xs font-normal text-board-faint">(comma-separated)</span>
            </label>
            <input
              id="check-tags"
              type="text"
              value={values.tagsText}
              onInput={({ currentTarget: { value } }) =>
                setValues((prev) => ({ ...prev, tagsText: value }))
              }
              placeholder="backups, prod, database"
              className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber"
            />
            {validation.errors.tags && (
              <p className="mt-1 text-xs text-board-red">{validation.errors.tags}</p>
            )}
          </div>
        </section>

        {/* Schedule */}
        <section className="space-y-4 rounded-2xl border border-board-edge bg-board p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-board-ink">
              Schedule
            </h2>

            <div className="inline-flex rounded-xl border border-board-edge bg-board p-1">
              <button
                type="button"
                onClick={() => setValues((prev) => ({ ...prev, scheduleType: "period" }))}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  values.scheduleType === "period"
                    ? "bg-board-amber text-board"
                    : "text-board-dim hover:text-board-ink"
                }`}
              >
                Simple Period
              </button>
              <button
                type="button"
                onClick={() => setValues((prev) => ({ ...prev, scheduleType: "cron" }))}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  values.scheduleType === "cron"
                    ? "bg-board-amber text-board"
                    : "text-board-dim hover:text-board-ink"
                }`}
              >
                Cron + Timezone
              </button>
            </div>
          </div>

          {values.scheduleType === "period" ? (
            <div className="space-y-3">
              <div>
                <label htmlFor="check-period" className="block text-sm font-medium text-board-ink">
                  Expected interval (period)
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="check-period"
                    type="number"
                    min={1}
                    step={1}
                    value={values.periodValue}
                    onInput={({ currentTarget: { value } }) =>
                      setValues((prev) => ({ ...prev, periodValue: value }))
                    }
                    className="w-32 rounded-xl border border-board-edge bg-board px-3.5 py-2 font-mono text-sm text-board-ink outline-none focus:border-board-amber"
                  />
                  <select
                    aria-label="Period unit"
                    value={values.periodUnit}
                    onChange={({ currentTarget: { value } }) =>
                      setValues((prev) => ({
                        ...prev,
                        periodUnit: parseDurationUnit(value),
                      }))
                    }
                    className="rounded-xl border border-board-edge bg-board px-3 py-2 text-sm text-board-ink outline-none focus:border-board-amber"
                  >
                    <option value="seconds">seconds</option>
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                    <option value="days">days</option>
                  </select>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {PERIOD_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        setValues((prev) => ({
                          ...prev,
                          periodValue: preset.value,
                          periodUnit: preset.unit,
                        }))
                      }
                      className="rounded-lg border border-board-edge bg-board px-2.5 py-1 text-xs text-board-ink transition hover:border-board-faint hover:text-board-ink"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {validation.errors.period && (
                  <p className="mt-1.5 text-xs text-board-red">{validation.errors.period}</p>
                )}
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="check-cron" className="block text-sm font-medium text-board-ink">
                  Cron expression (5 fields)
                </label>
                <input
                  id="check-cron"
                  type="text"
                  value={values.cronExpr}
                  onInput={({ currentTarget: { value } }) =>
                    setValues((prev) => ({ ...prev, cronExpr: value }))
                  }
                  placeholder="0 3 * * *"
                  className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 font-mono text-sm text-board-ink outline-none focus:border-board-amber"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {CRON_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setValues((prev) => ({ ...prev, cronExpr: preset.expr }))}
                      className="rounded-lg border border-board-edge bg-board px-2 py-1 text-xs text-board-ink transition hover:border-board-faint hover:text-board-ink"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {cronExprError && <p className="mt-1.5 text-xs text-board-red">{cronExprError}</p>}
              </div>

              <div>
                <label
                  htmlFor="check-timezone"
                  className="block text-sm font-medium text-board-ink"
                >
                  IANA timezone
                </label>
                <input
                  id="check-timezone"
                  type="text"
                  list="pigeon-timezones"
                  value={values.timezone}
                  onInput={({ currentTarget: { value } }) =>
                    setValues((prev) => ({ ...prev, timezone: value }))
                  }
                  placeholder="UTC"
                  className="mt-1.5 w-full rounded-xl border border-board-edge bg-board px-3.5 py-2 font-mono text-sm text-board-ink outline-none focus:border-board-amber"
                />
                <datalist id="pigeon-timezones">
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz} />
                  ))}
                </datalist>
                <p className="mt-1.5 text-xs text-board-faint">
                  Evaluated with DST awareness (e.g. UTC, Europe/London, America/New_York).
                </p>
                {timezoneError && <p className="mt-1 text-xs text-board-red">{timezoneError}</p>}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="check-grace" className="block text-sm font-medium text-board-ink">
              Grace period
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="check-grace"
                type="number"
                min={1}
                step={1}
                value={values.graceValue}
                onInput={({ currentTarget: { value } }) =>
                  setValues((prev) => ({ ...prev, graceValue: value }))
                }
                className="w-32 rounded-xl border border-board-edge bg-board px-3.5 py-2 font-mono text-sm text-board-ink outline-none focus:border-board-amber"
              />
              <select
                aria-label="Grace unit"
                value={values.graceUnit}
                onChange={({ currentTarget: { value } }) =>
                  setValues((prev) => ({
                    ...prev,
                    graceUnit: parseDurationUnit(value),
                  }))
                }
                className="rounded-xl border border-board-edge bg-board px-3 py-2 text-sm text-board-ink outline-none focus:border-board-amber"
              >
                <option value="seconds">seconds</option>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
            </div>
            <p className="mt-1.5 text-xs text-board-faint">
              Extra leeway after the expected ping before alerting as down.
            </p>
            {validation.errors.grace && (
              <p className="mt-1 text-xs text-board-red">{validation.errors.grace}</p>
            )}
          </div>

          <SchedulePreviewPanel
            preview={preview}
            scheduleError={scheduleError}
            timezone={previewTimezone}
          />
        </section>

        {/* Channels */}
        <section className="space-y-3 rounded-2xl border border-board-edge bg-board p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wider text-board-ink">
                Notification channels
              </h2>
              <p className="mt-0.5 text-xs text-board-dim">
                Choose which channels receive down, fail, and recovery alerts for this check.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate(paths.channels())}
              className="text-xs font-medium text-board-amber hover:text-board-amber"
            >
              Manage channels
            </button>
          </div>

          <ChannelPicker
            channels={channels}
            selectedIds={values.channelIds}
            onToggle={toggleChannel}
          />
        </section>

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => navigate(checkId ? paths.checkDetail(checkId) : paths.overview())}
            className="rounded-xl border border-board-edge px-4 py-2 text-sm font-medium text-board-ink transition hover:border-board-faint hover:text-board-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl bg-board-amber px-5 py-2 text-sm font-semibold text-board transition hover:brightness-110 disabled:opacity-50"
          >
            {submitting
              ? isEditing
                ? "Saving..."
                : "Creating..."
              : isEditing
                ? "Save changes"
                : "Create check"}
          </button>
        </div>
      </form>
    </div>
  );
}
