/** The theme selector at the foot of the menu (block 22b). */
import { useId, type KeyboardEvent } from 'react';
import { Icon } from './icons.tsx';
import { useTheme } from './theme.ts';

const MODES = [
  ['system', 'System', 'monitor'],
  ['light', 'Light', 'sun'],
  ['dark', 'Dark', 'moon'],
] as const;

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function ThemeSwitch() {
  const [choice, setChoice] = useTheme();
  const labelId = useId();

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEP[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const index = MODES.findIndex(([value]) => value === choice);
    const next = (index + step + MODES.length) % MODES.length;
    setChoice(MODES[next]![0]);
    event.currentTarget.querySelectorAll('button')[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="text-xs text-stone-500">
        Theme
      </span>
      <div role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown} className="grid grid-cols-3 gap-0.5 rounded-lg bg-stone-100 p-0.5 ring-1 ring-stone-200 ring-inset">
        {MODES.map(([value, label, icon]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={choice === value}
            tabIndex={choice === value ? 0 : -1}
            onClick={() => setChoice(value)}
            className="flex cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-stone-600 hover:text-stone-900 aria-checked:bg-white aria-checked:text-stone-900 aria-checked:shadow-xs aria-checked:ring-1 aria-checked:ring-stone-200"
          >
            <Icon name={icon} className="size-3.5 shrink-0" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
