import type { RunOutcome } from "../../lib/schemas.ts";
import { RunCell } from "./RunCell.tsx";

/** Key for the run strip colours, shown under the board. */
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
          <RunCell outcome={outcome} className="h-2.5" />
          {label}
        </span>
      ))}
    </div>
  );
}
