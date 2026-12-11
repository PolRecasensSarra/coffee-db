/** Every coffee in any state, searched by the start of its name. */
import type { CoffeeStatus } from '@coffee-db/data';
import { Button, Notice, Select, StatusBadge, TextField } from '@coffee-db/ui';
import { useState } from 'react';
import { useAction } from '../action.ts';
import { download, exportCatalog } from '../export.ts';
import { date } from '../format.ts';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { go, href } from '../router.ts';

const STATUSES: CoffeeStatus[] = ['approved', 'pending', 'rejected', 'deleted', 'merged'];

export function Catalog() {
  const { client } = usePanel();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<CoffeeStatus>('approved');
  const [search, setSearch] = useState<{ q: string; status: CoffeeStatus; round: number }>({ q: '', status: 'approved', round: 0 });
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
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold">Catalog</h2>
        <Button className="ml-auto" disabled={exporting.busy} onClick={exportAll}>
          Export catalog
        </Button>
        <Button variant="primary" onClick={() => go('new')}>
          New coffee
        </Button>
      </div>
      <p className="text-xs text-stone-600">
        The export holds what is published (approved coffees and their front photo). Changed something? “Publish now” in System first.
      </p>
      {progress === undefined ? null : <p role="status">{progress}</p>}
      {exporting.message === undefined ? null : <Notice>{exporting.message}</Notice>}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch({ q: text.trim(), status, round: search.round + 1 });
        }}
      >
        <TextField label="Name starts with" value={text} onChange={(event) => setText(event.target.value)} />
        <Select
          label="State"
          options={STATUSES.map((value) => ({ value, label: value }))}
          value={status}
          onChange={(event) => setStatus(event.target.value as CoffeeStatus)}
        />
        <Button type="submit">Search</Button>
      </form>
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <p>Loading…</p>
        ) : null
      ) : list.items.length === 0 ? (
        <p className="text-sm">No coffees found.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {list.items.map((coffee) => (
            <li key={coffee.id} className="flex flex-wrap items-center gap-2 border-b border-stone-200 py-1">
              <a className="break-all underline" href={href('coffee', coffee.id)}>
                {coffee.name}
              </a>
              <StatusBadge status={coffee.status} />
              <span className="ml-auto text-xs text-stone-600">{date(coffee.updatedAt)}</span>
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
