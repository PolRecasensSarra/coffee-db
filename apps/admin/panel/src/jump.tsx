/** Ctrl+K: jump to any coffee, roaster or user (block A14). */
import type { CoffeeListItem, RoasterListItem } from '@coffee-db/data';
import { Dialog, Notice, StatusBadge, TextField } from '@coffee-db/ui';
import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDebounced } from './debounce.ts';
import { isCoffeeId, isCoffeeRef, openCoffee } from './open-coffee.ts';
import { usePanel } from './panel.ts';
import { go } from './router.ts';

const UID = /^[A-Za-z0-9_-]{20,128}$/;

interface Found {
  q: string;
  coffees: CoffeeListItem[];
  roasters: RoasterListItem[];
}

interface Row {
  key: string;
  group: 'Coffees' | 'Roasters' | 'Users';
  content: ReactNode;
  run: () => void;
}

export function JumpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} title="Jump to" hideTitle placement="top" onClose={onClose}>
      <Jump onClose={onClose} />
    </Dialog>
  );
}

/** Mounted only while open, so it starts empty every time. */
function Jump({ onClose }: { onClose: () => void }) {
  const { client, handle } = usePanel();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found>();
  const [error, setError] = useState<string>();
  const [at, setAt] = useState(0);
  const list = useId();
  const q = text.trim();
  const typed = useDebounced(q);

  useEffect(() => {
    if (typed.length < 2) return;
    let live = true;
    Promise.all([
      client.searchCoffees({ status: 'approved', q: typed, limit: 5 }),
      client.searchCoffees({ status: 'pending', q: typed, limit: 3 }),
      client.searchRoasters(typed),
    ]).then(
      ([approved, pending, roasters]) => {
        if (!live) return;
        setFound({ q: typed, coffees: [...approved.items, ...pending.items], roasters: roasters.items.slice(0, 5) });
        setAt(0);
      },
      (reason: unknown) => live && setError(handle(reason)),
    );
    return () => {
      live = false;
    };
  }, [client, typed]);

  const to = (page: string, id: string) => () => {
    onClose();
    go(page, id);
  };
  // Results of an older text are not shown under a newer one.
  const results = q.length >= 2 && found?.q === q ? found : undefined;
  const rows: Row[] = [];
  if (isCoffeeRef(q)) {
    rows.push({
      key: 'ref',
      group: 'Coffees',
      content: <span className="truncate">Open coffee {q}</span>,
      run: () => {
        openCoffee(client, q).then(
          (problem) => (problem === undefined ? onClose() : setError(problem)),
          (reason: unknown) => setError(handle(reason)),
        );
      },
    });
  }
  for (const coffee of results?.coffees ?? []) {
    rows.push({
      key: coffee.id,
      group: 'Coffees',
      content: (
        <>
          <span className="truncate font-medium">{coffee.name}</span>
          <span className="truncate text-stone-500">{coffee.roasterName}</span>
          {coffee.status === 'approved' ? null : (
            <span className="ml-auto shrink-0">
              <StatusBadge status={coffee.status} />
            </span>
          )}
        </>
      ),
      run: to('coffee', coffee.id),
    });
  }
  for (const roaster of results?.roasters ?? []) {
    rows.push({ key: roaster.id, group: 'Roasters', content: <span className="truncate font-medium">{roaster.name}</span>, run: to('roasters', roaster.id) });
  }
  if (UID.test(q) && !isCoffeeId(q)) {
    rows.push({ key: 'uid', group: 'Users', content: <span className="truncate">Open user {q}</span>, run: to('users', q) });
  }
  const chosen = Math.min(at, rows.length - 1);
  const option = (index: number) => `${list}-${index}`;

  useEffect(() => {
    document.getElementById(option(chosen))?.scrollIntoView?.({ block: 'nearest' });
  }, [chosen]);

  const press = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length > 0) setAt((chosen + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      rows[chosen]?.run();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="[&_label]:sr-only">
        <TextField
          label="Search"
          placeholder="Coffee, roaster or user UID…"
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={list}
          aria-activedescendant={chosen < 0 ? undefined : option(chosen)}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setAt(0);
            setError(undefined);
          }}
          onKeyDown={press}
        />
      </div>
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
      <div id={list} role="listbox" aria-label="Results" className="max-h-[55vh] overflow-y-auto empty:hidden">
        {(['Coffees', 'Roasters', 'Users'] as const).map((group) =>
          rows.some((row) => row.group === group) ? (
            <div key={group} role="group" aria-label={group}>
              <p aria-hidden="true" className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-stone-500 uppercase">
                {group}
              </p>
              {rows.map((row, index) =>
                row.group !== group ? null : (
                  <div
                    key={row.key}
                    id={option(index)}
                    role="option"
                    aria-selected={index === chosen}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-stone-900 ${index === chosen ? 'bg-brand-50' : ''}`}
                    onMouseMove={() => setAt(index)}
                    onClick={row.run}
                  >
                    {row.content}
                  </div>
                ),
              )}
            </div>
          ) : null,
        )}
      </div>
      {results !== undefined && rows.length === 0 ? (
        <p role="status" className="px-2.5 text-sm text-stone-600">
          Nothing found.
        </p>
      ) : null}
    </div>
  );
}
