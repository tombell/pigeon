import { useEffect, useRef, useState } from "preact/hooks";

import { toTileText } from "#lib/board.ts";

const FLAP_CHARS = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-";
const FLAP_INTERVAL_MS = 55;

const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

function FlapTile({ char, index }: { readonly char: string; readonly index: number }) {
  const [shown, setShown] = useState(char);
  const [flipping, setFlipping] = useState(false);
  const prevCharRef = useRef(char);

  const reducedMotion = prefersReducedMotion();

  useEffect(() => {
    if (char === prevCharRef.current) {
      return;
    }
    prevCharRef.current = char;

    if (reducedMotion) {
      setShown(char);
      return;
    }

    // Cycle through a few random characters before settling, staggered left to right.
    const steps = char === " " ? 1 : 3 + Math.floor(Math.random() * 5) + index;
    let step = 0;
    let timer: number;
    let rafId: number | null = null;

    const tick = () => {
      step += 1;
      setFlipping(false);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setFlipping(true);
      });
      if (step >= steps) {
        setShown(char);
        return;
      }
      setShown(FLAP_CHARS[Math.floor(Math.random() * FLAP_CHARS.length)] ?? " ");
      timer = window.setTimeout(tick, FLAP_INTERVAL_MS);
    };

    timer = window.setTimeout(tick, 40 + Math.random() * 120);
    return () => {
      window.clearTimeout(timer);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [char, index, reducedMotion]);

  return (
    <span className="flap-tile" data-flipping={flipping} onAnimationEnd={() => setFlipping(false)}>
      {reducedMotion ? char : shown}
    </span>
  );
}

/**
 * A fixed-width row of split-flap tiles that flips to new text when it changes.
 */
export function SplitFlap({
  text,
  width,
  className = "",
}: {
  readonly text: string;
  readonly width: number;
  readonly className?: string;
}) {
  const chars = toTileText(text, width).split("");
  return (
    <span className={`flap-row inline-flex gap-0.5 ${className}`} role="img" aria-label={text}>
      {chars.map((char, index) => (
        // Tiles are positional: the tile at each index flips in place.
        <FlapTile key={index} char={char} index={index} />
      ))}
    </span>
  );
}
