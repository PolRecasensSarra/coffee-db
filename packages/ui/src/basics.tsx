/** Plain controls. Text is always rendered by React, so it is never read as HTML. */
import { forwardRef, useId } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger';

const BUTTON: Record<ButtonVariant, string> = {
  primary: 'bg-stone-900 text-white border-stone-900 hover:bg-stone-700',
  secondary: 'bg-white text-stone-900 border-stone-300 hover:bg-stone-100',
  danger: 'bg-red-700 text-white border-red-700 hover:bg-red-800',
};

export function Button({ variant = 'secondary', className = '', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`rounded border px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${BUTTON[variant]} ${className}`}
      {...props}
    />
  );
}

const CONTROL = 'w-full rounded border border-stone-300 bg-white px-2 py-1 text-sm aria-[invalid=true]:border-red-600 read-only:bg-stone-100';

interface FieldProps {
  label: string;
  error?: string | undefined;
}

function Field({ id, label, error, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-stone-600">
        {label}
      </label>
      {children}
      {error === undefined ? null : (
        <span id={`${id}-error`} className="text-xs text-red-700">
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
    <label className="inline-flex items-center gap-1.5 text-sm">
      <input ref={ref} type="checkbox" {...props} />
      {label}
    </label>
  );
});

export type Tone = 'neutral' | 'green' | 'amber' | 'red';

const TONE: Record<Tone, string> = {
  neutral: 'bg-stone-200 text-stone-800',
  green: 'bg-green-100 text-green-900',
  amber: 'bg-amber-100 text-amber-900',
  red: 'bg-red-100 text-red-900',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>{children}</span>;
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error'; children: ReactNode }) {
  const colour = kind === 'error' ? 'border-red-300 bg-red-50 text-red-900' : 'border-stone-300 bg-stone-50 text-stone-800';
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded border px-3 py-2 text-sm ${colour}`}>
      {children}
    </div>
  );
}
