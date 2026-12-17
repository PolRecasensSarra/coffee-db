/** A checkbox drawn as an on/off switch. */
import { forwardRef, type InputHTMLAttributes } from 'react';

export const Switch = forwardRef<HTMLInputElement, { label: string } & InputHTMLAttributes<HTMLInputElement>>(function Switch({ label, ...props }, ref) {
  return (
    <label className="relative inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-stone-800 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
      <input ref={ref} type="checkbox" role="switch" className="peer sr-only" {...props} />
      <span
        aria-hidden="true"
        className="relative inline-flex h-5 w-9 shrink-0 rounded-full bg-stone-300 transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-on-fill after:shadow-xs peer-checked:bg-brand-700 peer-checked:after:left-[18px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-600 dark:peer-checked:bg-brand-600"
      />
      {label}
    </label>
  );
});
