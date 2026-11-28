import { useEffect, useState } from "preact/hooks";

import { pad2 } from "../../lib/format.ts";

/** Ticking local-time clock in the board header. */
export function BoardClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <div className="text-right">
      <div className="text-[10px] tracking-[0.2em] text-board-dim">LOCAL TIME</div>
      <time className="text-xl font-bold tracking-wider text-board-ink tabular-nums sm:text-2xl">
        {pad2(now.getHours())}:{pad2(now.getMinutes())}:{pad2(now.getSeconds())}
      </time>
    </div>
  );
}
