/** A text field that suggests as you type: arrows move, Enter picks, Escape closes. */
import { forwardRef, useEffect, useId, useState, type ForwardedRef, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { TextField } from './basics.tsx';

const PAUSE_MS = 250;

export type ComboboxProps<T> = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'children'> & {
  label: string;
  error?: string | undefined;
  value: string;
  onChange: (text: string) => void;
  find: (text: string) => Promise<readonly T[]>;
  onPick: (item: T) => void;
  keyOf: (item: T) => string;
  children: (item: T) => ReactNode;
  /** The text of what is already picked: it is not searched again. */
  picked?: string | undefined;
  optionClassName?: string;
};

function ComboboxImpl<T>(
  { label, error, value, onChange, find, onPick, keyOf, children, picked, optionClassName = 'px-3 py-1.5 aria-selected:bg-stone-100', onBlur, onKeyDown, ...props }: ComboboxProps<T>,
  ref: ForwardedRef<HTMLInputElement>,
) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(value.trim());
  const [found, setFound] = useState<{ q: string; items: readonly T[] }>();
  const [active, setActive] = useState(0);
  const list = useId();

  useEffect(() => {
    const timer = setTimeout(() => setTyped(value.trim()), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    if (!open || typed === '' || typed === picked) return;
    let live = true;
    void find(typed).then((items) => {
      if (!live) return;
      setFound({ q: typed, items });
      setActive(0);
    });
    return () => {
      live = false;
    };
    // Only typing asks again.
  }, [typed, open]);

  // Suggestions of an older text are never shown.
  const items = open && found !== undefined && found.q === value.trim() ? found.items : [];
  const pick = (item: T) => {
    setOpen(false);
    onPick(item);
  };

  return (
    <div className="relative">
      <TextField
        ref={ref}
        label={label}
        error={error}
        role="combobox"
        autoComplete="off"
        aria-expanded={items.length > 0}
        aria-controls={list}
        aria-activedescendant={items[active] === undefined ? undefined : `${list}-${active}`}
        value={value}
        onChange={(event) => {
          setOpen(true);
          onChange(event.target.value);
        }}
        onBlur={(event) => {
          setOpen(false);
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === 'Escape') setOpen(false);
          if (items.length === 0) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((now) => (now + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
          }
          const item = items[active];
          if (event.key === 'Enter' && item !== undefined) {
            event.preventDefault();
            pick(item);
          }
        }}
        {...props}
      />
      <ul
        id={list}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={items.length === 0}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-lg border border-stone-200 bg-white text-sm shadow-lg"
      >
        {items.map((item, n) => (
          <li
            key={keyOf(item)}
            id={`${list}-${n}`}
            role="option"
            aria-selected={n === active}
            className={`cursor-pointer hover:bg-stone-50 ${optionClassName}`}
            // Before the field's blur closes the list.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick(item)}
          >
            {children(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export const Combobox = forwardRef(ComboboxImpl) as <T>(props: ComboboxProps<T> & { ref?: Ref<HTMLInputElement> }) => ReactNode;
