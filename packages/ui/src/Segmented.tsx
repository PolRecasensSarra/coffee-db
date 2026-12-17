/** A row of options where one is chosen, with the look of the theme selector. */
import type { KeyboardEvent, ReactNode } from 'react';

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, ReactNode])[];
  value: T;
  onChange: (value: T) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = options.findIndex(([option]) => option === value);
    const next = (index + step + options.length) % options.length;
    onChange(options[next]![0]);
    event.currentTarget.querySelectorAll('button')[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="inline-grid grid-flow-col gap-0.5 self-start rounded-lg bg-stone-100 p-0.5 ring-1 ring-stone-200 ring-inset"
    >
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={value === option}
          tabIndex={value === option ? 0 : -1}
          onClick={() => onChange(option)}
          className="cursor-pointer rounded-md px-3 py-1 text-sm font-medium text-stone-600 hover:text-stone-900 aria-checked:bg-white aria-checked:text-stone-900 aria-checked:shadow-xs aria-checked:ring-1 aria-checked:ring-stone-200"
        >
          {text}
        </button>
      ))}
    </div>
  );
}
