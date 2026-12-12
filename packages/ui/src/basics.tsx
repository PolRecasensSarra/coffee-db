/** Plain controls. Text is always rendered by React, so it is never read as HTML. */
import { forwardRef, useId } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'success' | 'dangerOutline' | 'ghost';

const BUTTON: Record<ButtonVariant, string> = {
  primary: 'bg-brand-700 text-on-fill border-brand-700 hover:bg-brand-800 shadow-xs dark:bg-brand-600 dark:border-brand-600 dark:hover:bg-brand-500',
  secondary: 'bg-white text-stone-900 border-stone-300 hover:bg-stone-50 hover:border-stone-400 shadow-xs',
  danger: 'bg-red-700 text-on-fill border-red-700 hover:bg-red-800 shadow-xs',
  success: 'bg-emerald-700 text-on-fill border-emerald-700 hover:bg-emerald-800 shadow-xs',
  dangerOutline: 'bg-white text-red-700 border-red-300 hover:bg-red-50 hover:border-red-400 shadow-xs dark:text-red-400',
  ghost: 'bg-transparent text-stone-700 border-transparent hover:bg-stone-100',
};

export function Button({ variant = 'secondary', className = '', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${BUTTON[variant]} ${className}`}
      {...props}
    />
  );
}

const CONTROL =
  'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 shadow-xs placeholder:text-stone-400 focus:border-brand-600 focus:outline-2 focus:outline-offset-0 focus:outline-brand-200 aria-[invalid=true]:border-red-600 [&[readonly]]:bg-stone-100 [&[readonly]]:text-stone-600 disabled:bg-stone-100 disabled:text-stone-500';

interface FieldProps {
  label: string;
  error?: string | undefined;
}

function Field({ id, label, error, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-stone-700">
        {label}
      </label>
      {children}
      {error === undefined ? null : (
        <span id={`${id}-error`} className="text-xs font-medium text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
    </div>
  );
}

const described = (id: string, error: string | undefined) =>
  error === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': `${id}-error` };

export const TextField = forwardRef<HTMLInputElement, FieldProps & InputHTMLAttributes<HTMLInputElement>>(function TextField(
  { label, error, ...props },
  ref,
) {
  const id = useId();
  return (
    <Field id={id} label={label} error={error}>
      <input ref={ref} id={id} className={CONTROL} {...described(id, error)} {...props} />
    </Field>
  );
});

export const TextArea = forwardRef<HTMLTextAreaElement, FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { label, error, ...props },
  ref,
) {
  const id = useId();
  return (
    <Field id={id} label={label} error={error}>
      <textarea ref={ref} id={id} rows={3} className={CONTROL} {...described(id, error)} {...props} />
    </Field>
  );
});

export interface Option {
  value: string;
  label: string;
}

export const Select = forwardRef<HTMLSelectElement, FieldProps & { options: readonly Option[]; empty?: string } & SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ label, error, options, empty, ...props }, ref) {
    const id = useId();
    return (
      <Field id={id} label={label} error={error}>
        <select ref={ref} id={id} className={CONTROL} {...described(id, error)} {...props}>
          {empty === undefined ? null : <option value="">{empty}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
    );
  },
);

export const Checkbox = forwardRef<HTMLInputElement, { label: string } & InputHTMLAttributes<HTMLInputElement>>(function Checkbox(
  { label, ...props },
  ref,
) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-stone-800">
      <input ref={ref} type="checkbox" {...props} />
      {label}
    </label>
  );
});

export type Tone = 'neutral' | 'green' | 'amber' | 'red' | 'blue' | 'orange' | 'brand';

const TONE: Record<Tone, string> = {
  neutral: 'bg-stone-100 text-stone-700 ring-stone-300',
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:text-emerald-400',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200 dark:text-amber-400',
  red: 'bg-red-50 text-red-800 ring-red-200 dark:text-red-400',
  blue: 'bg-blue-50 text-blue-800 ring-blue-200 dark:text-blue-400',
  orange: 'bg-orange-50 text-orange-800 ring-orange-200 dark:text-orange-400',
  brand: 'bg-brand-700 text-on-fill ring-brand-700 dark:bg-brand-600 dark:ring-brand-600',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset ${TONE[tone]}`}>{children}</span>;
}

export type NoticeKind = 'info' | 'error' | 'warning' | 'success';

const NOTICE: Record<NoticeKind, { colour: string; icon: string }> = {
  info: { colour: 'border-stone-200 bg-white text-stone-800', icon: 'M12 16v-4M12 8h.01' },
  error: { colour: 'border-red-200 bg-red-50 text-red-900 dark:text-red-400', icon: 'M15 9l-6 6M9 9l6 6' },
  warning: { colour: 'border-amber-200 bg-amber-50 text-amber-900 dark:text-amber-400', icon: 'M12 8v4M12 16h.01' },
  success: { colour: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:text-emerald-400', icon: 'M8 12l3 3 5-6' },
};

/** A message in the page. Errors are alerts; the rest are polite status messages. */
export function Notice({ kind = 'info', children }: { kind?: NoticeKind; children: ReactNode }) {
  const { colour, icon } = NOTICE[kind];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm shadow-xs ${colour}`}>
      <svg className="mt-px size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d={icon} />
      </svg>
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
}

/** A white box that groups one thing on a screen, with an optional title and actions. */
export function Section({ title, actions, className = '', children }: { title?: string; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`flex min-w-0 flex-col gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs ${className}`}>
      {title === undefined && actions === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {title === undefined ? null : <h3 className="text-base font-semibold text-stone-900">{title}</h3>}
          {actions === undefined ? null : <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** The top of a screen: its name, one line on what it is for, and its main actions. */
export function PageHeader({ title, description, badges, actions }: { title: ReactNode; description?: ReactNode; badges?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-2xl font-bold tracking-tight break-words text-stone-900">{title}</h2>
          {badges}
        </div>
        {description === undefined ? null : <p className="text-sm text-stone-600">{description}</p>}
      </div>
      {actions === undefined ? null : <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** What a list says when it has nothing, or while it loads. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-stone-300 bg-white/60 px-4 py-8 text-center text-sm text-stone-600">{children}</p>;
}
