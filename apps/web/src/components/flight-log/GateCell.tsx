import type { ComponentChildren } from "preact";

/** Labelled info box in the flight log header (schedule, last word, next due…). */
export function GateCell({
  label,
  children,
  detail,
}: {
  readonly label: string;
  readonly children: ComponentChildren;
  readonly detail?: ComponentChildren;
}) {
  return (
    <div className="min-w-0 rounded-md border border-board-edge px-3 py-2">
      <div className="text-[9.5px] tracking-[0.22em] text-board-dim">{label}</div>
      <div className="mt-1 truncate text-[13px] text-board-ink">{children}</div>
      {detail && <div className="mt-0.5 truncate text-[10.5px] text-board-dim">{detail}</div>}
    </div>
  );
}
