import { describeRun, summarizeRuns } from "../../lib/board.ts";
import type { RunHistoryEntry } from "../../lib/schemas.ts";
import { RUN_HISTORY_LENGTH } from "../../lib/stores.ts";
import { RunCell } from "./RunCell.tsx";

/**
 * Recent runs as a strip of cells, oldest on the left. Empty cells pad short histories.
 */
export function RunStrip({ runs }: { readonly runs: ReadonlyArray<RunHistoryEntry> }) {
  const recent = runs.slice(-RUN_HISTORY_LENGTH);
  const padding = RUN_HISTORY_LENGTH - recent.length;

  return (
    <span className="flex gap-0.5" role="img" aria-label={summarizeRuns(recent)}>
      {Array.from({ length: padding }, (_, index) => (
        <RunCell key={`empty-${index}`} outcome="empty" />
      ))}
      {recent.map((run, index) => (
        // Runs have no stable id; position in the strip is the identity.
        <RunCell key={index} outcome={run.outcome} title={describeRun(run)} />
      ))}
    </span>
  );
}
