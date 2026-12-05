import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

// Stateless building blocks shared by every page. Each returns a builder, so callers chain
// attributes, handlers and children onto it as usual.

export type ButtonVariant = "primary" | "secondary" | "accent" | "danger" | "danger-solid";
export type ButtonSize = "sm" | "md" | "nav";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "btn-primary font-bold",
  secondary: "btn-secondary font-semibold",
  accent: "btn-accent font-semibold",
  danger: "btn-danger font-semibold",
  "danger-solid": "btn-danger-solid font-bold",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "rounded-md px-3.5 py-1.5 text-xs uppercase",
  md: "rounded-md px-4 py-2 text-xs uppercase",
  nav: "rounded-lg px-4 py-2 text-sm font-semibold",
};

export interface ButtonOptions {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
}

/** Shared beveled keycap button classes for `<button>` and `<a>` elements. */
export const buttonClassName = ({
  variant = "secondary",
  size = "sm",
  className = "",
}: ButtonOptions = {}): string =>
  `${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} disabled:opacity-50 ${className}`.trim();

/** A keycap `<button>`; `type` defaults to `button` so it never submits a form by accident. */
export const Button = <M>(
  h: Html.H<M>,
  options: ButtonOptions & { readonly type?: "button" | "submit" } = {},
) => h.button.attr("type", options.type ?? "button").class(buttonClassName(options));

/** A link drawn as a keycap button. */
export const ButtonLink = <M>(h: Html.H<M>, href: string, options: ButtonOptions = {}) =>
  h.a.attr("href", href).class(buttonClassName(options));

export const BOARD_PANEL_CLASS =
  "rounded-xl border border-board-edge bg-board shadow-[inset_0_1px_0_rgb(255_255_255/0.04)]";

const PADDING_CLASSES = {
  default: "p-5 sm:p-6",
  board: "p-5 sm:p-7",
  dialog: "p-7 sm:p-8",
} as const;

export type BoardPanelPadding = keyof typeof PADDING_CLASSES;

export const boardPanelClassName = (
  padding: BoardPanelPadding = "default",
  className = "",
): string => `${BOARD_PANEL_CLASS} ${PADDING_CLASSES[padding]} ${className}`.trim();

/** Dark departures-board card surface shared across pages and form sections. */
export const BoardPanel = <M>(
  h: Html.H<M>,
  options: { readonly padding?: BoardPanelPadding; readonly className?: string } = {},
) => h.section.class(boardPanelClassName(options.padding, options.className));

/** A red banner for a failed load or save, with an optional Retry button. */
export const ErrorBanner = <M>(
  h: Html.H<M>,
  options: { readonly message: string; readonly onRetry?: M; readonly retryLabel?: string },
) =>
  h.div
    .class(
      "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-board-red/30 bg-board-red/10 px-4 py-3.5 text-sm text-board-red",
    )
    .children(
      h.span(options.message),
      options.onRetry !== undefined &&
        Button(h, { variant: "danger", size: "sm" })
          .on("click", options.onRetry)
          .children(options.retryLabel ?? "Retry"),
    );

export const FIELD_LABEL_CLASS = "block text-xs font-medium text-board-dim uppercase";

export const FIELD_INPUT_CLASS =
  "w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2.5 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber";

export const FIELD_SELECT_CLASS =
  "rounded-md border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink outline-none focus:border-board-amber";

/** Labelled form field wrapper with optional required marker, hint, help text, and error. */
export const FormField = <M, C extends View.Children<M>, HC extends View.Children<M> = []>(
  h: Html.H<M>,
  options: {
    readonly label: string;
    readonly htmlFor?: string;
    readonly required?: boolean;
    readonly hint?: string;
    readonly helpText?: HC;
    readonly error?: string | undefined;
    readonly children: C;
  },
) => {
  const labelContent = [
    options.label,
    options.required === true && " ",
    options.required === true && h.span.class("text-board-red").children("*"),
    options.hint !== undefined && " ",
    options.hint !== undefined && h.span.class("text-board-faint").children(`(${options.hint})`),
  ];
  return h.div(
    options.htmlFor === undefined
      ? h.span.class(FIELD_LABEL_CLASS).children(labelContent)
      : h.label.attr("for", options.htmlFor).class(FIELD_LABEL_CLASS).children(labelContent),
    h.div.class("mt-2").children(options.children),
    options.helpText !== undefined &&
      h.p.class("mt-2 text-xs text-board-faint").children(options.helpText),
    options.error !== undefined &&
      options.error !== "" &&
      h.p.class("mt-1.5 text-sm text-board-red").children(options.error),
  );
};

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

/** Two- or multi-way segmented toggle used for schedule type and channel type selectors. */
export const SegmentedControl = <M, T extends string>(
  h: Html.H<M>,
  options: {
    readonly options: ReadonlyArray<SegmentedOption<T>>;
    readonly value: T;
    readonly onSelect: (value: T) => M;
  },
) =>
  h.div.class("inline-flex rounded-md border border-board-edge bg-board p-0.5").children(
    options.options.map((option) => {
      const active = option.value === options.value;
      return h.button
        .key(option.value)
        .attr("type", "button")
        .attr("aria-pressed", active ? "true" : "false")
        .class(
          "rounded px-3.5 py-1.5 text-xs uppercase transition",
          active ? "bg-board-amber font-bold text-board" : "text-board-dim hover:text-board-ink",
        )
        .on("click", options.onSelect(option.value))
        .children(option.label);
    }),
  );
