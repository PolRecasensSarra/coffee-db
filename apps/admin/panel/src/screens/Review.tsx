/**
 * One coffee: its editable card and photos, the similar coffees to compare
 * with, and every action on it. Each action is one request (two for "Save &
 * approve"), always with the version on screen as If-Match.
 */
import { AdminApiError, type CoffeeDetail, type MergeRequest, type PhotoSide } from '@coffee-db/data';
import { rejectReason, type CoffeeSubmission } from '@coffee-db/core-ts';
import { Badge, Button, CoffeeForm, ConfirmDialog, Dialog, Notice, PageHeader, SafeLink, Section, StatusBadge, TextField } from '@coffee-db/ui';
import { useRef, useState, type ReactNode } from 'react';
import { date } from '../format.ts';
import { DuplicateNotice, duplicateOf, type Duplicate } from '../duplicate.tsx';
import { Icon } from '../icons.tsx';
import { useShortcuts } from '../keys.ts';
import { useLeaveGuard } from '../leave-guard.tsx';
import { defaultsOf } from '../merge.ts';
import { useLoad, usePanel } from '../panel.ts';
import { Photo } from '../photo.tsx';
import { openItem } from '../queue-item.ts';
import { go, href } from '../router.ts';
import { RejectDialog } from '../reject-dialog.tsx';
import { useFindRoasters } from '../roaster-picker.tsx';
import { PhotoUpload, photoProblem, photoToSend } from '../upload.tsx';
import { Sender } from '../sender.tsx';
import { Loading, ROW_LINK } from '../ui.tsx';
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
  const { client, handle, queue, toast, changed } = usePanel();
  const card = useLoad(() => client.getCoffee(id), id);
  const [other, setOther] = useState<CoffeeDetail>();
  const [otherId, setOtherId] = useState('');
  const [dialog, setDialog] = useState<'reject' | 'delete' | 'erase' | 'restore' | 'merge' | 'help' | 'remove-front' | 'remove-back'>();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<string>();
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const [refused, setRefused] = useState<string[]>([]);
  const approveAfterSave = useRef(false);
  const [photos, setPhotos] = useState(0);
  useShortcuts();
  const findRoasters = useFindRoasters();
  const guard = useLeaveGuard(dirty);

  const detail = card.data;

  /** The coffee before or after this one in the queue, without asking for the queue again. */
  const neighbour = (step: 1 | -1) => {
    const items = queue.current?.items ?? [];
    const at = items.findIndex((item) => item.id === id);
    return at < 0 ? undefined : items[at + step];
  };

  /** After a decision: on to the next pending one, or stay here if it did not come from the queue. */
  const done = (text: string) => {
    changed();
    toast(text);
    guard.release();
    const page = queue.current;
    if (page === null || !page.items.some((item) => item.id === id)) {
      setOther(undefined);
      card.reload();
      return;
    }
    const next = neighbour(1) ?? neighbour(-1);
    queue.current = { ...page, items: page.items.filter((item) => item.id !== id) };
    if (next === undefined) go('queue');
    else openItem(next);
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
    return card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>;
  }
  const { coffee, similar, barcodes } = detail;
  const at = coffee.updatedAt;
  const status = coffee.status;

  const submit = (body: CoffeeSubmission) => {
    const approve = approveAfterSave.current;
    run(async () => {
      const saved = await client.updateCoffee(id, body, at);
      changed();
      if (!approve) {
        toast('Saved.');
        guard.release();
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
      const photo = await photoToSend(file);
      if (photo === null) {
        setMessage('This photo could not be made small enough. Try another one.');
        return;
      }
      await client.putPhoto(id, side, photo, at);
      changed();
      setPhotos((n) => n + 1);
      toast('Photo replaced.');
      card.reload();
    });
  };

  const removePhoto = (side: PhotoSide) =>
    run(async () => {
      await client.deletePhoto(id, side, at);
      changed();
      toast('Photo removed.');
      card.reload();
    });

  const restore = () =>
    run(async () => {
      const result = await client.restore(id, at);
      changed();
      const lost = result.barcodesTaken ?? [];
      if (lost.length === 0) toast('Restored.');
      else setMessage(`Restored. These barcodes now belong to another coffee: ${lost.join(', ')}`);
      card.reload();
    });

  const erase = () =>
    run(async () => {
      await client.eraseCoffee(id, at);
      changed();
      guard.release();
      toast('Deleted forever.');
      go('catalog');
    });

  const resolve = (reportId: string) =>
    run(async () => {
      await client.resolveReport(reportId);
      changed();
      toast('Resolved.');
      // Half-written changes stay: only the list of reports moves.
      if (dirty) card.set({ ...detail, reports: detail.reports.filter((report) => report.id !== reportId) });
      else card.reload();
    });

  const startMerge = () => {
    if (other !== undefined) setDialog('merge');
    else setMessage('Choose a coffee to compare with first.');
  };

  const editable = status !== 'merged';
  const open = status === 'pending' || status === 'approved';

  const why = status === 'rejected' ? rejectReason(coffee.rejectReason) : undefined;

  const position = (queue.current?.items ?? []).findIndex((item) => item.id === id);

  return (
    <>
      {position < 0 ? null : (
        <nav aria-label="Breadcrumb" className="-mb-2 flex items-center gap-1.5 text-sm text-stone-600">
          <a href={href('queue')}>Queue</a>
          <Icon name="right" className="size-3.5" />
          <span>
            {position + 1} of {queue.current?.items.length}
          </span>
        </nav>
      )}
      <PageHeader
        title={coffee.name}
        badges={
          <>
            <StatusBadge status={status} />
            {why === undefined ? null : (
              <span className="text-sm font-normal tracking-normal break-words text-stone-600">
                {why.label}
                {coffee.rejectNote === null ? '' : ` “${coffee.rejectNote}”`}
              </span>
            )}
            {detail.roaster?.status === 'pending' ? <Badge tone="blue">new roaster</Badge> : null}
            {coffee.status === 'pending' && coffee.offensiveWords !== null ? <Badge tone="red">⚠ Offensive words: {coffee.offensiveWords.join(', ')}</Badge> : null}
          </>
        }
        description={detail.roaster === null ? undefined : `Roaster: ${detail.roaster.name}`}
        actions={
          <>
            <Button data-key="k" disabled={neighbour(-1) === undefined} onClick={() => openItem(neighbour(-1))}>
              <Icon name="left" />
              Previous
              <Key>K</Key>
            </Button>
            <Button data-key="j" disabled={neighbour(1) === undefined} onClick={() => openItem(neighbour(1))}>
              Next
              <Key>J</Key>
              <Icon name="right" />
            </Button>
            <Button data-key="?" aria-label="?" title="Keyboard shortcuts" onClick={() => setDialog('help')}>
              ?
            </Button>
          </>
        }
      />

      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 shadow-sm backdrop-blur">
        {status === 'pending' ? (
          <>
            <Button data-key="a" variant="success" disabled={busy || dirty} onClick={() => run(async () => void (await client.approve(id, at), done('Approved.')))}>
              <Icon name="check" />
              Approve
              <Key>A</Key>
            </Button>
            <Button data-key="e" variant="primary" disabled={busy} onClick={() => save(true)}>
              Save &amp; approve
              <Key>E</Key>
            </Button>
            <Button data-key="r" variant="dangerOutline" disabled={busy} onClick={() => setDialog('reject')}>
              Reject
              <Key>R</Key>
            </Button>
            <span aria-hidden="true" className="mx-1 h-6 w-px bg-stone-200" />
          </>
        ) : null}
        {editable ? (
          <Button disabled={busy} onClick={() => save(false)}>
            Save
          </Button>
        ) : null}
        {open ? (
          <Button data-key="m" disabled={busy} onClick={startMerge}>
            <Icon name="merge" />
            Merge with…
            <Key>M</Key>
          </Button>
        ) : null}
        {status === 'rejected' || status === 'deleted' ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => (status === 'rejected' ? setDialog('restore') : restore())}
          >
            Restore
          </Button>
        ) : null}
        {status === 'pending' || status === 'approved' || status === 'rejected' ? (
          <Button variant="ghost" className="ml-auto text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:text-red-400" disabled={busy} onClick={() => setDialog('delete')}>
            <Icon name="trash" />
            Delete
          </Button>
        ) : null}
        {status === 'deleted' ? (
          <Button variant="ghost" className="ml-auto text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:text-red-400" disabled={busy} onClick={() => setDialog('erase')}>
            <Icon name="trash" />
            Delete forever
          </Button>
        ) : null}
      </div>

      {dirty && status === 'pending' ? <Notice kind="warning">There are unsaved changes: use Save &amp; approve.</Notice> : null}
      {message === undefined ? null : <Notice>{message}</Notice>}
      {card.error === undefined ? null : <Notice kind="error">{card.error}</Notice>}
      {duplicate === undefined ? null : <DuplicateNotice duplicate={duplicate} />}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          {detail.reports.length === 0 ? null : (
            <section className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50/60 p-5">
              <h3 className="text-base font-semibold text-red-900 dark:text-red-400">{detail.reports.length === 1 ? '1 open report' : `${detail.reports.length} open reports`}</h3>
              <ul className="flex flex-col divide-y divide-red-200/70 text-sm">
                {detail.reports.map((report) => (
                  <li key={report.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="red">{report.reason}</Badge>
                        <span className="text-xs text-stone-600">
                          {date(report.createdAt)} · <Sender uid={report.createdBy} />
                        </span>
                      </div>
                      {report.text === null ? null : <p className="break-words text-stone-900">{report.text}</p>}
                    </div>
                    <Button disabled={busy} onClick={() => resolve(report.id)}>
                      Resolve
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Section title="About this submission">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Fact name="Author">
                {coffee.createdBy === null ? (
                  '—'
                ) : (
                  <a className="break-all" href={href('users', coffee.createdBy)}>
                    {coffee.createdBy}
                  </a>
                )}
              </Fact>
              <Fact name="Sent">
                {date(coffee.createdAt)} ({coffee.createdVia})
              </Fact>
              <Fact name="Changed">
                {date(coffee.updatedAt)} ·{' '}
                <a className="underline" href={`${href('audit')}?coffee=${id}`}>
                  History
                </a>
              </Fact>
              <Fact name="Barcodes">{barcodes.length === 0 ? '—' : <span className="font-mono">{barcodes.join(', ')}</span>}</Fact>
              {coffee.productUrl === null ? null : (
                <Fact name="Product page">
                  <SafeLink url={coffee.productUrl} />
                </Fact>
              )}
              {coffee.mergedInto === null ? null : (
                <Fact name="Merged into">
                  <a className="break-all" href={href('coffee', coffee.mergedInto)}>
                    {coffee.mergedInto}
                  </a>
                </Fact>
              )}
            </dl>
          </Section>
          <Section title="Photos">
            <div className="flex flex-wrap gap-4">
              {(['front', 'back'] as const).map((side) => (
                <div key={side} className="flex w-48 flex-col gap-2.5">
                  <Photo id={id} side={side} present={side === 'front' ? coffee.hasFrontPhoto : coffee.hasBackPhoto} of={side === 'front' ? coffee.frontPhotoOf : null} version={photos} />
                  {status === 'approved' ? <PhotoUpload side={side} disabled={busy} onPick={(file) => replacePhoto(side, file)} /> : null}
                  {open && (side === 'front' ? coffee.hasFrontPhoto : coffee.hasBackPhoto) ? (
                    <Button variant="dangerOutline" className="py-1.5! text-xs!" disabled={busy} onClick={() => setDialog(`remove-${side}`)}>
                      <Icon name="trash" className="size-3.5 shrink-0" />
                      Remove {side} photo
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
            <p className="text-xs text-stone-600">
              {status === 'approved' ? 'JPG, PNG or WebP. It is resized to WebP up to 120 KB and published with the next publication.' : 'Photos can be replaced once the coffee is approved.'}
            </p>
          </Section>
          <CoffeeForm
            key={`${id}:${at}`}
            formId={FORM}
            defaultValues={defaultsOf(detail)}
            errors={refused}
            findRoasters={findRoasters}
            onDirtyChange={setDirty}
            onSubmit={submit}
            readOnlyFields={editable ? [] : ['name', 'roasterName', 'description', 'productUrl', 'edition']}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-5 xl:sticky xl:top-20">
          <Section title="Similar coffees">
            <p className="-mt-2 text-sm text-stone-600">Compare side by side before deciding. Merging keeps the fields you choose.</p>
            {similar.length === 0 ? <p className="text-sm">None found for this roaster.</p> : null}
            {similar.length === 0 ? null : (
              <ul className="flex flex-col divide-y divide-stone-100 rounded-lg border border-stone-200">
                {similar.map((found) => (
                  <li key={found.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 p-3 text-sm">
                    <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
                      <a className={ROW_LINK} href={href('coffee', found.id)}>
                        {found.name}
                      </a>
                      <span className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
                        <StatusBadge status={found.status} />
                        <span>similar {found.reason}</span>
                        {found.dismissed ? <span>the author said it is another one</span> : null}
                      </span>
                    </div>
                    <Button disabled={busy} aria-pressed={other?.coffee.id === found.id} className="aria-pressed:border-brand-700 aria-pressed:bg-brand-100 aria-pressed:text-brand-800 dark:aria-pressed:text-brand-400" onClick={() => compare(found.id)}>
                      Compare
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const wanted = otherId.trim();
                if (UUID.test(wanted) && wanted !== id) compare(wanted);
                else setMessage('That is not the id of another coffee.');
              }}
            >
              <div className="flex-1">
                <TextField label="Compare with the coffee id" value={otherId} onChange={(event) => setOtherId(event.target.value)} />
              </div>
              <Button type="submit" disabled={busy}>
                Compare id
              </Button>
            </form>
          </Section>
          {other === undefined ? null : (
            <Section title={`Side by side with “${other.coffee.name}”`}>
              <CompareTable source={detail} target={other} />
            </Section>
          )}
        </div>
      </div>

      <RejectDialog
        open={dialog === 'reject'}
        onClose={() => setDialog(undefined)}
        onReject={(rejection) => run(async () => void (await client.reject(id, at, rejection), done('Rejected.')))}
      />
      <ConfirmDialog
        open={dialog === 'erase'}
        title={`Delete “${coffee.name}” forever?`}
        // eslint-disable-next-line no-restricted-syntax -- the words of a button, not SQL.
        confirmLabel="Delete forever"
        danger
        typeToConfirm={coffee.name}
        onClose={() => setDialog(undefined)}
        onConfirm={erase}
      >
        <p className="text-sm">Its data, photos and reports are erased. This cannot be undone.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Delete “${coffee.name}”?`}
        confirmLabel="Delete"
        danger
        onClose={() => setDialog(undefined)}
        onConfirm={() =>
          run(async () => {
            await client.remove(id, at);
            changed();
            toast('Deleted.');
            card.reload();
          })
        }
      />
      <ConfirmDialog open={dialog === 'restore'} title={`Restore “${coffee.name}”?`} confirmLabel="Restore" onClose={() => setDialog(undefined)} onConfirm={restore}>
        <p className="text-sm">It was rejected. Restoring it approves it and puts it in the catalog.</p>
      </ConfirmDialog>
      {(['front', 'back'] as const).map((side) => (
        <ConfirmDialog
          key={side}
          open={dialog === `remove-${side}`}
          title={`Remove the ${side} photo?`}
          confirmLabel="Remove"
          danger
          onClose={() => setDialog(undefined)}
          onConfirm={() => removePhoto(side)}
        >
          <p className="text-sm">It disappears from the app with the next publication.</p>
        </ConfirmDialog>
      ))}
      {other === undefined ? null : (
        <MergeDialog open={dialog === 'merge'} source={detail} target={other} onMerge={merge} onClose={() => setDialog(undefined)} />
      )}
      {guard.dialog}
      <Dialog open={dialog === 'help'} title="Shortcuts" onClose={() => setDialog(undefined)}>
        <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-2 text-sm">
          {SHORTCUTS.map(([key, text]) => (
            <div key={key} className="contents">
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 flex justify-end">
          <Button onClick={() => setDialog(undefined)}>Close</Button>
        </div>
      </Dialog>
    </>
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
