/**
 * A change a user proposes to a coffee: only the fields that differ, each one
 * to take or not. The coffee stays as it is until the admin applies them.
 */
import { AdminApiError } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Notice, PageHeader, StatusBadge } from '@coffee-db/ui';
import { useState, type ReactNode } from 'react';
import { date } from '../format.ts';
import { Icon } from '../icons.tsx';
import { useShortcuts } from '../keys.ts';
import { useLoad, usePanel } from '../panel.ts';
import { Photo } from '../photo.tsx';
import { openItem } from '../queue-item.ts';
import { go, href } from '../router.ts';
import { changeRows, type Part } from '../suggestion-values.ts';
import { Loading, ROW_LINK } from '../ui.tsx';

export const changesText = (count: number) => `${count} ${count === 1 ? 'change' : 'changes'}`;

export function Suggestion({ id }: { id: string }) {
  const { client, handle, queue, toast, changed } = usePanel();
  const card = useLoad(() => client.getSuggestion(id), id);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  useShortcuts();

  const detail = card.data;
  if (detail === undefined) {
    return card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>;
  }
  const { coffee, suggestion, roaster } = detail;
  const rows = changeRows(detail);
  const chosen = rows.filter((row) => !left.has(row.key)).map((row) => row.key);
  const open = suggestion.status === 'open';

  const neighbour = (step: 1 | -1) => {
    const items = queue.current?.items ?? [];
    const at = items.findIndex((item) => item.id === id);
    return at < 0 ? undefined : items[at + step];
  };

  /** On to the next one waiting, or back to the queue. */
  const done = (text: string) => {
    toast(text);
    changed();
    const next = neighbour(1) ?? neighbour(-1);
    const page = queue.current;
    if (page !== null) queue.current = { ...page, items: page.items.filter((item) => item.id !== id) };
    if (next === undefined) go('queue');
    else openItem(next);
  };

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setRejecting(false);
    action()
      .catch((error: unknown) => {
        toast(handle(error));
        // Changed meanwhile: show what is there now.
        if (error instanceof AdminApiError && (error.code === 'conflict' || error.code === 'wrong_status' || error.status === 404)) card.reload();
      })
      .finally(() => setBusy(false));
  };

  const toggle = (key: string) => {
    const next = new Set(left);
    if (!next.delete(key)) next.add(key);
    setLeft(next);
  };

  return (
    <div className="flex w-full max-w-[65rem] min-w-0 flex-col gap-5">
      <PageHeader
        title={coffee.name}
        badges={
          <>
            <StatusBadge status={coffee.status} />
            {open && suggestion.offensiveWords !== null ? <Badge tone="red">⚠ Offensive words: {suggestion.offensiveWords.join(', ')}</Badge> : null}
          </>
        }
        description={roaster === null ? undefined : `Roaster: ${roaster.name}`}
        actions={<Button onClick={() => go('coffee', coffee.id)}>Open coffee</Button>}
      />

      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 shadow-sm backdrop-blur">
        <Button data-key="a" variant="success" disabled={busy || !open || chosen.length === 0} onClick={() => run(async () => void (await client.applySuggestion(id, chosen, coffee.updatedAt), done('Applied.')))}>
          <Icon name="check" />
          Apply {changesText(chosen.length)}
          <Key>A</Key>
        </Button>
        <Button data-key="r" variant="dangerOutline" disabled={busy || !open} onClick={() => setRejecting(true)}>
          Reject
          <Key>R</Key>
        </Button>
        <div className="ml-auto hidden gap-2 sm:flex">
          <Button data-key="k" disabled={neighbour(-1) === undefined} onClick={() => openItem(neighbour(-1))}>
            <Icon name="left" />
            Previous
          </Button>
          <Button data-key="j" disabled={neighbour(1) === undefined} onClick={() => openItem(neighbour(1))}>
            Next
            <Icon name="right" />
          </Button>
        </div>
      </div>

      {card.error === undefined ? null : <Notice kind="error">{card.error}</Notice>}

      <div className={coffee.hasFrontPhoto ? 'grid items-start gap-5 sm:grid-cols-[minmax(0,1fr)_11rem]' : ''}>
        <section className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xs">
          <h3 className="px-5 pt-5 pb-4 text-base font-semibold text-stone-900 max-sm:border-b max-sm:border-stone-200">Proposed changes</h3>
          <table className="w-full table-fixed border-separate border-spacing-0 text-left text-sm max-sm:block [&_td]:align-top max-sm:[&_td]:block">
            <thead className="max-sm:hidden">
              <tr className="[&_th]:border-b [&_th]:border-stone-200 [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-semibold [&_th]:text-stone-600">
                <th className="w-16">
                  <span className="sr-only">Apply</span>
                </th>
                <th className="w-36 !pl-0">Field</th>
                <th className="w-[36%]">Now</th>
                <th>Proposed</th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {rows.map((row) => (
                <tr
                  key={row.key}
                  className="border-stone-100 max-sm:grid max-sm:grid-cols-[3.5rem_1fr] max-sm:border-b max-sm:py-2 max-sm:last:border-b-0 sm:[&:not(:last-child)>td]:border-b sm:[&>td]:border-stone-200 sm:[&>td]:px-4 sm:[&>td]:py-3"
                >
                  <td className="max-sm:row-span-3 max-sm:px-4 max-sm:py-2 sm:!pl-5">
                    <input type="checkbox" className="mt-1" aria-label={`Apply ${row.label}`} checked={!left.has(row.key)} disabled={!open} onChange={() => toggle(row.key)} />
                  </td>
                  <td className="font-semibold text-stone-900 max-sm:py-2 sm:!pl-0 sm:!pt-3.5">{row.label}</td>
                  <td className="break-words max-sm:py-1 max-sm:pr-4">
                    <Value parts={row.now} />
                  </td>
                  <td className="break-words max-sm:py-1 max-sm:pr-4">
                    <Value parts={row.proposed} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {coffee.hasFrontPhoto ? (
          <div className="max-sm:order-first max-sm:w-28">
            <Photo id={coffee.id} side="front" present of={coffee.frontPhotoOf} />
          </div>
        ) : null}
      </div>

      <dl className="grid gap-x-6 gap-y-3 rounded-xl border border-stone-200 bg-white p-5 text-sm shadow-xs grid-cols-2">
        <Fact name="Author">
          {suggestion.createdBy === null ? (
            '—'
          ) : (
            <a className={`break-all !font-normal ${ROW_LINK}`} href={href('users', suggestion.createdBy)}>
              {suggestion.createdBy}
            </a>
          )}
        </Fact>
        <Fact name="Sent">{date(suggestion.createdAt)} (app)</Fact>
      </dl>

      <ConfirmDialog
        open={rejecting}
        title="Reject these changes?"
        confirmLabel="Reject"
        danger
        onClose={() => setRejecting(false)}
        onConfirm={() => run(async () => void (await client.rejectSuggestion(id), done('Rejected.')))}
      />
    </div>
  );
}

const MARK = {
  added: 'rounded-md bg-emerald-50 px-2 py-1 font-semibold text-emerald-700 dark:text-emerald-400',
  removed: 'rounded-md bg-red-50 px-2 py-1 text-red-700 line-through dark:text-red-400',
};

/** A value or a list: what does not change in grey, the rest marked. */
function Value({ parts }: { parts: Part[] }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1 gap-y-1.5 py-0.5 leading-5 text-stone-500">
      {parts.map((part, i) => (
        <span key={i}>
          <span className={part.mark === undefined ? undefined : `inline-block ${MARK[part.mark]}`}>{part.text}</span>
          {i < parts.length - 1 ? ',' : null}
        </span>
      ))}
    </span>
  );
}

/** The key of a shortcut, inside its button: hidden from screen readers so the button keeps its plain name. */
function Key({ children }: { children: ReactNode }) {
  return (
    <kbd aria-hidden="true" className="hidden border-current/25 bg-transparent text-current opacity-75 sm:inline">
      {children}
    </kbd>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs font-medium text-stone-500">{name}</dt>
      <dd className="break-words text-stone-900">{children}</dd>
    </div>
  );
}
