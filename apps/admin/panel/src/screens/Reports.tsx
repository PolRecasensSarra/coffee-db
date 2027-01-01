/** What users reported: open ones oldest first, resolved ones newest first. */
import type { Report } from '@coffee-db/data';
import { Badge, Button, Empty, Notice, PageHeader, StatusBadge, Segmented } from '@coffee-db/ui';
import { useState } from 'react';
import { useAction } from '../action.ts';
import { date } from '../format.ts';
import { usePages } from '../pages.ts';
import { useLoad, usePanel } from '../panel.ts';
import { go, href } from '../router.ts';
import { Sender } from '../sender.tsx';
import { Loading, ROW_LINK } from '../ui.tsx';

export function Reports() {
  const { client, toast, changed } = usePanel();
  const [tab, setTab] = useState<Report['status']>('open');
  const list = usePages<Report>((cursor) => client.reports({ ...(tab === 'open' ? {} : { status: tab }), ...(cursor === undefined ? {} : { cursor }) }), tab);
  /** For the number on the Open tab. */
  const stats = useLoad(() => client.stats());
  const open = stats.data?.reportsOpen;
  const { busy, message, run } = useAction();

  const resolve = (id: string) =>
    run(async () => {
      await client.resolveReport(id);
      changed();
      list.drop((report) => report.id === id);
      if (stats.data !== undefined && open !== undefined) stats.set({ ...stats.data, reportsOpen: open - 1 });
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
      <PageHeader title="Reports" description="Problems users reported on a coffee. Fix the coffee, then mark the report as resolved." />
      <Segmented
        label="Reports shown"
        value={tab}
        onChange={setTab}
        options={[
          ['open', open === undefined ? 'Open' : `Open ${open}`],
          ['resolved', 'Resolved'],
        ]}
      />
      {message === undefined ? null : <Notice>{message}</Notice>}
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>{tab === 'open' ? 'No open reports.' : 'No resolved reports.'}</Empty>
      ) : (
        <ul className="flex flex-col gap-3 text-sm">
          {list.items.map((report) => (
            <li key={report.id} className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="red">{report.reason}</Badge>
                <span className="text-xs text-stone-500">
                  {date(report.createdAt)} · sent by <Sender uid={report.createdBy} />
                </span>
                {report.status === 'resolved' ? <Badge tone="neutral">resolved</Badge> : null}
              </div>
              <p className="break-all text-stone-800">{report.text ?? '—'}</p>
              <div className="flex flex-wrap items-center gap-2">
                <div className="mr-auto flex max-sm:w-full flex-wrap items-center gap-1.5">
                  {report.coffeeName === null ? (
                    <span className="text-stone-500">Coffee no longer exists</span>
                  ) : (
                    <>
                      <a className={ROW_LINK} href={href('coffee', report.coffeeId)}>
                        {report.coffeeName}
                      </a>
                      {report.roasterName === null ? null : <span className="text-stone-600">· {report.roasterName}</span>}
                      {report.coffeeStatus === null || report.coffeeStatus === 'approved' ? null : <StatusBadge status={report.coffeeStatus} />}
                    </>
                  )}
                </div>
                <Button disabled={busy} onClick={() => author(report.coffeeId)}>
                  Coffee author
                </Button>
                {report.status === 'open' ? (
                  <Button variant="primary" disabled={busy} onClick={() => resolve(report.id)}>
                    Resolve
                  </Button>
                ) : null}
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
