/**
 * One coffee: its editable card and photos, the similar coffees to compare
 * with, and every action on it. Each action is one request (two for "Save &
 * approve"), always with the version on screen as If-Match.
 */
import { AdminApiError, type CoffeeDetail, type MergeRequest, type PhotoSide } from '@coffee-db/data';
import type { CoffeeSubmission } from '@coffee-db/core-ts';
import { Badge, Button, CoffeeForm, ConfirmDialog, Dialog, Notice, SafeLink, StatusBadge, TextField } from '@coffee-db/ui';
import { useRef, useState } from 'react';
import { DuplicateNotice, duplicateOf, type Duplicate } from '../duplicate.tsx';
import { useShortcuts } from '../keys.ts';
import { defaultsOf } from '../merge.ts';
import { useLoad, usePanel } from '../panel.ts';
import { Photo } from '../photo.tsx';
import { go, href } from '../router.ts';
import { PhotoUpload, photoProblem } from '../upload.tsx';
import { CompareTable, MergeDialog } from './Compare.tsx';

const FORM = 'coffee-form';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const SHORTCUTS = [
  ['A', 'Approve'],
  ['E', 'Save & approve'],
  ['R', 'Reject'],
  ['M', 'Merge with the compared coffee'],
  ['J / K', 'Next / previous in the queue'],
  ['?', 'This list'],
] as const;

export function Review({ id }: { id: string }) {
  const { client, handle, queue } = usePanel();
  const card = useLoad(() => client.getCoffee(id), id);
  const [other, setOther] = useState<CoffeeDetail>();
  const [otherId, setOtherId] = useState('');
  const [dialog, setDialog] = useState<'reject' | 'delete' | 'merge' | 'help'>();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<string>();
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const [refused, setRefused] = useState<string[]>([]);
  const approveAfterSave = useRef(false);
  const [photos, setPhotos] = useState(0);
  useShortcuts();

  const detail = card.data;

  /** The coffee before or after this one in the queue, without asking for the queue again. */
  const neighbour = (step: 1 | -1) => {
    const items = queue.current?.items ?? [];
    const at = items.findIndex((item) => item.id === id);
    return at < 0 ? undefined : items[at + step];
  };

  /** After a decision: on to the next pending one, or stay here if it did not come from the queue. */
  const done = (text: string) => {
    const page = queue.current;
    if (page === null || !page.items.some((item) => item.id === id)) {
      setMessage(text);
      setOther(undefined);
      card.reload();
      return;
    }
    const next = neighbour(1) ?? neighbour(-1);
    queue.current = { ...page, items: page.items.filter((item) => item.id !== id) };
    if (next === undefined) go('queue');
    else go('coffee', next.id);
  };

  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setDialog(undefined);
    setMessage(undefined);
    setDuplicate(undefined);
    setRefused([]);
    action()
      .catch((error: unknown) => {
        const twin = duplicateOf(error);
        if (twin !== undefined) {
          setDuplicate(twin);
          return;
        }
        setMessage(handle(error));
        if (!(error instanceof AdminApiError)) return;
        if (error.code === 'bad_request') setRefused((error.extra.fields as string[] | undefined) ?? []);
        // Someone else changed it: show what is there now; the admin decides again.
        if (error.code === 'conflict' || error.code === 'wrong_status') {
          setOther(undefined);
          card.reload();
        }
      })
      .finally(() => setBusy(false));
  };

  const compare = (coffeeId: string) =>
    run(async () => {
      setOther(await client.getCoffee(coffeeId));
    });

  if (detail === undefined) {
    return card.error === undefined ? <p>Loading…</p> : <Notice kind="error">{card.error}</Notice>;
  }
  const { coffee, similar, barcodes } = detail;
  const at = coffee.updatedAt;
  const status = coffee.status;

  const submit = (body: CoffeeSubmission) => {
    const approve = approveAfterSave.current;
    run(async () => {
      const saved = await client.updateCoffee(id, body, at);
      if (!approve) {
        setMessage('Saved.');
        card.reload();
        return;
      }
      try {
        await client.approve(id, saved.updatedAt);
      } catch (error) {
        card.reload();
        throw error;
      }
      done('Saved and approved.');
    });
  };

  const save = (approve: boolean) => {
    approveAfterSave.current = approve;
    (document.getElementById(FORM) as HTMLFormElement).requestSubmit();
  };

  const merge = (request: MergeRequest) =>
    run(async () => {
      await client.mergeCoffee(id, at, request);
      done('Merged.');
    });

  const replacePhoto = (side: PhotoSide, file: File) => {
    const problem = photoProblem(file);
    if (problem !== undefined) {
      setMessage(problem);
      return;
    }
    run(async () => {
      await client.putPhoto(id, side, file, at);
      setPhotos((n) => n + 1);
      setMessage('Photo replaced.');
      card.reload();
    });
  };

  const startMerge = () => {
    if (other !== undefined) setDialog('merge');
    else setMessage('Choose a coffee to compare with first.');
  };

  const editable = status !== 'merged';
  const open = status === 'pending' || status === 'approved';

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{coffee.name}</h2>
        <StatusBadge status={status} />
        {detail.roaster?.status === 'pending' ? <Badge tone="amber">new roaster</Badge> : null}
        <div className="ml-auto flex gap-2">
          <Button data-key="k" disabled={neighbour(-1) === undefined} onClick={() => go('coffee', neighbour(-1)?.id)}>
            Previous
          </Button>
          <Button data-key="j" disabled={neighbour(1) === undefined} onClick={() => go('coffee', neighbour(1)?.id)}>
            Next
          </Button>
          <Button data-key="?" onClick={() => setDialog('help')}>
            ?
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {editable ? (
          <Button disabled={busy} onClick={() => save(false)}>
            Save
          </Button>
        ) : null}
        {status === 'pending' ? (
          <>
            <Button data-key="a" variant="primary" disabled={busy || dirty} onClick={() => run(async () => void (await client.approve(id, at), done('Approved.')))}>
              Approve
            </Button>
            <Button data-key="e" variant="primary" disabled={busy} onClick={() => save(true)}>
              Save &amp; approve
            </Button>
            <Button data-key="r" variant="danger" disabled={busy} onClick={() => setDialog('reject')}>
              Reject
            </Button>
          </>
        ) : null}
        {open ? (
          <Button data-key="m" disabled={busy} onClick={startMerge}>
            Merge with…
          </Button>
        ) : null}
        {status === 'rejected' || status === 'deleted' ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const result = await client.restore(id, at);
                const lost = result.barcodesTaken ?? [];
                setMessage(lost.length === 0 ? 'Restored.' : `Restored. These barcodes now belong to another coffee: ${lost.join(', ')}`);
                card.reload();
              })
            }
          >
            Restore
          </Button>
        ) : null}
        {status === 'pending' || status === 'approved' || status === 'rejected' ? (
          <Button variant="danger" disabled={busy} onClick={() => setDialog('delete')}>
            Delete
          </Button>
        ) : null}
      </div>

      {dirty && status === 'pending' ? <p className="text-xs text-stone-600">There are unsaved changes: use Save &amp; approve.</p> : null}
      {message === undefined ? null : <Notice>{message}</Notice>}
      {card.error === undefined ? null : <Notice kind="error">{card.error}</Notice>}
      {duplicate === undefined ? null : <DuplicateNotice duplicate={duplicate} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="flex flex-col gap-3">
          <dl className="grid grid-cols-[7rem_1fr] gap-1 text-sm">
            <dt className="text-stone-600">Author</dt>
            <dd>
              {coffee.createdBy === null ? (
                '—'
              ) : (
                <a className="break-all underline" href={href('users', coffee.createdBy)}>
                  {coffee.createdBy}
                </a>
              )}
            </dd>
            <dt className="text-stone-600">Sent</dt>
            <dd>
              {new Date(coffee.createdAt).toLocaleString()} ({coffee.createdVia})
            </dd>
            <dt className="text-stone-600">Changed</dt>
            <dd>{new Date(coffee.updatedAt).toLocaleString()}</dd>
            <dt className="text-stone-600">Barcodes</dt>
            <dd>{barcodes.length === 0 ? '—' : barcodes.join(', ')}</dd>
            {coffee.productUrl === null ? null : (
              <>
                <dt className="text-stone-600">Product page</dt>
                <dd>
                  <SafeLink url={coffee.productUrl} />
                </dd>
              </>
            )}
            {coffee.mergedInto === null ? null : (
              <>
                <dt className="text-stone-600">Merged into</dt>
                <dd>
                  <a className="underline" href={href('coffee', coffee.mergedInto)}>
                    {coffee.mergedInto}
                  </a>
                </dd>
              </>
            )}
          </dl>
          <div className="flex gap-2">
            <Photo id={id} side="front" present={coffee.hasFrontPhoto} version={photos} />
            <Photo id={id} side="back" present={coffee.hasBackPhoto} version={photos} />
          </div>
          {status === 'approved' ? (
            <div className="flex flex-wrap gap-3">
              <PhotoUpload side="front" disabled={busy} onPick={(file) => replacePhoto('front', file)} />
              <PhotoUpload side="back" disabled={busy} onPick={(file) => replacePhoto('back', file)} />
            </div>
          ) : null}
          <CoffeeForm
            key={`${id}:${at}`}
            formId={FORM}
            defaultValues={defaultsOf(detail)}
            errors={refused}
            onDirtyChange={setDirty}
            onSubmit={submit}
            readOnlyFields={editable ? [] : ['name', 'roasterName', 'description', 'productUrl', 'edition']}
          />
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Similar coffees</h3>
          {similar.length === 0 ? <p className="text-sm">None found for this roaster.</p> : null}
          <ul className="flex flex-col gap-1">
            {similar.map((found) => (
              <li key={found.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Button disabled={busy} aria-pressed={other?.coffee.id === found.id} onClick={() => compare(found.id)}>
                  Compare
                </Button>
                <a className="underline" href={href('coffee', found.id)}>
                  {found.name}
                </a>
                <StatusBadge status={found.status} />
                <span className="text-xs text-stone-600">similar {found.reason}</span>
                {found.dismissed ? <span className="text-xs text-stone-600">the author said it is another one</span> : null}
              </li>
            ))}
          </ul>
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const wanted = otherId.trim();
              if (UUID.test(wanted) && wanted !== id) compare(wanted);
              else setMessage('That is not the id of another coffee.');
            }}
          >
            <TextField label="Compare with the coffee id" value={otherId} onChange={(event) => setOtherId(event.target.value)} />
            <Button type="submit" disabled={busy}>
              Compare id
            </Button>
          </form>
          {other === undefined ? null : <CompareTable source={detail} target={other} />}
        </section>
      </div>

      <ConfirmDialog
        open={dialog === 'reject'}
        title="Reject this coffee?"
        confirmLabel="Reject"
        danger
        onClose={() => setDialog(undefined)}
        onConfirm={() => run(async () => void (await client.reject(id, at), done('Rejected.')))}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Delete “${coffee.name}”?`}
        confirmLabel="Delete"
        danger
        onClose={() => setDialog(undefined)}
        onConfirm={() =>
          run(async () => {
            await client.remove(id, at);
            setMessage('Deleted.');
            card.reload();
          })
        }
      />
      {other === undefined ? null : (
        <MergeDialog open={dialog === 'merge'} source={detail} target={other} onMerge={merge} onClose={() => setDialog(undefined)} />
      )}
      <Dialog open={dialog === 'help'} title="Shortcuts" onClose={() => setDialog(undefined)}>
        <dl className="grid grid-cols-[4rem_1fr] gap-1 text-sm">
          {SHORTCUTS.map(([key, text]) => (
            <div key={key} className="contents">
              <dt className="font-mono">{key}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <Button className="mt-3" onClick={() => setDialog(undefined)}>
          Close
        </Button>
      </Dialog>
    </>
  );
}
