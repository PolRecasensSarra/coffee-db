/** A list typed as tags and held as comma separated text. Enter or a comma adds one. */
import { useId, useState } from 'react';
import { Glyph } from './glyph.tsx';

const split = (text: string) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');

export function TagInput({
  label,
  value,
  onChange,
  placeholder,
  error,
  readOnly = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  error?: string | undefined;
  readOnly?: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState('');
  const tags = split(value);
  const add = (text: string) => {
    const more = split(text);
    if (more.length > 0) onChange([...tags, ...more].join(', '));
  };
  const commit = () => {
    add(draft);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-stone-700">
        {label}
      </label>
      <div
        className={`flex min-h-[38px] flex-wrap items-center gap-1.5 rounded-lg border bg-white px-2 py-1.5 shadow-xs focus-within:border-brand-600 focus-within:outline-2 focus-within:outline-brand-200 has-[input:disabled]:bg-stone-100 ${error === undefined ? 'border-stone-300' : 'border-red-600'}`}
      >
        {tags.map((tag, i) => (
          <span key={`${i}-${tag}`} className="inline-flex max-w-full items-center gap-1 rounded-md bg-stone-100 px-2 py-0.5 text-sm break-all text-stone-800 ring-1 ring-stone-200 ring-inset">
            {tag}
            {readOnly ? null : (
              <button
                type="button"
                aria-label={`Remove ${tag}`}
                className="cursor-pointer text-stone-500 hover:text-stone-900 disabled:cursor-not-allowed"
                onClick={() => onChange(tags.filter((_, at) => at !== i).join(', '))}
              >
                <Glyph name="x" className="size-3" />
              </button>
            )}
          </span>
        ))}
        <input
          id={id}
          className="min-w-24 flex-1 bg-transparent px-1 text-sm text-stone-900 outline-none! placeholder:text-stone-400"
          placeholder={placeholder}
          value={draft}
          readOnly={readOnly}
          {...(error === undefined ? {} : { 'aria-invalid': true, 'aria-describedby': `${id}-error` })}
          onChange={(event) => {
            const parts = event.target.value.split(',');
            const rest = parts.pop() ?? '';
            add(parts.join(','));
            setDraft(rest);
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text');
            if (readOnly || !pasted.includes(',')) return;
            event.preventDefault();
            add(`${draft}${pasted}`);
            setDraft('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            } else if (event.key === 'Backspace' && draft === '' && !readOnly && tags.length > 0) {
              onChange(tags.slice(0, -1).join(', '));
            }
          }}
          // What is still being typed counts too.
          onBlur={commit}
        />
      </div>
      {error === undefined ? null : (
        <span id={`${id}-error`} className="text-xs font-medium text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
    </div>
  );
}
