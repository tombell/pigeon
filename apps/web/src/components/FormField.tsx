import type { ComponentChildren } from "preact";

export const FIELD_LABEL_CLASS = "block text-xs tracking-[0.2em] text-board-dim uppercase";

export const FIELD_INPUT_CLASS =
  "w-full rounded-md border border-board-edge bg-transparent px-3.5 py-2.5 text-sm text-board-ink placeholder-board-faint outline-none focus:border-board-amber";

export const FIELD_SELECT_CLASS =
  "rounded-md border border-board-edge bg-board px-3.5 py-2 text-sm text-board-ink outline-none focus:border-board-amber";

/** Labelled form field wrapper with optional required marker, hint, help text, and error. */
export function FormField({
  label,
  htmlFor,
  required = false,
  hint,
  helpText,
  error,
  children,
}: {
  readonly label: string;
  readonly htmlFor?: string;
  readonly required?: boolean;
  readonly hint?: string;
  readonly helpText?: ComponentChildren;
  readonly error?: string;
  readonly children: ComponentChildren;
}) {
  const labelContent = (
    <>
      {label}
      {required && (
        <>
          {" "}
          <span className="text-board-red">*</span>
        </>
      )}
      {hint && (
        <>
          {" "}
          <span className="text-board-faint">({hint})</span>
        </>
      )}
    </>
  );

  return (
    <div>
      {htmlFor ? (
        <label htmlFor={htmlFor} className={FIELD_LABEL_CLASS}>
          {labelContent}
        </label>
      ) : (
        <span className={FIELD_LABEL_CLASS}>{labelContent}</span>
      )}
      <div className="mt-2">{children}</div>
      {helpText && <p className="mt-2 text-xs text-board-faint">{helpText}</p>}
      {error && <p className="mt-1.5 text-sm text-board-red">{error}</p>}
    </div>
  );
}
