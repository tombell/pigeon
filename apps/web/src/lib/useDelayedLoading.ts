import { useEffect, useState } from "preact/hooks";

const DEFAULT_DELAY_MS = 150;

/**
 * Delays showing a loading skeleton so fast responses paint directly without a flash.
 * Once `loading` turns false, immediately returns false.
 */
export const useDelayedLoading = (loading: boolean, delayMs = DEFAULT_DELAY_MS): boolean => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!loading) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [loading, delayMs]);

  return loading && visible;
};
