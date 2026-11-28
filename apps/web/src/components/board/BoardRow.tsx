import {
  BOARD_STATUS_LABELS,
  BOARD_STATUS_TEXT,
  buildBoardRemark,
  formatDueClock,
} from "../../lib/board.ts";
import { formatScheduleSummary } from "../../lib/format.ts";
import { paths } from "../../lib/router.ts";
import type { Check, RunHistoryEntry } from "../../lib/schemas.ts";
import { SplitFlap } from "../SplitFlap.tsx";
import { RunStrip } from "./RunStrip.tsx";

const NAME_TILES = 18;

/** Column layout shared by board rows and the board header. */
export const BOARD_ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 sm:grid-cols-[110px_minmax(0,1fr)_68px_minmax(160px,0.8fr)] sm:items-center sm:gap-x-4 lg:grid-cols-[110px_minmax(0,1fr)_68px_112px_minmax(160px,0.8fr)]";

/** One check on the arrivals board; links to its flight log. */
export function BoardRow({
  check,
  runs,
  now,
}: {
  readonly check: Check;
  readonly runs: ReadonlyArray<RunHistoryEntry>;
  readonly now: Date;
}) {
  const detailPath = paths.checkDetail(check.id);
  const remark = buildBoardRemark(check, now);
  const tags = check.tags.map((tag) => `#${tag}`).join(" ");

  return (
    <a
      href={detailPath}
      className={`${BOARD_ROW_GRID} rounded px-2 py-2.5 transition hover:bg-board-hover focus-visible:bg-board-selected focus-visible:outline-none`}
    >
      <div className="col-span-2 row-start-1 min-w-0 overflow-hidden sm:col-span-1 sm:col-start-2">
        <SplitFlap text={check.name} width={NAME_TILES} className="text-board-ink" />
        <div className="mt-1 truncate text-[10.5px] tracking-wide text-board-dim">
          {formatScheduleSummary(check.schedule)}
          {tags && ` · ${tags}`}
        </div>
      </div>

      <div className="col-start-1 row-start-2 sm:row-start-1">
        <SplitFlap
          text={BOARD_STATUS_LABELS[check.status]}
          width={8}
          className={BOARD_STATUS_TEXT[check.status]}
        />
      </div>

      <div className="col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start">
        <SplitFlap text={formatDueClock(check)} width={5} className="text-board-amber" />
      </div>

      <div className="col-start-2 row-start-3 self-center justify-self-end sm:col-start-4 sm:row-start-2 sm:justify-self-start lg:row-start-1">
        <RunStrip runs={runs} />
      </div>

      <div className="col-start-1 row-start-3 min-w-0 text-[11.5px] leading-snug tracking-wide text-board-ink sm:col-start-4 sm:row-start-1 lg:col-start-5">
        <div className="truncate">{remark.text}</div>
        {remark.detail && (
          <div className="truncate text-[10.5px] text-board-dim">{remark.detail}</div>
        )}
      </div>
    </a>
  );
}
