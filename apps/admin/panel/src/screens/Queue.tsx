/** Pending coffees and proposed changes, oldest first. Counters come from the API, never from counting rows. */
import { SUGGESTION_KEYS } from '@coffee-db/core-ts';
import type { QueueItem, QueuePage } from '@coffee-db/data';
import { Badge, Button, Checkbox, ConfirmDialog, Empty, Notice, PageHeader } from '@coffee-db/ui';
import { useState } from 'react';
import { date } from '../format.ts';
import { useLoad, usePanel } from '../panel.ts';
import { Icon } from '../icons.tsx';
import { itemHref } from '../queue-item.ts';
import { Loading, ROW_LINK, SECOND_LINE, STACKED, TABLE, TABLE_BOX } from '../ui.tsx';
import { changesText } from './Suggestion.tsx';

const MAX_BATCH = 50;

const flagged = (item: QueueItem) => item.kind !== 'suggestion' && item.possibleDuplicates.some((duplicate) => duplicate.dismissed !== true);
/** The automatic filter found offensive words: it is only approved from its own page. */
const offensive = (item: QueueItem) => item.offensiveWords !== null;

export function Queue() {
  const { client, handle, queue, toast, changed } = usePanel();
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

  /** New coffees in one request; then each change, with all its fields. */
  const approveAll = async (ids: ReadonlySet<string>) => {
    const items = data?.items ?? [];
    const changes = items.filter((item) => item.kind === 'suggestion').filter((item) => ids.has(item.id));
    const coffees = [...ids].filter((id) => !changes.some((change) => change.id === id));
    /** Coffees this very action already changed: their new version. */
    const versions = new Map<string, number>();
    if (coffees.length > 0) {
      const done = await client.approveBatch(coffees);
      for (const id of done.ids) versions.set(id, done.updatedAt);
    }
    for (const change of changes) {
      const saved = await client.applySuggestion(change.id, [...SUGGESTION_KEYS], versions.get(change.coffeeId) ?? change.updatedAt);
      versions.set(change.coffeeId, saved.updatedAt);
    }
  };

  const approve = () => {
    setConfirming(false);
    setBusy(true);
    setMessage(undefined);
    const count = selected.size;
    approveAll(selected)
      .then(
        () => {
          toast(`Approved ${count}.`);
          refresh();
        },
        (cause: unknown) => {
          setMessage(handle(cause));
          // Some may have gone through: show what is left.
          refresh();
        },
      )
      .finally(() => {
        setBusy(false);
        changed();
      });
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };

  const selectable = (data?.items ?? []).filter((item) => !offensive(item));
  const ticked = selectable.filter((item) => selected.has(item.id)).length;

  return (
    <>
      <PageHeader
        title="Queue"
        description="Coffees sent by users, oldest first. Open one to review it, or tick several to approve them together."
        badges={
          data === undefined ? null : (
            <>
              <Badge tone="amber">{data.counts.pending ?? 0} pending</Badge>
              {(data.counts.suggestionsOpen ?? 0) > 0 ? <Badge tone="blue">{changesText(data.counts.suggestionsOpen)}</Badge> : null}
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
          <table className={`${TABLE} min-w-[40rem] table-fixed ${STACKED} max-sm:[&_tbody_tr]:grid-cols-[auto_minmax(0,1fr)_auto]`}>
            <thead>
              <tr>
                <th className="w-12">
                  <Checkbox
                    label=""
                    // eslint-disable-next-line no-restricted-syntax -- a label that starts with "Select", not SQL.
                    aria-label="Select all loaded"
                    disabled={selectable.length === 0}
                    checked={selectable.length > 0 && ticked === selectable.length}
                    ref={(box) => {
                      if (box !== null) box.indeterminate = ticked > 0 && ticked < selectable.length;
                    }}
                    onChange={() => setSelected(new Set(ticked === selectable.length ? [] : selectable.map((item) => item.id)))}
                  />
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
                  <td className="max-sm:row-span-2">
                    <label className="max-sm:-m-3 max-sm:flex max-sm:p-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.name}`}
                        disabled={offensive(item)}
                        checked={selected.has(item.id)}
                        onChange={() => toggle(item.id)}
                      />
                    </label>
                  </td>
                  <td className="break-words max-sm:col-start-2 max-sm:row-start-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <a className={ROW_LINK} href={itemHref(item)}>
                        {item.name}
                      </a>
                      {item.kind === 'suggestion' ? <Badge tone="blue">{changesText(item.fields)}</Badge> : null}
                      {offensive(item) ? <Badge tone="red">⚠ Offensive words</Badge> : null}
                    </span>
                  </td>
                  <td className={`break-words max-sm:col-start-2 max-sm:row-start-2 ${SECOND_LINE}`}>
                    <span className="flex flex-wrap items-center gap-2">
                      {item.roasterName} {item.roasterStatus === 'pending' ? <Badge tone="blue">new roaster</Badge> : null}
                    </span>
                  </td>
                  <td className={`text-stone-600 max-sm:col-start-3 max-sm:row-start-2 max-sm:text-right ${SECOND_LINE}`}>{date(item.createdAt)}</td>
                  <td className="max-sm:col-start-3 max-sm:row-start-1 max-sm:text-right">
                    {flagged(item) ? (
                      <span title="Possible duplicates">
                        <Badge tone="orange">⚠ Possible duplicate</Badge>
                      </span>
                    ) : (
                      <span className="text-stone-400 max-sm:hidden">—</span>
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
        title={`Approve ${selected.size} ${data?.items.some((item) => item.kind === 'suggestion' && selected.has(item.id)) === true ? 'items' : 'coffees'}?`}
        confirmLabel="Approve"
        onConfirm={approve}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
