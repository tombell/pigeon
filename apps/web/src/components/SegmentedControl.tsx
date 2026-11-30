export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

/** Two- or multi-way segmented toggle used for schedule type and channel type selectors. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = "",
}: {
  readonly options: ReadonlyArray<SegmentedOption<T>>;
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly className?: string;
}) {
  return (
    <div
      className={`inline-flex rounded-md border border-board-edge bg-board p-0.5 ${className}`.trim()}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`rounded px-3.5 py-1.5 text-xs tracking-[0.16em] uppercase transition ${
              active ? "bg-board-amber font-bold text-board" : "text-board-dim hover:text-board-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
