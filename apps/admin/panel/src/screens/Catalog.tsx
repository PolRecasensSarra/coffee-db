/** Every coffee in any state, searched by any part of its name. */
import { AdminApiError, type CoffeeStatus } from '@coffee-db/data';
import { Button, Empty, Notice, PageHeader, Select, StatusBadge, TextField } from '@coffee-db/ui';
import { useMemo, useState } from 'react';
import { useAction } from '../action.ts';
import { download, exportCatalog } from '../export.ts';
import { date } from '../format.ts';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { Icon } from '../icons.tsx';
import { go, href } from '../router.ts';
import { publishedThumbs, Thumb } from '../thumb.tsx';
import { Loading, ROW_LINK } from '../ui.tsx';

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

const STATUSES: CoffeeStatus[] = ['approved', 'pending', 'rejected', 'deleted', 'merged'];

/** The last search, kept for the session so it is still there after opening a coffee and coming back. */
const SAVED = 'catalog.search';

function savedSearch(): { q: string; status: CoffeeStatus } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVED) ?? 'null') as { q?: unknown; status?: unknown } | null;
    if (saved !== null && typeof saved.q === 'string' && STATUSES.includes(saved.status as CoffeeStatus)) return { q: saved.q, status: saved.status as CoffeeStatus };
  } catch {
    // A broken or blocked storage: start empty.
  }
  return { q: '', status: 'approved' };
}

function saveSearch(search: { q: string; status: CoffeeStatus }): void {
  try {
    sessionStorage.setItem(SAVED, JSON.stringify(search));
  } catch {
    // Not kept, but the search still runs.
  }
}

export function Catalog() {
  const { client } = usePanel();
  const [initial] = useState(savedSearch);
  const [text, setText] = useState(initial.q);
  const [status, setStatus] = useState<CoffeeStatus>(initial.status);
  const [search, setSearch] = useState<{ q: string; status: CoffeeStatus; round: number }>({ ...initial, round: 0 });
  const thumbs = useMemo(() => publishedThumbs(client), [client]);
  const exporting = useAction();
  const [progress, setProgress] = useState<string>();
  const exportAll = () =>
    exporting.run(async () => {
      setProgress('Reading the published catalog…');
      try {
        const { file, count } = await exportCatalog(client, (done, total) => setProgress(`Exporting ${done} of ${total}…`));
        download(file, `remembrew-catalog-${new Date().toISOString().slice(0, 10)}.json`);
        return `Exported ${count} coffees.`;
      } finally {
        setProgress(undefined);
      }
    });
  const list = usePages(
    (cursor) => client.searchCoffees({ status: search.status, q: search.q, ...(cursor === undefined ? {} : { cursor }) }),
    `${search.round}`,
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
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs"
        onSubmit={(event) => {
          event.preventDefault();
          const next = { q: text.trim(), status };
          saveSearch(next);
          setSearch({ ...next, round: search.round + 1 });
        }}
      >
        <div className="min-w-56 flex-1">
          <TextField label="Name contains" placeholder="e.g. Ethiopia, or Nomad Ethiopia" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <Select
          label="State"
          options={STATUSES.map((value) => ({ value, label: value }))}
          value={status}
          onChange={(event) => setStatus(event.target.value as CoffeeStatus)}
        />
        <Button type="submit" variant="primary">
          <Icon name="search" />
          Search
        </Button>
      </form>
      <OpenCoffee />
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>No coffees found.</Empty>
      ) : (
        <ul className="flex flex-col divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white text-sm shadow-xs">
          {list.items.map((coffee) => (
            <li key={coffee.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-stone-50">
              <a href={href('coffee', coffee.id)} tabIndex={-1} aria-hidden="true">
                <Thumb client={client} thumbs={thumbs} id={coffee.id} version={coffee.updatedAt} present={coffee.hasFrontPhoto} />
              </a>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                <a className={`${ROW_LINK} break-all`} href={href('coffee', coffee.id)}>
                  {coffee.name}
                </a>
                {coffee.roasterName === null ? null : <span className="text-stone-600">{coffee.roasterName}</span>}
                <StatusBadge status={coffee.status} />
                <span className="ml-auto text-xs text-stone-500">Changed {date(coffee.updatedAt)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.more ? (
        <Button className="self-start" disabled={list.busy} onClick={list.loadMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
}
