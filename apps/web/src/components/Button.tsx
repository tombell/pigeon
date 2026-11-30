import type { ButtonHTMLAttributes, ComponentChildren } from "preact";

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
  sm: "rounded-md px-3.5 py-1.5 text-xs tracking-[0.16em] uppercase",
  md: "rounded-md px-4 py-2 text-xs tracking-[0.16em] uppercase",
  nav: "rounded-lg px-4 py-2 text-sm font-semibold",
};

/** Shared beveled keycap button classes for `<button>` and `<a>` elements. */
export const buttonClassName = ({
  variant = "secondary",
  size = "sm",
  className = "",
}: {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
}): string =>
  `${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} disabled:opacity-50 ${className}`.trim();

export function Button({
  variant = "secondary",
  size = "sm",
  type = "button",
  className = "",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "size" | "type"> & {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly type?: "button" | "submit";
  readonly className?: string;
}) {
  const classes = buttonClassName({ variant, size, className });
  return type === "submit" ? (
    <button type="submit" className={classes} {...props} />
  ) : (
    <button type="button" className={classes} {...props} />
  );
}

export function ButtonLink({
  href,
  variant = "secondary",
  size = "sm",
  className = "",
  children,
}: {
  readonly href: string;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
  readonly children: ComponentChildren;
}) {
  return (
    <a href={href} className={buttonClassName({ variant, size, className })}>
      {children}
    </a>
  );
}
