/** What the admins did, newest first. */
import type { AuditRow } from '@coffee-db/data';
import { Button, Notice } from '@coffee-db/ui';
import { asText, date } from '../format.ts';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { href } from '../router.ts';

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

export function Audit() {
  const { client } = usePanel();
  const list = usePages<AuditRow>((cursor) => client.audit(cursor === undefined ? {} : { cursor }));
  return (
    <>
      <h2 className="text-lg font-semibold">Audit</h2>
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <p>Loading…</p>
        ) : null
      ) : (
        <table className="w-full table-fixed text-left text-xs">
          <thead>
            <tr className="border-b border-stone-300">
              <th className="w-40">When</th>
              <th className="w-36">Action</th>
              <th className="w-20">Object</th>
              <th>Before → after</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((row) => (
              <tr key={row.id} className="border-b border-stone-200 align-top">
                <td className="py-1">{date(row.createdAt)}</td>
                <td>{row.action}</td>
                <td>
                  <Target row={row} />
                </td>
                <td className="break-all">
                  {asText(row.before)} → {asText(row.after)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.more ? (
        <Button className="self-start" disabled={list.busy} onClick={list.loadMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
}
