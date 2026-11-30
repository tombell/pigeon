import { useEffect, useRef, useState } from "preact/hooks";

import { Button } from "#components/Button.tsx";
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
    <Button
      variant="primary"
      size="sm"
      className="flex-none px-3"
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
    >
      {copied ? "COPIED" : label}
    </Button>
  );
}
