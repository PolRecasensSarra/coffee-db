/** Pending coffees, oldest first. Counters come from the API, never from counting rows. */
import type { QueueItem, QueuePage } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Empty, Notice, PageHeader } from '@coffee-db/ui';
import { useState } from 'react';
import { date } from '../format.ts';
import { useLoad, usePanel } from '../panel.ts';
import { Icon } from '../icons.tsx';
import { href } from '../router.ts';
import { Loading, ROW_LINK, TABLE, TABLE_BOX } from '../ui.tsx';

const MAX_BATCH = 50;

const flagged = (item: QueueItem) => item.possibleDuplicates.some((duplicate) => duplicate.dismissed !== true);

export function Queue() {
  const { client, handle, queue, toast } = usePanel();
  const keep = (page: QueuePage) => {
    queue.current = page;
    return page;
  };
  const { data, error, reload, set } = useLoad(() => client.queue().then(keep));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();

  const refresh = () => {
    setSelected(new Set());
    reload();
  };

  const loadMore = () => {
    if (data === undefined || data.cursor === null) return;
    setBusy(true);
    client
      .queue({ cursor: data.cursor })
      .then(
        (next) => set(keep({ ...next, items: [...data.items, ...next.items] })),
        (cause: unknown) => setMessage(handle(cause)),
      )
      .finally(() => setBusy(false));
  };

  const approve = () => {
    setConfirming(false);
    setBusy(true);
    setMessage(undefined);
    client
      .approveBatch([...selected])
      .then(
        (done) => {
          toast(`Approved ${done.ids.length}.`);
          refresh();
        },
        (cause: unknown) => setMessage(handle(cause)),
      )
      .finally(() => setBusy(false));
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };

  return (
    <>
      <PageHeader
        title="Queue"
        description="Coffees sent by users, oldest first. Open one to review it, or tick several to approve them together."
        badges={
          data === undefined ? null : (
            <>
              <Badge tone="amber">{data.counts.pending ?? 0} pending</Badge>
              <Badge tone="blue">{data.counts.roastersPending} new roasters</Badge>
              <Badge tone={data.counts.reportsOpen > 0 ? 'red' : 'neutral'}>{data.counts.reportsOpen} open reports</Badge>
            </>
          )
        }
        actions={
          <>
            <Button onClick={refresh}>
              <Icon name="reload" />
              Reload
            </Button>
            <Button variant="primary" disabled={busy || selected.size === 0 || selected.size > MAX_BATCH} onClick={() => setConfirming(true)}>
              <Icon name="check" />
              Approve selected ({selected.size})
            </Button>
          </>
        }
      />
      {selected.size > MAX_BATCH ? <Notice kind="error">Select at most {MAX_BATCH} at a time.</Notice> : null}
      {message === undefined ? null : <Notice>{message}</Notice>}
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
      {data === undefined ? (
        error === undefined ? (
          <Loading />
        ) : null
      ) : data.items.length === 0 ? (
        <Empty>Nothing waiting for review.</Empty>
      ) : (
        <div className={TABLE_BOX}>
          <table className={`${TABLE} min-w-[40rem] table-fixed`}>
            <thead>
              <tr>
                <th className="w-12">
                  <span className="sr-only">Select</span>
                </th>
                <th>Coffee</th>
                <th>Roaster</th>
                <th className="w-48">Sent</th>
                <th className="w-44">Similar</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className={selected.has(item.id) ? 'bg-brand-50' : undefined}>
                  <td>
                    <input type="checkbox" aria-label={`Select ${item.name}`} checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
                  </td>
                  <td className="break-words">
                    <a className={ROW_LINK} href={href('coffee', item.id)}>
                      {item.name}
                    </a>
                  </td>
                  <td className="break-words">
                    <span className="flex flex-wrap items-center gap-2">
                      {item.roasterName} {item.roasterStatus === 'pending' ? <Badge tone="blue">new roaster</Badge> : null}
                    </span>
                  </td>
                  <td className="text-stone-600">{date(item.createdAt)}</td>
                  <td>
                    {flagged(item) ? (
                      <span title="Possible duplicates">
                        <Badge tone="orange">⚠ Possible duplicate</Badge>
                      </span>
                    ) : (
                      <span className="text-stone-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.more === true ? (
        <Button className="self-start" disabled={busy} onClick={loadMore}>
          Load more
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title={`Approve ${selected.size} coffees?`}
        confirmLabel="Approve"
        onConfirm={approve}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
