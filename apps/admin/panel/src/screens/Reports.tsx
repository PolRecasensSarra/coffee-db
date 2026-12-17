/** Open reports, oldest first. */
import type { Report } from '@coffee-db/data';
import { Badge, Button, Empty, Notice, PageHeader } from '@coffee-db/ui';
import { useAction } from '../action.ts';
import { date } from '../format.ts';
import { usePages } from '../pages.ts';
import { usePanel } from '../panel.ts';
import { go, href } from '../router.ts';
import { Loading } from '../ui.tsx';

export function Reports() {
  const { client, toast } = usePanel();
  const list = usePages<Report>((cursor) => client.reports(cursor === undefined ? {} : { cursor }));
  const { busy, message, run } = useAction();

  const resolve = (id: string) =>
    run(async () => {
      await client.resolveReport(id);
      list.drop((report) => report.id === id);
      toast('Resolved.');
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
      <PageHeader title="Reports" description="Problems users reported on a coffee, oldest first. Fix the coffee, then mark the report as resolved." />
      {message === undefined ? null : <Notice>{message}</Notice>}
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>No open reports.</Empty>
      ) : (
        <ul className="flex flex-col gap-3 text-sm">
          {list.items.map((report) => (
            <li key={report.id} className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="red">{report.reason}</Badge>
                <span className="text-xs text-stone-500">{date(report.createdAt)}</span>
              </div>
              <p className="break-all text-stone-800">{report.text ?? '—'}</p>
              <div className="flex flex-wrap items-center gap-2">
                <a className="mr-auto font-medium" href={href('coffee', report.coffeeId)}>
                  Open coffee
                </a>
                <Button disabled={busy} onClick={() => author(report.coffeeId)}>
                  Author
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => resolve(report.id)}>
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
