/** What the admins did, in plain words, newest first. */
import type { AuditFilter, AuditRow } from '@coffee-db/data';
import { Button, Empty, Notice, PageHeader, Select, TextField } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { ACTIONS, auditAsText, describeAudit } from '../audit-text.ts';
import { useDebounced } from '../debounce.ts';
import { asText, date } from '../format.ts';
import { Icon } from '../icons.tsx';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { useHashQuery } from '../router.ts';
import { Loading, ROW_LINK, SECOND_LINE, STACKED, TABLE, TABLE_BOX } from '../ui.tsx';

type Kind = 'all' | 'coffee' | 'roaster' | 'admin' | 'action';
const KINDS: { value: Kind; label: string; field: string }[] = [
  { value: 'all', label: 'Everything', field: '' },
  { value: 'coffee', label: 'One coffee', field: 'Coffee id' },
  { value: 'roaster', label: 'One roaster', field: 'Roaster id' },
  { value: 'admin', label: 'One admin', field: 'Admin UID' },
  { value: 'action', label: 'One kind of action', field: '' },
];

interface Choice {
  kind: Kind;
  text: string;
  action: string;
  /** "2026-12-16", as a date field gives them; '' for any. */
  from: string;
  to: string;
}

/** Local midnight of that day, or of the one `later` days after it. */
function day(value: string, later = 0): number {
  const [y = 0, m = 1, d = 1] = value.split('-').map(Number);
  return new Date(y, m - 1, d + later).getTime();
}

function queryOf({ kind, text, action, from, to }: Choice): AuditFilter {
  const value = (kind === 'action' ? action : text).trim();
  return {
    ...(kind === 'all' || value === '' ? {} : { [kind]: value }),
    ...(from === '' ? {} : { from: day(from) }),
    // The whole of that day is in.
    ...(to === '' ? {} : { to: day(to, 1) }),
  };
}

const FIRST: Choice = { kind: 'all', text: '', action: ACTIONS[0]?.value ?? '', from: '', to: '' };

function Row({ row, me }: { row: AuditRow; me: string }) {
  const { parts } = describeAudit(row, me);
  return (
    <tr>
      <td className={`whitespace-nowrap text-stone-600 tabular-nums max-sm:row-start-2 ${SECOND_LINE}`}>{date(row.createdAt)}</td>
      <td className="max-sm:row-start-1">
        <p className="break-words text-stone-800">
          {parts.map((part, i) =>
            typeof part === 'string' ? (
              part
            ) : (
              <a key={i} className={ROW_LINK} href={part.href}>
                {part.text}
              </a>
            ),
          )}
        </p>
        {row.before === null && row.after === null ? null : (
          <details className="mt-1 text-xs text-stone-500">
            <summary className="w-fit cursor-pointer select-none hover:text-stone-800">Raw</summary>
            <p className="mt-1.5 rounded-lg bg-stone-50 p-2.5 font-mono break-all text-stone-700">
              {asText(row.before)} → {asText(row.after)}
            </p>
          </details>
        )}
      </td>
    </tr>
  );
}

export function Audit() {
  const { client, uid, env, toast } = usePanel();
  // "History" on a coffee's page opens it on that coffee.
  const coffee = useHashQuery().get('coffee');
  const [choice, setChoice] = useState<Choice>(coffee === null ? FIRST : { ...FIRST, kind: 'coffee', text: coffee });
  const [applied, setApplied] = useState<{ choice: Choice; query: AuditFilter; round: number }>({ choice, query: queryOf(choice), round: 0 });
  const [refused, setRefused] = useState(false);
  const list = usePages<AuditRow>((cursor) => client.audit({ ...applied.query, ...(cursor === undefined ? {} : { cursor }) }), `${applied.round}`);

  const apply = (next: Choice, again = false) =>
    setApplied((now) => {
      const query = queryOf(next);
      if (!again && JSON.stringify(query) === JSON.stringify(now.query)) return now;
      return { choice: next, query, round: now.round + 1 };
    });
  const typed = useDebounced(choice.text);
  useEffect(() => apply({ ...choice, text: typed }), [typed, choice.kind, choice.action, choice.from, choice.to]);
  const set = (change: Partial<Choice>) => setChoice((now) => ({ ...now, ...change }));

  const copy = async () => {
    const { from, to } = applied.choice;
    const filtered = (['coffee', 'roaster', 'admin', 'action'] as const).find((key) => applied.query[key] !== undefined);
    const dates = from === '' && to === '' ? 'any date' : [from === '' ? '' : `from ${from}`, to === '' ? '' : `to ${to}`].filter(Boolean).join(' ');
    const rows = list.items ?? [];
    setRefused(false);
    try {
      await navigator.clipboard.writeText(
        auditAsText(rows, uid, env, filtered === undefined ? 'none' : `${filtered}=${String(applied.query[filtered])}`, dates),
      );
      toast(`Copied ${rows.length} ${rows.length === 1 ? 'line' : 'lines'}.`);
    } catch {
      setRefused(true);
    }
  };

  const field = KINDS.find((k) => k.value === choice.kind)?.field ?? '';
  return (
    <>
      <PageHeader
        title="Audit"
        description="Everything the admins did, newest first. Narrow it to one coffee, roaster, admin or kind of action, and by date."
        actions={
          <Button disabled={list.items === undefined || list.items.length === 0} onClick={() => void copy()}>
            <Icon name="copy" />
            Copy as text
          </Button>
        }
      />
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs"
        onSubmit={(event) => {
          event.preventDefault();
          apply(choice, true);
        }}
      >
        <Select
          label="Show"
          options={KINDS.map(({ value, label }) => ({ value, label }))}
          value={choice.kind}
          onChange={(event) => set({ kind: event.target.value as Kind })}
        />
        {choice.kind === 'action' ? (
          <Select label="Action" options={ACTIONS} value={choice.action} onChange={(event) => set({ action: event.target.value })} />
        ) : choice.kind === 'all' ? null : (
          <div className="min-w-72 flex-1">
            <TextField label={field} value={choice.text} onChange={(event) => set({ text: event.target.value })} />
          </div>
        )}
        <TextField label="From" type="date" value={choice.from} onChange={(event) => set({ from: event.target.value })} />
        <TextField label="To" type="date" value={choice.to} onChange={(event) => set({ to: event.target.value })} />
        <Button type="submit" variant="primary">
          Apply
        </Button>
      </form>
      {refused ? <Notice kind="error">Your browser did not let the panel copy.</Notice> : null}
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>Nothing matches.</Empty>
      ) : (
        <div className={TABLE_BOX}>
          <table className={`${TABLE} min-w-[36rem] table-fixed [&_td]:align-top ${STACKED} max-sm:[&_tbody_tr]:grid-cols-1`}>
            <thead>
              <tr>
                <th className="w-44">When</th>
                <th>What</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((row) => (
                <Row key={row.id} row={row} me={uid} />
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
