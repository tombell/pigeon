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
    <div className="min-w-0 rounded-md border border-board-edge px-4 py-3">
      <div className="text-xs tracking-[0.22em] text-board-dim">{label}</div>
      <div className="mt-1.5 truncate text-base text-board-ink">{children}</div>
      {detail && <div className="mt-1 truncate text-xs text-board-dim">{detail}</div>}
    </div>
  );
}
