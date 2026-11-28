import { describeRun, summarizeRuns } from "../lib/board.ts";
import type { RunHistoryEntry, RunOutcome } from "../lib/schemas.ts";
import { RUN_HISTORY_LENGTH } from "../lib/stores.ts";

const CELL_STYLES: Record<RunOutcome | "empty", string> = {
  ok: "bg-board-green/85",
  late: "bg-board-amber",
  fail: "bg-board-red",
  missed: "shadow-[inset_0_0_0_1px_var(--color-board-red)]",
  empty: "bg-[#1b1b1e]",
};

function RunCell({
  outcome,
  title,
}: {
  readonly outcome: RunOutcome | "empty";
  readonly title?: string;
}) {
  return (
    <span
      title={title}
      className={`block h-4 w-1.5 flex-none rounded-[1px] ${CELL_STYLES[outcome]}`}
    />
  );
}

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

export function RunLegend() {
  const items: ReadonlyArray<readonly [RunOutcome, string]> = [
    ["ok", "ON TIME"],
    ["late", "IN GRACE"],
    ["fail", "REPORTED FAIL"],
    ["missed", "NEVER ARRIVED"],
  ];
  return (
    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-2 text-[10px] tracking-[0.14em] text-board-dim">
      {items.map(([outcome, label]) => (
        <span key={outcome} className="inline-flex items-center gap-1.5">
          <span className={`block h-2.5 w-1.5 rounded-[1px] ${CELL_STYLES[outcome]}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
