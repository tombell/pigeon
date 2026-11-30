import { useEffect, useRef, useState } from "preact/hooks";

import { copyTextToClipboard } from "#lib/format.ts";

/** Amber copy-to-clipboard button that briefly confirms with COPIED. */
export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return (
    <button
      type="button"
      onClick={() => {
        void copyTextToClipboard(text).then((ok) => {
          if (!ok || !mountedRef.current) {
            return;
          }
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
          }
          setCopied(true);
          timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            setCopied(false);
          }, 1500);
        });
      }}
      className="flex-none rounded bg-board-amber px-3 py-1.5 text-xs font-bold tracking-[0.16em] text-board transition hover:brightness-110"
    >
      {copied ? "COPIED" : label}
    </button>
  );
}
