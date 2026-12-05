import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

/** Labelled info box in the flight log header (schedule, last word, next due…). */
export const GateCell = <M, C extends View.Children<M>, D extends View.Children<M> = []>(
  h: Html.H<M>,
  options: { readonly label: string; readonly children: C; readonly detail?: D },
) =>
  h.div
    .class("min-w-0 rounded-md border border-board-edge px-4 py-3")
    .children(
      h.div.class("text-xs font-medium text-board-dim").children(options.label),
      h.div.class("mt-1.5 truncate text-base text-board-ink").children(options.children),
      options.detail !== undefined &&
        options.detail.length > 0 &&
        h.div.class("mt-1 truncate text-xs text-board-dim").children(options.detail),
    );
