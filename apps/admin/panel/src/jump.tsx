/** Ctrl+K: jump to any coffee, roaster or user (block A14). */
import type { CoffeeListItem, RoasterListItem } from '@coffee-db/data';
import { Badge, Dialog, Notice, StatusBadge } from '@coffee-db/ui';
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDebounced } from './debounce.ts';
import { Icon, type IconName } from './icons.tsx';
import { isCoffeeId, isCoffeeRef, openCoffee } from './open-coffee.ts';
import { usePanel } from './panel.ts';
import { go } from './router.ts';
import { countryOf } from './screens/Roasters.tsx';
import { publishedThumbs, Thumb } from './thumb.tsx';

const UID = /^[A-Za-z0-9_-]{20,128}$/;

interface Found {
  q: string;
  coffees: CoffeeListItem[];
  roasters: RoasterListItem[];
}

const GROUPS = ['Coffees', 'Roasters', 'Users', 'Go to'] as const;

interface Props {
  /** The screens of the menu. */
  pages: readonly { page: string; label: string; icon: IconName }[];
  /** The numbers of the menu, by page. */
  counts: Record<string, number | undefined>;
  onClose: () => void;
}

function Square({ icon }: { icon: IconName }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-stone-100 text-stone-500">
      <Icon name={icon} />
    </span>
  );
}

/** The part that matches what was typed stands out. */
function marked(text: string, q: string): ReactNode {
  const at = q === '' ? -1 : text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-transparent font-semibold text-stone-900 underline decoration-brand-300 underline-offset-2">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

interface Row {
  key: string;
  group: (typeof GROUPS)[number];
  /** The square in front. */
  lead: ReactNode;
  main: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  run: () => void;
}

export function JumpDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <Dialog open={open} title="Jump to" hideTitle bare placement="top" onClose={props.onClose}>
      <Jump {...props} />
    </Dialog>
  );
}

/** Mounted only while open, so it starts empty every time. */
function Jump({ pages, counts, onClose }: Props) {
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

  const thumbs = useMemo(() => publishedThumbs(client), [client]);
  const to = (page: string, id?: string) => () => {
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
      lead: <Square icon="cup" />,
      main: `Open coffee ${q}`,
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
      lead: <Thumb client={client} thumbs={thumbs} id={coffee.id} version={coffee.updatedAt} present={coffee.hasFrontPhoto} small />,
      main: marked(coffee.name, q),
      sub: coffee.roasterName === null ? undefined : marked(coffee.roasterName, q),
      end: coffee.status !== 'approved' ? <StatusBadge status={coffee.status} /> : coffee.discontinued ? <Badge tone="neutral">Discontinued</Badge> : undefined,
      run: to('coffee', coffee.id),
    });
  }
  for (const roaster of results?.roasters ?? []) {
    const country = roaster.countryCode === null ? undefined : countryOf(roaster.countryCode);
    const coffees = `${roaster.coffeeCount} ${roaster.coffeeCount === 1 ? 'coffee' : 'coffees'}`;
    rows.push({
      key: roaster.id,
      group: 'Roasters',
      lead: <Square icon="store" />,
      main: marked(roaster.name, q),
      sub: country === undefined ? coffees : `${country} · ${coffees}`,
      end: roaster.status === 'pending' ? <Badge tone="amber">New</Badge> : undefined,
      run: to('roasters', roaster.id),
    });
  }
  if (UID.test(q) && !isCoffeeId(q)) {
    rows.push({ key: 'uid', group: 'Users', lead: <Square icon="user" />, main: `Open user ${q}`, run: to('users', q) });
  }
  for (const { page, label, icon } of pages) {
    if (!label.toLowerCase().includes(q.toLowerCase())) continue;
    const count = counts[page];
    rows.push({
      key: `page-${page}`,
      group: 'Go to',
      lead: <Square icon={icon} />,
      main: marked(label, q),
      end: count === undefined || count <= 0 ? undefined : <span className="text-xs font-semibold text-stone-500 tabular-nums">{count}</span>,
      run: to(page),
    });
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
    <div className="flex flex-col">
      <div className="flex items-center gap-3 border-b border-stone-200 px-4">
        <Icon name="search" className="size-5 shrink-0 text-stone-400" />
        <input
          aria-label="Search"
          placeholder="Search coffees, roasters or a user UID"
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={list}
          aria-activedescendant={chosen < 0 ? undefined : option(chosen)}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent py-4 text-base text-stone-900 outline-none placeholder:text-stone-400 focus-visible:outline-none"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setAt(0);
            setError(undefined);
          }}
          onKeyDown={press}
        />
        <kbd>Esc</kbd>
      </div>
      {error === undefined ? null : (
        <div className="px-3 pt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      <div id={list} role="listbox" aria-label="Results" className="max-h-[60vh] overflow-y-auto p-2 empty:hidden">
        {GROUPS.map((group) =>
          rows.some((row) => row.group === group) ? (
            <div key={group} role="group" aria-label={group}>
              <p aria-hidden="true" className="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-stone-500 uppercase">
                {group}
              </p>
              {rows.map((row, index) =>
                row.group !== group ? null : (
                  <div
                    key={row.key}
                    id={option(index)}
                    role="option"
                    aria-selected={index === chosen}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${index === chosen ? 'bg-stone-100' : ''}`}
                    onMouseMove={() => setAt(index)}
                    onClick={row.run}
                  >
                    {row.lead}
                    <div className="flex min-w-0 flex-1 flex-col leading-tight">
                      <span className="truncate text-stone-800">{row.main}</span>
                      {row.sub === undefined ? null : <span className="truncate text-xs text-stone-500">{row.sub}</span>}
                    </div>
                    {row.end === undefined ? null : <span className="shrink-0">{row.end}</span>}
                    {index === chosen ? (
                      <kbd aria-hidden="true" className="shrink-0">
                        ↵
                      </kbd>
                    ) : null}
                  </div>
                ),
              )}
            </div>
          ) : null,
        )}
      </div>
      {results !== undefined && rows.length === 0 ? (
        <p role="status" className="px-5 py-4 text-sm text-stone-600">
          Nothing found.
        </p>
      ) : null}
    </div>
  );
}
