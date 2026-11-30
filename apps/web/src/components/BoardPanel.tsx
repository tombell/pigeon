import type { ComponentChildren } from "preact";

export const BOARD_PANEL_CLASS =
  "rounded-xl border border-board-edge bg-board shadow-[inset_0_1px_0_rgb(255_255_255/0.04)]";

const PADDING_CLASSES = {
  default: "p-5 sm:p-6",
  board: "p-5 sm:p-7",
  dialog: "p-7 sm:p-8",
} as const;

export type BoardPanelPadding = keyof typeof PADDING_CLASSES;

/** Dark departures-board card surface shared across views and form sections. */
export function BoardPanel({
  as = "section",
  padding = "default",
  className = "",
  "aria-label": ariaLabel,
  children,
}: {
  readonly as?: "section" | "article" | "div";
  readonly padding?: BoardPanelPadding;
  readonly className?: string;
  readonly "aria-label"?: string;
  readonly children: ComponentChildren;
}) {
  const Tag = as;
  return (
    <Tag
      aria-label={ariaLabel}
      className={`${BOARD_PANEL_CLASS} ${PADDING_CLASSES[padding]} ${className}`.trim()}
    >
      {children}
    </Tag>
  );
}
