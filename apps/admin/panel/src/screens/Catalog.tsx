/** Every coffee in any state, searched by any part of its name. */
import { AdminApiError, type AdminClient, type CoffeeListItem, type CoffeeSort, type CoffeeStatus, type Page } from '@coffee-db/data';
import { Button, countries, Empty, Notice, PageHeader, processes, roastLevels, Select, TextField, type Option } from '@coffee-db/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useDebounced } from '../debounce.ts';
import { useAction } from '../action.ts';
import { download, exportCatalog } from '../export.ts';
import { BatchBar, BatchNotices, useBatch } from '../batch-bar.tsx';
import { CSV_MAX_ROWS, day, exportList } from '../csv.ts';
import { chips, clean, EXTRA, PHOTO_OPTIONS, SORTS, sortOf, store, stored, toQuery, toRequest, type Change } from '../catalog-filters.ts';
import { LoadMoreWhenSeen, STATUSES } from '../coffee-rows.tsx';
import { CoffeeTable } from '../coffee-table.tsx';
import { RoasterPicker } from '../roaster-picker.tsx';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { Icon } from '../icons.tsx';
import { go, setHashQuery, useHashQuery } from '../router.ts';
import { publishedThumbs } from '../thumb.tsx';
import { Loading } from '../ui.tsx';

const COFFEE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Block 22: straight to a coffee from its id (as in a report or the audit) or the code on its bag. */
function OpenCoffee() {
  const { client } = usePanel();
  const { busy, message, run } = useAction();
  const [text, setText] = useState('');
  const open = () =>
    run(async () => {
      const typed = text.trim();
      if (COFFEE_ID.test(typed)) return go('coffee', typed.toLowerCase());
      const digits = typed.replace(/[\s-]/g, '');
      if (!/^\d{8,14}$/.test(digits)) return 'Paste a coffee id, or the 8 to 14 digits of a barcode.';
      try {
        go('coffee', (await client.coffeeByBarcode(digits)).coffeeId);
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 404) return 'No coffee has this barcode.';
        throw error;
      }
    });
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs"
      onSubmit={(event) => {
        event.preventDefault();
        open();
      }}
    >
      <div className="min-w-56 flex-1">
        <TextField label="Coffee id or barcode" placeholder="e.g. 8412345678905" value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <Button type="submit" disabled={busy || text.trim() === ''}>
        Open
      </Button>
      {message === undefined ? null : (
        <div className="basis-full">
          <Notice kind="error">{message}</Notice>
        </div>
      )}
    </form>
  );
}

/** The list as it was left: coming back paints it at the same place while it is asked for again. */
const left = new WeakMap<AdminClient, { key: string; page: Page<CoffeeListItem>; y: number }>();

const CHIP =
  'inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-800 ring-1 ring-brand-100 ring-inset dark:text-brand-400';

const YES_NO = [
  { value: '1', label: 'Yes' },
  { value: '0', label: 'No' },
];

const onCatalog = () => window.location.hash.startsWith('#/catalog');

/** The filters in use, kept in the link and for the session. */
function useFilters() {
  const query = useHashQuery();
  const link = query.toString();
  // A link with nothing (the menu) shows the last search.
  const filters = useMemo(() => (link === '' ? stored() : clean(Object.fromEntries(query))), [link, query]);
  const [text, setText] = useState(filters.q);
  const written = useRef(filters.q);
  /** Every change carries what is typed, even before its pause ends. */
  const update = (change: Change) => {
    if (!onCatalog()) return;
    const next = clean({ ...filters, q: text, ...change });
    written.current = next.q;
    if (change.q !== undefined) setText(change.q);
    setHashQuery(toQuery(next));
  };
  useEffect(() => {
    if (!onCatalog()) return;
    store(filters);
    if (link === '') setHashQuery(toQuery(filters));
    // The name in the link was changed by someone else ("back", a pasted link).
    if (filters.q !== written.current) {
      written.current = filters.q;
      setText(filters.q);
    }
  }, [filters, link]);
  const typed = useDebounced(text);
  useEffect(() => {
    if (typed === text && typed.trim() !== filters.q) update({});
    // Only the pause after typing searches.
  }, [typed]);
  return { filters, text, setText, update };
}

export function Catalog() {
  const { client, toast } = usePanel();
  const { filters, text, setText, update } = useFilters();
  /** Enter searches again even if nothing changed. */
  const [round, setRound] = useState(0);
  const request = toRequest(filters);
  const key = JSON.stringify(request);
  const [before] = useState(() => {
    const found = left.get(client);
    return found?.key === key ? found : undefined;
  });
  const thumbs = useMemo(() => publishedThumbs(client), [client]);
  const exporting = useAction();
  const [progress, setProgress] = useState<string>();
  const exportAll = () =>
    exporting.run(async () => {
      setProgress('Reading the published catalog…');
      try {
        const { file, count } = await exportCatalog(client, (done, total) => setProgress(`Exporting ${done} of ${total}…`));
        download(file, `remembrew-catalog-${new Date().toISOString().slice(0, 10)}.json`);
        toast(`Exported ${count} coffees.`);
      } finally {
        setProgress(undefined);
      }
    });
  const exportCsv = () =>
    exporting.run(async () => {
      setProgress('Exporting…');
      try {
        const { file, count, cut } = await exportList(client, request, (done, total) => setProgress(`Exporting ${done} of ${total}…`));
        download(file, `remembrew-${filters.status}-${day(Date.now())}.csv`);
        if (cut) return `Only the first ${CSV_MAX_ROWS.toLocaleString('en')} coffees were exported.`;
        toast(`Exported ${count === 1 ? '1 coffee' : `${count} coffees`}.`);
      } finally {
        setProgress(undefined);
      }
    });
  const list = usePages(
    (cursor) => client.searchCoffees({ ...request, ...(cursor === undefined ? {} : { cursor }) }),
    `${key}|${round}`,
    before?.page,
  );
  /** Ticked coffees, of one search: another one starts with none. */
  const [ticked, setTicked] = useState<{ key: string; ids: ReadonlySet<string> }>({ key, ids: new Set() });
  if (ticked.key !== key) setTicked({ key, ids: new Set() });
  const selected = ticked.key === key ? ticked.ids : new Set<string>();
  // Only what is on screen: a coffee that left the list is not acted on.
  const chosen = (list.items ?? []).filter((coffee) => selected.has(coffee.id));
  const clear = () => setTicked({ key, ids: new Set() });
  const batch = useBatch({
    ticked: chosen,
    onDone: () => {
      clear();
      list.refresh();
    },
    onFailed: list.refresh,
  });

  const shown = useRef<{ key: string; page: Page<CoffeeListItem> } | null>(null);
  shown.current = list.page?.items === undefined ? null : { key, page: list.page };
  const scrolled = useRef(before?.y ?? 0);
  useEffect(() => {
    const note = () => {
      scrolled.current = window.scrollY;
    };
    window.addEventListener('scroll', note);
    const frame = before === undefined ? undefined : requestAnimationFrame(() => window.scrollTo(0, before.y));
    return () => {
      window.removeEventListener('scroll', note);
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (shown.current === null) left.delete(client);
      else left.set(client, { ...shown.current, y: scrolled.current });
    };
  }, [client, before]);

  const used = chips(filters);
  const extra = EXTRA.filter((name) => filters[name] !== undefined).length;
  const open = filters.more === '1';
  const pick = (name: (typeof EXTRA)[number], label: string, options: readonly Option[]) => (
    <Select label={label} empty="Any" options={options} value={filters[name] ?? ''} onChange={(event) => update({ [name]: event.target.value })} />
  );

  return (
    <>
      <PageHeader
        title="Catalog"
        description="Every coffee in any state. Search by any part of its name."
        actions={
          <>
            <Button disabled={exporting.busy} onClick={exportAll}>
              <Icon name="download" />
              Export catalog
            </Button>
            <Button disabled={exporting.busy} onClick={exportCsv}>
              <Icon name="download" />
              Export CSV
            </Button>
            <Button variant="primary" onClick={() => go('new')}>
              <Icon name="plus" />
              New coffee
            </Button>
          </>
        }
      />
      <p className="-mt-2 text-xs text-stone-600">
        The export holds what is published (approved coffees and their front photo). Changed something? “Publish now” in System first.
      </p>
      {progress === undefined ? null : <Loading>{progress}</Loading>}
      {exporting.message === undefined ? null : <Notice>{exporting.message}</Notice>}
      <div role="search" className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <TextField
              label="Name contains"
              placeholder="e.g. Ethiopia, or Nomad Ethiopia"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                update({});
                setRound((n) => n + 1);
              }}
            />
          </div>
          <div>
            <Select
              label="State"
              options={STATUSES.map((value) => ({ value, label: value }))}
              value={filters.status}
              onChange={(event) => update({ status: event.target.value as CoffeeStatus })}
            />
          </div>
          <div className="w-52">
            <RoasterPicker
              label="Roaster"
              value={filters.roaster === undefined ? undefined : { id: filters.roaster, name: filters.rn ?? filters.roaster }}
              onChange={(roaster) => update({ roaster: roaster?.id, rn: roaster?.name })}
            />
          </div>
          <div>
            <Select label="Sort" options={SORTS} value={sortOf(filters)} onChange={(event) => update({ sort: event.target.value as CoffeeSort })} />
          </div>
          <Button variant="ghost" aria-expanded={open} onClick={() => update({ more: open ? undefined : '1' })}>
            + More filters{extra === 0 ? '' : ` (${extra})`}
          </Button>
        </div>
        {open ? (
          <div className="grid grid-cols-2 gap-3 border-t border-stone-100 pt-3 sm:grid-cols-3 xl:grid-cols-6">
            {pick('country', 'Origin country', countries)}
            {pick('process', 'Process', processes)}
            {pick('roast', 'Roast level', roastLevels)}
            {pick('photo', 'Photo', PHOTO_OPTIONS)}
            {pick('discontinued', 'Discontinued', YES_NO)}
            {pick('decaf', 'Decaf', YES_NO)}
          </div>
        ) : null}
        {used.length === 0 ? null : (
          <div className="flex flex-wrap items-center gap-2">
            {used.map((chip) => (
              <span key={chip.label} className={CHIP}>
                {chip.label}
                <button type="button" className="cursor-pointer" aria-label={`Remove filter ${chip.label}`} onClick={() => update(chip.without)}>
                  ✕
                </button>
              </span>
            ))}
            <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => update(Object.assign({}, ...used.map((chip) => chip.without)) as Change)}>
              Clear all
            </Button>
          </div>
        )}
      </div>
      <OpenCoffee />
      {list.total === undefined ? null : (
        <p className="-mb-2 text-sm text-stone-600" aria-live="polite">
          {list.total === 1 ? '1 coffee' : `${list.total.toLocaleString('en')} coffees`}
        </p>
      )}
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      <BatchNotices batch={batch} />
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>No coffees found.</Empty>
      ) : (
        <div className={chosen.length === 0 ? undefined : 'pb-16'}>
          <CoffeeTable
            client={client}
            thumbs={thumbs}
            items={list.items}
            sort={sortOf(filters)}
            onSort={(sort) => update({ sort })}
            selected={selected}
            onSelect={(ids) => setTicked({ key, ids })}
          />
        </div>
      )}
      <LoadMoreWhenSeen
        more={list.more}
        busy={list.busy}
        loadMore={list.loadMore}
        button={(load) => (
          <Button className="self-start" disabled={list.busy} onClick={load}>
            Load more
          </Button>
        )}
      />
      <BatchBar batch={batch} onClear={clear} />
    </>
  );
}
