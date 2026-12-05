import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";

import { Button } from "./ui.ts";

type DialogParts<M> = Parameters<Parameters<typeof Dialog<M>>[1]["view"]>[0];

/**
 * Overlay dialog on the kit `Dialog`, which handles focus, Escape and presses outside. Both ask
 * to close with `onClose`, refused while `busy`. The popup sits in the top layer, so it can host
 * its own `<form>` even when opened from inside another form.
 */
export const Modal = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly busy: boolean;
    readonly className: string;
    readonly onClose: M;
    readonly content: (dialog: DialogParts<M>) => C;
  },
) =>
  Dialog(h, {
    key: options.key,
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => (options.busy ? undefined : options.onClose),
      Settled: () => undefined,
    },
    view: (dialog) =>
      dialog.portal(h.div)?.children(
        dialog
          .viewport(h.div)
          .class("fixed inset-0 z-50 flex overflow-y-auto bg-board-deep/80 p-4 backdrop-blur-xs")
          .children(
            dialog
              .popup(h.div)
              .class(
                "m-auto w-full rounded-xl border border-board-edge bg-board font-board shadow-2xl",
                options.className,
              )
              .children(options.content(dialog)),
          ),
      ) ??
      // A closed dialog leaves an empty, hidden placeholder: keep it out of `space-y` stacks.
      h.div.class("hidden"),
  });

/** Asks before something destructive, such as deleting a check. */
export const ConfirmDialog = <M>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly open: boolean;
    readonly title: string;
    readonly description: string;
    readonly confirmLabel: string;
    readonly busy: boolean;
    readonly onCancel: M;
    readonly onConfirm: M;
  },
) =>
  Modal(h, {
    key: options.key,
    open: options.open,
    busy: options.busy,
    className: "max-w-lg p-6",
    onClose: options.onCancel,
    content: (dialog) => [
      dialog
        .title(h.h2)
        .class("text-sm font-bold text-board-amber uppercase")
        .children(options.title),
      h.p.class("mt-3 text-sm leading-6 text-board-ink").children(options.description),
      h.div.class("mt-6 flex items-center justify-end gap-3").children(
        Button(h, { variant: "secondary", size: "md" })
          .disabled(options.busy)
          .on("click", options.onCancel)
          .children("Cancel"),
        Button(h, { variant: "danger-solid", size: "md" })
          .disabled(options.busy)
          .on("click", options.onConfirm)
          .children(options.busy ? "Deleting…" : options.confirmLabel),
      ),
    ],
  });
