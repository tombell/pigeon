import { useEffect, useState } from "preact/hooks";

import type { PigeonApi } from "./api.ts";
import { ApiCallError } from "./api.ts";
import { CheckSchedule } from "./schemas.ts";
import type { SchedulePreviewResponse } from "./schemas.ts";
import { useDebouncedValue } from "./useDebouncedValue.ts";

const PREVIEW_COUNT = 3;
const PREVIEW_DEBOUNCE_MS = 300;

export interface SchedulePreviewState {
  readonly occurrences: SchedulePreviewResponse["occurrences"] | null;
  /** Set when the API rejects the schedule, with the offending `field` when known. */
  readonly invalid: ApiCallError | null;
  readonly loading: boolean;
}

/**
 * Produces a stable primitive key for a schedule so `useDebouncedValue` and
 * `useEffect` only react when schedule fields actually change, not when
 * unrelated form fields cause `validateCheckForm` to allocate a new object.
 */
export const serializeSchedule = (schedule: CheckSchedule | null): string | null => {
  if (!schedule) {
    return null;
  }
  return schedule.scheduleType === "period"
    ? JSON.stringify({
        scheduleType: "period",
        periodSeconds: schedule.periodSeconds,
        graceSeconds: schedule.graceSeconds,
      })
    : JSON.stringify({
        scheduleType: "cron",
        cronExpr: schedule.cronExpr,
        timezone: schedule.timezone,
        graceSeconds: schedule.graceSeconds,
      });
};

/**
 * Previews a draft schedule through the API once typing pauses. The API evaluates it with the
 * same code as the sweep, so the preview matches when alerts would fire and reports cron or
 * timezone values the browser cannot check.
 */
export const useSchedulePreview = (
  api: PigeonApi,
  schedule: CheckSchedule | null,
): SchedulePreviewState => {
  const scheduleKey = serializeSchedule(schedule);
  const debouncedKey = useDebouncedValue(scheduleKey, PREVIEW_DEBOUNCE_MS);
  const [state, setState] = useState<SchedulePreviewState>({
    occurrences: null,
    invalid: null,
    loading: scheduleKey !== null,
  });

  useEffect(() => {
    if (!debouncedKey) {
      setState({ occurrences: null, invalid: null, loading: false });
      return;
    }

    const debouncedSchedule = CheckSchedule.parse(JSON.parse(debouncedKey));
    let active = true;
    setState((prev) => ({ ...prev, loading: true }));
    api.checks
      .previewSchedule({ schedule: debouncedSchedule, count: PREVIEW_COUNT })
      .then((res) => {
        if (active) {
          setState({ occurrences: res.occurrences, invalid: null, loading: false });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setState({
            occurrences: null,
            invalid:
              error instanceof ApiCallError && error.tag === "InvalidSchedule" ? error : null,
            loading: false,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [api, debouncedKey]);

  return state;
};
