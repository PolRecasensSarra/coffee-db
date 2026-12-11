/** What the admins did, newest first. */
import type { AuditRow } from '@coffee-db/data';
import { Button, Notice, PageHeader } from '@coffee-db/ui';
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

export function Audit() {
  const { client } = usePanel();
  const list = usePages<AuditRow>((cursor) => client.audit(cursor === undefined ? {} : { cursor }));
  return (
    <>
      <PageHeader title="Audit" description="Everything the admins did, newest first." />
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
