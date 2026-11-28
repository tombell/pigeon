import type { Dispatch, StateUpdater } from "preact/hooks";

import type { ApiCallError } from "../../lib/api.ts";
import type { CheckFormValidation, CheckFormValues, DurationUnit } from "../../lib/schedule.ts";
import { COMMON_TIMEZONES, parseDurationUnit } from "../../lib/schedule.ts";
import type { SchedulePreviewState } from "../../lib/useSchedulePreview.ts";
import { SchedulePreviewPanel } from "./SchedulePreviewPanel.tsx";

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
    <section className="space-y-4 rounded-xl border border-board-edge bg-board p-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.04)] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xs font-bold tracking-[0.26em] text-board-amber uppercase">Schedule</h2>

        <div className="inline-flex rounded-md border border-board-edge bg-board p-0.5">
          <button
            type="button"
            onClick={() => setValues((prev) => ({ ...prev, scheduleType: "period" }))}
            className={`rounded px-2.5 py-1 text-[10.5px] tracking-[0.16em] uppercase transition ${
              values.scheduleType === "period"
                ? "bg-board-amber font-bold text-board"
                : "text-board-dim hover:text-board-ink"
            }`}
          >
            Simple Period
          </button>
          <button
            type="button"
            onClick={() => setValues((prev) => ({ ...prev, scheduleType: "cron" }))}
            className={`rounded px-2.5 py-1 text-[10.5px] tracking-[0.16em] uppercase transition ${
              values.scheduleType === "cron"
                ? "bg-board-amber font-bold text-board"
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
            <label
              htmlFor="check-period"
              className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
            >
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
                className="w-28 rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink outline-none focus:border-board-amber"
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
                className="rounded-md border border-board-edge bg-board px-3 py-1.5 text-xs text-board-ink outline-none focus:border-board-amber"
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
                  className="rounded border border-board-edge bg-board px-2 py-1 text-[10.5px] tracking-[0.14em] text-board-ink uppercase transition hover:border-board-faint"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {errors.period && <p className="mt-1.5 text-xs text-board-red">{errors.period}</p>}
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="check-cron"
              className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
            >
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
              className="mt-1.5 w-full rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink outline-none focus:border-board-amber"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {CRON_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setValues((prev) => ({ ...prev, cronExpr: preset.expr }))}
                  className="rounded border border-board-edge bg-board px-2 py-1 text-[10.5px] tracking-[0.14em] text-board-ink uppercase transition hover:border-board-faint"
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
              className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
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
              className="mt-1.5 w-full rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink outline-none focus:border-board-amber"
            />
            <datalist id="pigeon-timezones">
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
            <p className="mt-1.5 text-[11px] text-board-faint">
              Evaluated with DST awareness (e.g. UTC, Europe/London, America/New_York).
            </p>
            {timezoneError && <p className="mt-1 text-xs text-board-red">{timezoneError}</p>}
          </div>
        </div>
      )}

      <div>
        <label
          htmlFor="check-grace"
          className="block text-[10px] tracking-[0.2em] text-board-dim uppercase"
        >
          Grace period
        </label>
        <div className="mt-1.5 flex gap-2">
          <input
            id="check-grace"
            type="number"
            min={0}
            step={1}
            value={values.graceValue}
            onInput={({ currentTarget: { value } }) =>
              setValues((prev) => ({ ...prev, graceValue: value }))
            }
            className="w-28 rounded-md border border-board-edge bg-transparent px-3 py-1.5 text-xs text-board-ink outline-none focus:border-board-amber"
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
            className="rounded-md border border-board-edge bg-board px-3 py-1.5 text-xs text-board-ink outline-none focus:border-board-amber"
          >
            <option value="seconds">seconds</option>
            <option value="minutes">minutes</option>
            <option value="hours">hours</option>
            <option value="days">days</option>
          </select>
        </div>
        <p className="mt-1.5 text-[11px] text-board-faint">
          Extra leeway after the expected ping before alerting as down.
        </p>
        {errors.grace && <p className="mt-1 text-xs text-board-red">{errors.grace}</p>}
      </div>

      <SchedulePreviewPanel
        preview={preview}
        scheduleError={scheduleError}
        timezone={previewTimezone}
      />
    </section>
  );
}
