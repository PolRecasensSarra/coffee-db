/** Open reports, oldest first. */
import type { Report } from '@coffee-db/data';
import { Badge, Button, Notice } from '@coffee-db/ui';
import { useAction } from '../action.ts';
import { date } from '../format.ts';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { go, href } from '../router.ts';

export function Reports() {
  const { client } = usePanel();
  const list = usePages<Report>((cursor) => client.reports(cursor === undefined ? {} : { cursor }));
  const { busy, message, run } = useAction();

  const resolve = (id: string) =>
    run(async () => {
      await client.resolveReport(id);
      list.drop((report) => report.id === id);
      return 'Resolved.';
    });

  /** The list has no author, so it is read from the coffee when asked. */
  const author = (coffeeId: string) =>
    run(async () => {
      const { coffee } = await client.getCoffee(coffeeId);
      if (coffee.createdBy === null) return 'That coffee has no author.';
      go('users', coffee.createdBy);
    });

  return (
    <>
      <h2 className="text-lg font-semibold">Reports</h2>
      {message === undefined ? null : <Notice>{message}</Notice>}
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <p>Loading…</p>
        ) : null
      ) : list.items.length === 0 ? (
        <p className="text-sm">No open reports.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {list.items.map((report) => (
            <li key={report.id} className="flex flex-col gap-1 border-b border-stone-200 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="red">{report.reason}</Badge>
                <span className="text-xs text-stone-600">{date(report.createdAt)}</span>
              </div>
              <p className="break-all">{report.text ?? '—'}</p>
              <div className="flex flex-wrap items-center gap-2">
                <a className="underline" href={href('coffee', report.coffeeId)}>
                  Open coffee
                </a>
                <Button disabled={busy} onClick={() => author(report.coffeeId)}>
                  Author
                </Button>
                <Button disabled={busy} onClick={() => resolve(report.id)}>
                  Resolve
                </Button>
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
