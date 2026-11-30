import type { Dispatch, StateUpdater } from "preact/hooks";

import { BoardPanel } from "#components/BoardPanel.tsx";
import { Button } from "#components/Button.tsx";
import { FIELD_INPUT_CLASS, FIELD_SELECT_CLASS, FormField } from "#components/FormField.tsx";
import type { SegmentedOption } from "#components/SegmentedControl.tsx";
import { SegmentedControl } from "#components/SegmentedControl.tsx";
import type { ApiCallError } from "#lib/api.ts";
import type { CheckFormValidation, CheckFormValues, DurationUnit } from "#lib/schedule.ts";
import { COMMON_TIMEZONES, parseDurationUnit } from "#lib/schedule.ts";
import type { SchedulePreviewState } from "#lib/useSchedulePreview.ts";

import { SchedulePreviewPanel } from "./SchedulePreviewPanel.tsx";

const SCHEDULE_TYPE_OPTIONS: ReadonlyArray<SegmentedOption<CheckFormValues["scheduleType"]>> = [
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

/**
 * Period or cron schedule, grace window, and a live preview of upcoming deadlines. Cron and
 * timezone errors include those reported by the API preview, not just local checks.
 */
export function ScheduleSection({
  values,
  setValues,
  errors,
  cronExprError,
  timezoneError,
  preview,
  scheduleError,
  previewTimezone,
}: {
  readonly values: CheckFormValues;
  readonly setValues: Dispatch<StateUpdater<CheckFormValues>>;
  readonly errors: CheckFormValidation["errors"];
  readonly cronExprError: string | undefined;
  readonly timezoneError: string | undefined;
  readonly preview: SchedulePreviewState;
  readonly scheduleError: ApiCallError | null;
  readonly previewTimezone: string | undefined;
}) {
  return (
    <BoardPanel className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold tracking-[0.26em] text-board-amber uppercase">Schedule</h2>

        <SegmentedControl
          options={SCHEDULE_TYPE_OPTIONS}
          value={values.scheduleType}
          onChange={(scheduleType) => setValues((prev) => ({ ...prev, scheduleType }))}
        />
      </div>

      {values.scheduleType === "period" ? (
        <FormField label="Expected interval (period)" htmlFor="check-period" error={errors.period}>
          <div className="flex gap-2.5">
            <input
              id="check-period"
              type="number"
              min={1}
              step={1}
              value={values.periodValue}
              onInput={({ currentTarget: { value } }) =>
                setValues((prev) => ({ ...prev, periodValue: value }))
              }
              className="w-32 rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink outline-none focus:border-board-amber"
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
              className={FIELD_SELECT_CLASS}
            >
              <option value="seconds">seconds</option>
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {PERIOD_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                variant="secondary"
                size="sm"
                className="px-3 tracking-[0.14em]"
                onClick={() =>
                  setValues((prev) => ({
                    ...prev,
                    periodValue: preset.value,
                    periodUnit: preset.unit,
                  }))
                }
              >
                {preset.label}
              </Button>
            ))}
          </div>
        </FormField>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField label="Cron expression (5 fields)" htmlFor="check-cron" error={cronExprError}>
            <input
              id="check-cron"
              type="text"
              value={values.cronExpr}
              onInput={({ currentTarget: { value } }) =>
                setValues((prev) => ({ ...prev, cronExpr: value }))
              }
              placeholder="0 3 * * *"
              className={FIELD_INPUT_CLASS}
            />
            <div className="mt-2.5 flex flex-wrap gap-2">
              {CRON_PRESETS.map((preset) => (
                <Button
                  key={preset.label}
                  variant="secondary"
                  size="sm"
                  className="px-3 tracking-[0.14em]"
                  onClick={() => setValues((prev) => ({ ...prev, cronExpr: preset.expr }))}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </FormField>

          <FormField
            label="IANA timezone"
            htmlFor="check-timezone"
            helpText="Evaluated with DST awareness (e.g. UTC, Europe/London, America/New_York)."
            error={timezoneError}
          >
            <input
              id="check-timezone"
              type="text"
              list="pigeon-timezones"
              value={values.timezone}
              onInput={({ currentTarget: { value } }) =>
                setValues((prev) => ({ ...prev, timezone: value }))
              }
              placeholder="UTC"
              className={FIELD_INPUT_CLASS}
            />
            <datalist id="pigeon-timezones">
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
          </FormField>
        </div>
      )}

      <FormField
        label="Grace period"
        htmlFor="check-grace"
        helpText="Extra leeway after the expected ping before alerting as down."
        error={errors.grace}
      >
        <div className="flex gap-2.5">
          <input
            id="check-grace"
            type="number"
            min={0}
            step={1}
            value={values.graceValue}
            onInput={({ currentTarget: { value } }) =>
              setValues((prev) => ({ ...prev, graceValue: value }))
            }
            className="w-32 rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink outline-none focus:border-board-amber"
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
            className={FIELD_SELECT_CLASS}
          >
            <option value="seconds">seconds</option>
            <option value="minutes">minutes</option>
            <option value="hours">hours</option>
            <option value="days">days</option>
          </select>
        </div>
      </FormField>

      <SchedulePreviewPanel
        preview={preview}
        scheduleError={scheduleError}
        timezone={previewTimezone}
      />
    </BoardPanel>
  );
}
