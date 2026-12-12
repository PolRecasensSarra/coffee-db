/** What the admins did, newest first. */
import type { AuditFilter, AuditRow } from '@coffee-db/data';
import { Button, Notice, PageHeader, Select, TextField } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { useDebounced } from '../debounce.ts';
import { asText, date } from '../format.ts';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { href } from '../router.ts';
import { Loading, TABLE, TABLE_BOX } from '../ui.tsx';

function Target({ row }: { row: AuditRow }) {
  const uid = (row.after as { uid?: unknown } | null)?.uid;
  const [page, id, label] =
    row.coffeeId !== null
      ? ['coffee', row.coffeeId, 'coffee']
      : row.roasterId !== null
        ? ['roasters', row.roasterId, 'roaster']
        : typeof uid === 'string'
          ? ['users', uid, 'user']
          : [];
  if (page === undefined || id === undefined) return <span>—</span>;
  return (
    <a className="underline" href={href(page, id)}>
      {label}
    </a>
  );
}

type Kind = 'all' | keyof AuditFilter;
const KINDS: { value: Kind; label: string; field: string }[] = [
  { value: 'all', label: 'Everything', field: '' },
  { value: 'coffee', label: 'One coffee', field: 'Coffee id' },
  { value: 'roaster', label: 'One roaster', field: 'Roaster id' },
  { value: 'admin', label: 'One admin', field: 'Admin UID' },
];

export function Audit() {
  const { client } = usePanel();
  const [kind, setKind] = useState<Kind>('all');
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<{ query: AuditFilter; round: number }>({ query: {}, round: 0 });
  const list = usePages<AuditRow>((cursor) => client.audit({ ...filter.query, ...(cursor === undefined ? {} : { cursor }) }), `${filter.round}`);
  const typed = useDebounced(text);
  useEffect(() => {
    const value = typed.trim();
    setFilter((now) => {
      const query: AuditFilter = kind === 'all' || value === '' ? {} : { [kind]: value };
      return JSON.stringify(query) === JSON.stringify(now.query) ? now : { query, round: now.round + 1 };
    });
  }, [typed, kind]);
  const field = KINDS.find((k) => k.value === kind)?.field ?? '';
  return (
    <>
      <PageHeader title="Audit" description="Everything the admins did, newest first. Narrow it to one coffee, roaster or admin." />
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs"
        onSubmit={(event) => {
          event.preventDefault();
          const value = text.trim();
          setFilter({ query: kind === 'all' || value === '' ? {} : { [kind]: value }, round: filter.round + 1 });
        }}
      >
        <Select
          label="Show"
          options={KINDS.map(({ value, label }) => ({ value, label }))}
          value={kind}
          onChange={(event) => setKind(event.target.value as Kind)}
        />
        {kind === 'all' ? null : (
          <div className="min-w-72 flex-1">
            <TextField label={field} value={text} onChange={(event) => setText(event.target.value)} />
          </div>
        )}
        <Button type="submit" variant="primary">
          Apply
        </Button>
      </form>
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : (
        <div className={TABLE_BOX}>
          <table className={`${TABLE} min-w-[48rem] table-fixed [&_td]:align-top`}>
            <thead>
              <tr>
                <th className="w-44">When</th>
                <th className="w-40">Action</th>
                <th className="w-24">Object</th>
                <th>Before → after</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((row) => (
                <tr key={row.id}>
                  <td className="text-stone-600">{date(row.createdAt)}</td>
                  <td>
                    <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">{row.action}</code>
                  </td>
                  <td>
                    <Target row={row} />
                  </td>
                  <td className="font-mono text-xs break-all text-stone-700">
                    {asText(row.before)} → {asText(row.after)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.more ? (
        <Button className="self-start" disabled={list.busy} onClick={list.loadMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
}
