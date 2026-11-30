import { useEffect } from "preact/hooks";

/** Keeps `document.title` in sync with the active page. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
