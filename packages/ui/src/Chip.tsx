/** A checkbox drawn as a pill that a click turns on and off. */
import { forwardRef, type InputHTMLAttributes } from 'react';
import { Glyph } from './glyph.tsx';

export const Chip = forwardRef<HTMLInputElement, { label: string } & InputHTMLAttributes<HTMLInputElement>>(function Chip({ label, ...props }, ref) {
  return (
    <label className="relative inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-3 py-1 text-sm font-medium text-stone-700 ring-1 ring-stone-300 ring-inset hover:bg-stone-50 has-[:checked]:bg-brand-100 has-[:checked]:text-brand-800 has-[:checked]:ring-brand-300 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600 dark:has-[:checked]:text-brand-400">
      <input ref={ref} type="checkbox" className="peer sr-only" {...props} />
      <span className="hidden peer-checked:contents">
        <Glyph name="check" className="size-3.5" />
      </span>
      {label}
    </label>
  );
});
