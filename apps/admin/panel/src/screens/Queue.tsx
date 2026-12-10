/** Pending coffees, oldest first. Counters come from the API, never from counting rows. */
import type { QueueItem, QueuePage } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Notice } from '@coffee-db/ui';
import { useState } from 'react';
import { useLoad, usePanel } from '../panel.ts';
import { href } from '../router.ts';

const MAX_BATCH = 50;

const flagged = (item: QueueItem) => item.possibleDuplicates.some((duplicate) => duplicate.dismissed !== true);

export function Queue() {
  const { client, handle, queue } = usePanel();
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
          setMessage(`Approved ${done.ids.length}.`);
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
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">Queue</h2>
        {data === undefined ? null : (
          <>
            <Badge tone="amber">{data.counts.pending ?? 0} pending</Badge>
            <Badge>{data.counts.roastersPending} new roasters</Badge>
            <Badge>{data.counts.reportsOpen} open reports</Badge>
          </>
        )}
        <div className="ml-auto flex gap-2">
          <Button onClick={refresh}>Reload</Button>
          <Button variant="primary" disabled={busy || selected.size === 0 || selected.size > MAX_BATCH} onClick={() => setConfirming(true)}>
            Approve selected ({selected.size})
          </Button>
        </div>
      </div>
      {selected.size > MAX_BATCH ? <Notice kind="error">Select at most {MAX_BATCH} at a time.</Notice> : null}
      {message === undefined ? null : <Notice>{message}</Notice>}
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
      {data === undefined ? (
        error === undefined ? (
          <p>Loading…</p>
        ) : null
      ) : data.items.length === 0 ? (
        <p className="text-sm">Nothing waiting for review.</p>
      ) : (
        <table className="w-full table-fixed text-left text-sm">
          <thead>
            <tr className="border-b border-stone-300">
              <th className="w-10 py-1">
                <span className="sr-only">Select</span>
              </th>
              <th>Coffee</th>
              <th>Roaster</th>
              <th className="w-44">Sent</th>
              <th className="w-24">Similar</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((item) => (
              <tr key={item.id} className="border-b border-stone-200 align-top">
                <td className="py-1">
                  <input type="checkbox" aria-label={`Select ${item.name}`} checked={selected.has(item.id)} onChange={() => toggle(item.id)} />
                </td>
                <td className="break-words">
                  <a className="underline" href={href('coffee', item.id)}>
                    {item.name}
                  </a>
                </td>
                <td className="break-words">
                  {item.roasterName} {item.roasterStatus === 'pending' ? <Badge tone="amber">new roaster</Badge> : null}
                </td>
                <td>{new Date(item.createdAt).toLocaleString()}</td>
                <td>{flagged(item) ? <span title="Possible duplicates">⚠</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
