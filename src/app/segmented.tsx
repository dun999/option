import type { CSSProperties, ReactNode } from "react";

type Option<T> = {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Extra class while this option is selected, such as a direction color. */
  tone?: string;
};

/** One choice from a few equal options, with a thumb that slides between them. */
export function Segmented<T extends string | number | boolean>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const position = {
    "--count": options.length,
    "--index": options.findIndex((option) => option.value === value),
  } as CSSProperties;
  return (
    <div
      role="group"
      aria-label={label}
      className={`segmented ${className}`}
      style={position}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            type="button"
            key={String(option.value)}
            aria-pressed={selected}
            disabled={option.disabled}
            className={selected ? option.tone : undefined}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
