import { BoardClock } from "#components/board/BoardClock.tsx";
import { BOARD_ROW_GRID } from "#components/board/BoardRow.tsx";
import { RunCell } from "#components/board/RunCell.tsx";
import { BoardPanel } from "#components/BoardPanel.tsx";
import { GateCell } from "#components/flight-log/GateCell.tsx";
import { RUN_HISTORY_LENGTH } from "#lib/stores.ts";

/** Pulsing dark-board placeholder bar that reserves text or control space while loading. */
export function SkeletonBar({ className = "" }: { readonly className?: string }) {
  return <span aria-hidden="true" className={`skeleton-bar block ${className}`.trim()} />;
}

/** Fixed-width blank split-flap bezel matching `SplitFlap` dimensions. */
export function FlapSkeleton({
  width,
  className = "",
}: {
  readonly width: number;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`flap-row skeleton-flap inline-flex gap-0.5 ${className}`.trim()}
    >
      {Array.from({ length: width }, (_, index) => (
        <span key={index} className="flap-tile">
          {" "}
        </span>
      ))}
    </span>
  );
}

/** Recessed run-meter placeholder matching `RunStrip` dimensions. */
export function RunStripSkeleton() {
  return (
    <span aria-hidden="true" className="run-meter-bezel skeleton-flap">
      {Array.from({ length: RUN_HISTORY_LENGTH }, (_, index) => (
        <RunCell key={index} outcome="empty" />
      ))}
    </span>
  );
}

/** Reserved status filter bar shown while `$dashboardSummary` is loading. */
export function StatusBarSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="mt-5 flex min-h-10.5 flex-wrap items-center gap-2 rounded-md border border-board-edge px-2 py-1.5"
    >
      <SkeletonBar className="h-6 w-20" />
      <SkeletonBar className="h-6 w-16" />
      <SkeletonBar className="h-6 w-24" />
    </div>
  );
}

/** Placeholder rows matching `BoardRow` geometry on the Arrivals board. */
export function BoardRowsSkeleton({ count = 4 }: { readonly count?: number }) {
  return (
    <div
      className="mt-2 divide-y divide-board-row"
      role="status"
      aria-label="Loading checks"
      aria-busy="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={`${BOARD_ROW_GRID} rounded px-3 py-3.5`}>
          <div className="col-span-2 row-start-1 min-w-0 overflow-hidden sm:col-span-1 sm:col-start-2">
            <FlapSkeleton width={18} />
            <SkeletonBar className="mt-2 h-3.5 w-32" />
          </div>

          <div className="col-start-1 row-start-2 sm:row-start-1">
            <FlapSkeleton width={8} />
          </div>

          <div className="col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start">
            <FlapSkeleton width={5} />
          </div>

          <div className="col-start-2 row-start-3 self-center justify-self-end sm:col-start-4 sm:row-start-2 sm:justify-self-start lg:row-start-1 lg:self-start">
            <RunStripSkeleton />
          </div>

          <div className="col-start-1 row-start-3 min-w-0 sm:col-start-4 sm:row-start-1 sm:pt-2 lg:col-start-5">
            <SkeletonBar className="h-4 w-28" />
            <SkeletonBar className="mt-1.5 h-3 w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Full Arrivals board skeleton used while the session is loading. */
export function ChecksOverviewSkeleton() {
  return (
    <BoardPanel
      aria-label="Arrivals board"
      padding="board"
      className="skeleton-enter font-board text-board-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 sm:min-h-13">
        <h1 className="text-2xl leading-tight font-bold text-board-amber uppercase sm:text-[28px]">
          ARRIVALS
        </h1>
        <BoardClock />
      </div>

      <StatusBarSkeleton />

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          disabled
          placeholder="FILTER BY NAME"
          aria-label="Filter checks"
          className="w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2 text-sm text-board-ink placeholder-board-faint opacity-60 outline-none sm:max-w-sm"
        />
        <span className="ml-auto text-xs text-board-dim opacity-60">REFRESH</span>
      </div>

      <div
        aria-hidden="true"
        className={`${BOARD_ROW_GRID} mt-5 hidden border-b border-board-edge px-3 pb-2 text-xs font-medium text-board-dim sm:grid`}
      >
        <div>STATUS</div>
        <div>CHECK</div>
        <div>DUE</div>
        <div className="hidden lg:block">LAST {RUN_HISTORY_LENGTH} RUNS</div>
        <div>REMARKS</div>
      </div>

      <BoardRowsSkeleton />
    </BoardPanel>
  );
}

/** Placeholder rows matching `FlightLogRow` geometry in ping history. */
export function FlightLogRowsSkeleton({ count = 5 }: { readonly count?: number }) {
  return (
    <ul role="status" aria-label="Loading ping history" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="border-b border-board-row py-3 text-sm">
          <div className="grid grid-cols-[minmax(0,auto)_auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 px-1.5 sm:grid-cols-[144px_108px_176px_minmax(0,1fr)]">
            <SkeletonBar className="h-4 w-28" />
            <SkeletonBar className="h-4 w-16" />
            <SkeletonBar className="hidden h-4 w-24 sm:block" />
            <SkeletonBar className="ml-auto h-4 w-32 sm:ml-0 sm:w-44" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Full Flight Log skeleton matching `CheckDetailView` geometry. */
export function CheckDetailSkeleton() {
  return (
    <BoardPanel
      aria-label="Loading flight log"
      padding="board"
      className="skeleton-enter font-board text-board-ink"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <span className="inline-block text-xs text-board-dim">← ARRIVALS</span>
          <div className="mt-2.5 text-sm font-bold text-board-amber">FLIGHT LOG</div>
          <div className="mt-2.5 flex flex-wrap items-center gap-3.5">
            <FlapSkeleton width={14} />
            <FlapSkeleton width={8} />
          </div>
        </div>

        <div aria-hidden="true" className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <SkeletonBar className="h-9 w-20 rounded-lg" />
          <SkeletonBar className="h-9 w-16 rounded-lg" />
          <SkeletonBar className="h-9 w-20 rounded-lg" />
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <GateCell label="SCHEDULE" detail={<SkeletonBar className="h-3.5 w-24" />}>
          <SkeletonBar className="my-0.5 h-5 w-24" />
        </GateCell>
        <GateCell label="LAST WORD" detail={<SkeletonBar className="h-3.5 w-28" />}>
          <SkeletonBar className="my-0.5 h-5 w-20" />
        </GateCell>
        <GateCell label="NEXT DUE" detail={<SkeletonBar className="h-3.5 w-28" />}>
          <SkeletonBar className="my-0.5 h-5 w-20" />
        </GateCell>
        <GateCell label="SEND WORD TO" detail={<SkeletonBar className="h-3.5 w-24" />}>
          <SkeletonBar className="my-0.5 h-5 w-28" />
        </GateCell>
      </div>

      <div className="mt-3.5 flex items-center gap-3 rounded-md border border-board-edge px-4 py-2.5 text-sm">
        <span className="text-xs font-medium text-board-dim">PING</span>
        <SkeletonBar className="h-4 flex-1 max-w-md" />
        <SkeletonBar className="h-7 w-14 rounded-md" />
      </div>

      <div className="mt-3.5 rounded-md border border-board-edge px-4 py-2.5 text-xs font-medium text-board-dim">
        ▸ INTEGRATION SNIPPETS
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-board-edge pt-5">
        <h2 className="text-sm font-bold text-board-amber">PING HISTORY</h2>
        <div aria-hidden="true" className="flex flex-wrap items-center gap-1.5">
          <SkeletonBar className="h-7 w-12" />
          <SkeletonBar className="h-7 w-16" />
          <SkeletonBar className="h-7 w-20" />
        </div>
      </div>

      <div
        aria-hidden="true"
        className="mt-4 hidden grid-cols-[144px_108px_176px_minmax(0,1fr)] gap-x-4 border-b border-board-edge px-1.5 pb-2 text-xs font-medium text-board-dim sm:grid"
      >
        <div>TIME</div>
        <div>EVENT</div>
        <div>DURATION</div>
        <div>NOTE</div>
      </div>

      <FlightLogRowsSkeleton />
    </BoardPanel>
  );
}

/** Placeholder cards matching `ChannelCard` geometry in `ChannelsView`. */
export function ChannelCardsSkeleton({ count = 3 }: { readonly count?: number }) {
  return (
    <div
      className="mt-5 divide-y divide-board-row border-t border-board-edge"
      role="status"
      aria-label="Loading channels"
      aria-busy="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="rounded px-2 py-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <SkeletonBar className="h-5 w-36" />
                <SkeletonBar className="h-5 w-16" />
                <SkeletonBar className="h-5 w-16" />
              </div>
              <SkeletonBar className="mt-2.5 h-4 w-64 max-w-full" />
            </div>

            <div aria-hidden="true" className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
              <SkeletonBar className="h-8 w-20 rounded-lg" />
              <SkeletonBar className="h-8 w-24 rounded-lg" />
              <SkeletonBar className="h-8 w-14 rounded-lg" />
              <SkeletonBar className="h-8 w-18 rounded-lg" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Full Channels view skeleton used while the session is loading. */
export function ChannelsViewSkeleton() {
  return (
    <BoardPanel
      aria-label="Notification channels"
      padding="board"
      className="skeleton-enter font-board text-board-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 sm:min-h-13">
        <h1 className="text-2xl leading-tight font-bold text-board-amber uppercase sm:text-[28px]">
          Notification channels
        </h1>
        <SkeletonBar className="h-10 w-32 rounded-lg" />
      </div>

      <ChannelCardsSkeleton />
    </BoardPanel>
  );
}

/** Full Check form skeleton matching `CheckFormView` geometry. */
export function CheckFormSkeleton({ isEditing }: { readonly isEditing: boolean }) {
  return (
    <div
      className="skeleton-enter mx-auto max-w-4xl space-y-6"
      role="status"
      aria-label={isEditing ? "Loading check" : "Loading form"}
      aria-busy="true"
    >
      <div>
        <span className="inline-block text-xs text-board-dim">
          {isEditing ? "← FLIGHT LOG" : "← ARRIVALS"}
        </span>
        <h1 className="mt-2.5 text-2xl font-bold text-board-amber uppercase sm:text-[28px]">
          {isEditing ? "Edit check" : "Create check"}
        </h1>
        <p className="mt-1 text-xs text-board-dim uppercase">
          Schedule, grace window and alert channels
        </p>
      </div>

      <BoardPanel className="space-y-4">
        <SkeletonBar className="h-4 w-24" />
        <SkeletonBar className="h-10 w-full rounded-md" />
        <SkeletonBar className="h-20 w-full rounded-md" />
        <SkeletonBar className="h-10 w-2/3 rounded-md" />
      </BoardPanel>

      <BoardPanel className="space-y-4">
        <SkeletonBar className="h-4 w-28" />
        <SkeletonBar className="h-10 w-56 rounded-md" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SkeletonBar className="h-10 w-full rounded-md" />
          <SkeletonBar className="h-10 w-full rounded-md" />
        </div>
        <SkeletonBar className="h-36 w-full rounded-md" />
      </BoardPanel>

      <BoardPanel className="space-y-4">
        <SkeletonBar className="h-4 w-40" />
        <SkeletonBar className="h-12 w-full rounded-md" />
        <SkeletonBar className="h-12 w-full rounded-md" />
      </BoardPanel>
    </div>
  );
}
