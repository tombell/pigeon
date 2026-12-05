import type { RunHistoryEntry, RunOutcome } from "@pigeon/contract";
import type { Html } from "effect/ui/html";

import { describeRun, summarizeRuns } from "#lib/board.ts";
import { RUN_HISTORY_LENGTH } from "#lib/queries.ts";

const CELL_STYLES: Record<RunOutcome | "empty", string> = {
  ok: "run-cell-ok",
  late: "run-cell-late",
  fail: "run-cell-fail",
  missed: "run-cell-missed",
  empty: "run-cell-empty",
};

/** One run in a history strip, coloured by outcome; `empty` pads short histories. */
export const RunCell = <M>(
  h: Html.H<M>,
  options: {
    readonly outcome: RunOutcome | "empty";
    readonly title?: string;
    /** Height class; the legend uses a shorter cell. */
    readonly className?: string;
  },
) =>
  h.span
    .attr("title", options.title)
    .class(
      "run-cell block w-[7px] flex-none",
      options.className ?? "h-[22px]",
      CELL_STYLES[options.outcome],
    );

/** Recent runs as a strip of cells, oldest on the left. Empty cells pad short histories. */
export const RunStrip = <M>(h: Html.H<M>, runs: ReadonlyArray<RunHistoryEntry>) => {
  const recent = runs.slice(-RUN_HISTORY_LENGTH);
  const padding = RUN_HISTORY_LENGTH - recent.length;
  return h.span
    .class("run-meter-bezel")
    .attr("role", "img")
    .attr("aria-label", summarizeRuns(recent))
    .children(
      Array.from({ length: padding }, (_, index) =>
        RunCell(h, { outcome: "empty" }).key(`empty-${index}`),
      ),
      // Runs have no stable id; position in the strip is the identity.
      recent.map((run, index) =>
        RunCell(h, { outcome: run.outcome, title: describeRun(run) }).key(`run-${index}`),
      ),
    );
};

const LEGEND: ReadonlyArray<readonly [RunOutcome, string]> = [
  ["ok", "ON TIME"],
  ["late", "IN GRACE"],
  ["fail", "REPORTED FAIL"],
  ["missed", "NEVER ARRIVED"],
];

/** Key for the run strip colours, shown under the board. */
export const RunLegend = <M>(h: Html.H<M>) =>
  h.div.class("mt-4 flex flex-wrap gap-x-5 gap-y-1.5 px-3 text-xs text-board-dim").children(
    LEGEND.map(([outcome, label]) =>
      h.span
        .key(outcome)
        .class("inline-flex items-center gap-2")
        .children(RunCell(h, { outcome, className: "h-3" }), label),
    ),
  );
