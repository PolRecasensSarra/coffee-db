/** A text field that finds a roaster as you type and picks one of the suggestions. */
import type { RoasterListItem } from '@coffee-db/data';
import { TextField } from '@coffee-db/ui';
import { useEffect, useId, useState } from 'react';
import { useDebounced } from './debounce.ts';
import { usePanel } from './panel.ts';

export interface PickedRoaster {
  id: string;
  name: string;
}

export function RoasterPicker({ label, value, onChange }: { label: string; value: PickedRoaster | undefined; onChange: (roaster: PickedRoaster | undefined) => void }) {
  const { client, handle } = usePanel();
  const [text, setText] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<{ q: string; items: RoasterListItem[] }>();
  const [active, setActive] = useState(0);
  const list = useId();
  useEffect(() => setText(value?.name ?? ''), [value?.id, value?.name]);
  const typed = useDebounced(text).trim();
  useEffect(() => {
    if (!open || typed === '' || typed === value?.name) return;
    let live = true;
    client.searchRoasters(typed).then(
      ({ items }) => {
        if (!live) return;
        setFound({ q: typed, items: items.slice(0, 8) });
        setActive(0);
      },
      (error: unknown) => {
        if (live) handle(error);
      },
    );
    return () => {
      live = false;
    };
    // Only typing asks again.
  }, [typed, open]);
  // Suggestions of an older text are never shown.
  const items = open && found !== undefined && found.q === text.trim() ? found.items : [];
  const pick = (roaster: RoasterListItem) => {
    setText(roaster.name);
    setOpen(false);
    onChange({ id: roaster.id, name: roaster.name });
  };
  return (
    <div className="relative">
      <TextField
        label={label}
        role="combobox"
        autoComplete="off"
        aria-expanded={items.length > 0}
        aria-controls={list}
        aria-activedescendant={items[active] === undefined ? undefined : `${list}-${active}`}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          if (event.target.value === '' && value !== undefined) onChange(undefined);
        }}
        onBlur={() => {
          setOpen(false);
          setText(value?.name ?? '');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (items.length === 0) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((now) => (now + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
          }
          const roaster = items[active];
          if (event.key === 'Enter' && roaster !== undefined) {
            event.preventDefault();
            pick(roaster);
          }
        }}
      />
      <ul
        id={list}
        role="listbox"
        aria-label={`${label} suggestions`}
        hidden={items.length === 0}
        className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-stone-200 bg-white py-1 text-sm shadow-lg"
      >
        {items.map((roaster, n) => (
          <li
            key={roaster.id}
            id={`${list}-${n}`}
            role="option"
            aria-selected={n === active}
            className="cursor-pointer px-3 py-1.5 hover:bg-stone-50 aria-selected:bg-stone-100"
            // Before the field's blur closes the list.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick(roaster)}
          >
            {roaster.name}
          </li>
        ))}
      </ul>
    </div>
  );
}
