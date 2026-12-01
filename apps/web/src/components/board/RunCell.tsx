import type { RunOutcome } from "#lib/schemas.ts";

const CELL_STYLES: Record<RunOutcome | "empty", string> = {
  ok: "run-cell-ok",
  late: "run-cell-late",
  fail: "run-cell-fail",
  missed: "run-cell-missed",
  empty: "run-cell-empty",
};

/** One run in a history strip, coloured by outcome; `empty` pads short histories. */
export function RunCell({
  outcome,
  title,
  className = "h-[22px]",
}: {
  readonly outcome: RunOutcome | "empty";
  readonly title?: string;
  /** Height class; the legend uses a shorter cell. */
  readonly className?: string;
}) {
  return (
    <span
      title={title}
      className={`run-cell block w-[7px] flex-none ${className} ${CELL_STYLES[outcome]}`}
    />
  );
}
