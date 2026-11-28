import { useState } from "preact/hooks";

import { copyTextToClipboard } from "../lib/format.ts";

/** Amber copy-to-clipboard button that briefly confirms with COPIED. */
export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyTextToClipboard(text).then((ok) => {
          if (ok) {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }
        });
      }}
      className="flex-none rounded bg-board-amber px-2.5 py-1 text-[10.5px] font-bold tracking-[0.16em] text-board"
    >
      {copied ? "COPIED" : label}
    </button>
  );
}
