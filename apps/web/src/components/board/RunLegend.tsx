import type { RunOutcome } from "#lib/schemas.ts";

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
    <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 px-3 text-xs tracking-[0.14em] text-board-dim">
      {items.map(([outcome, label]) => (
        <span key={outcome} className="inline-flex items-center gap-2">
          <RunCell outcome={outcome} className="h-3" />
          {label}
        </span>
      ))}
    </div>
  );
}
