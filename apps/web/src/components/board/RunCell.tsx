import type { RunOutcome } from "../../lib/schemas.ts";

const CELL_STYLES: Record<RunOutcome | "empty", string> = {
  ok: "bg-board-green/85",
  late: "bg-board-amber",
  fail: "bg-board-red",
  missed: "shadow-[inset_0_0_0_1px_var(--color-board-red)]",
  empty: "bg-[#1b1b1e]",
};

/** One run in a history strip, coloured by outcome; `empty` pads short histories. */
export function RunCell({
  outcome,
  title,
  className = "h-4",
}: {
  readonly outcome: RunOutcome | "empty";
  readonly title?: string;
  /** Height class; the legend uses a shorter cell. */
  readonly className?: string;
}) {
  return (
    <span
      title={title}
      className={`block w-1.5 flex-none rounded-[1px] ${className} ${CELL_STYLES[outcome]}`}
    />
  );
}
