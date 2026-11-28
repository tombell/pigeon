import { useEffect, useState } from "preact/hooks";

import type { PigeonApi } from "./api.ts";
import { ApiCallError } from "./api.ts";
import type { CheckSchedule, SchedulePreviewResponse } from "./schemas.ts";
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
 * Previews a draft schedule through the API once typing pauses. The API evaluates it with the
 * same code as the sweep, so the preview matches when alerts would fire and reports cron or
 * timezone values the browser cannot check.
 */
export const useSchedulePreview = (
  api: PigeonApi,
  schedule: CheckSchedule | null,
): SchedulePreviewState => {
  const debounced = useDebouncedValue(schedule, PREVIEW_DEBOUNCE_MS);
  const [state, setState] = useState<SchedulePreviewState>({
    occurrences: null,
    invalid: null,
    loading: false,
  });

  useEffect(() => {
    if (!debounced) {
      setState({ occurrences: null, invalid: null, loading: false });
      return;
    }

    let active = true;
    setState((prev) => ({ ...prev, loading: true }));
    api.checks
      .previewSchedule({ schedule: debounced, count: PREVIEW_COUNT })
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
  }, [api, debounced]);

  return state;
};
