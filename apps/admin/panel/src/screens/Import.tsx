/**
 * Upload coffees of a Brewari backup (block 13). The file is read here and
 * never sent: only the catalog fields of the ticked rows are, one coffee per
 * request, and the photo only if its box is ticked.
 */
import { catalog, enumLabel, isCatalogBarcode, type CoffeeSubmission, type EnumName } from '@coffee-db/core-ts';
import { AdminApiError, type ImportCheck, type ImportItem } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Notice, PageHeader, Section } from '@coffee-db/ui';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackupError, MAX_COFFEES, MAX_FILE_BYTES, parseBackup, type BackupPhoto, type BackupRow } from '../import/parse.ts';
import { photoBlob, toWebp } from '../import/webp.ts';
import { describeError } from '../messages.ts';
import { useLeaveGuard } from '../leave-guard.tsx';
import { usePanel } from '../panel.ts';
import { Icon } from '../icons.tsx';
import { href } from '../router.ts';
import { FileButton, Loading, TABLE, TABLE_BOX } from '../ui.tsx';

const CHECK_SIZE = 20;

interface Row extends BackupRow {
  check?: ImportCheck;
  upload: boolean;
  withPhoto: boolean;
}

interface Outcome {
  /** The coffee and, if asked for, its photo are in: it is not sent again. */
  done: boolean;
  text: string;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new BackupError('The file could not be read.'));
    reader.readAsText(file);
  });
}

/** Already in the catalog, imported before, or repeated in the file. */
const isThere = (row: Row) => row.repeats !== undefined || row.check?.state === 'exists' || row.check?.state === 'imported';
/**
 * In the catalog already (not just repeated in the file): its data is never
 * sent again and stays as it is; only its photo can be added.
 */
const inCatalog = (row: Row) => row.repeats === undefined && row.check?.coffee !== undefined && (row.check.state === 'exists' || row.check.state === 'imported');
/** Can be ticked: it has data and is not a repeat of another row of the file. */
const uploadable = (row: Row) => row.submission !== undefined && row.repeats === undefined;
const canPhoto = (row: Row) => uploadable(row) && row.photo !== undefined;
/** Ticked by default: never what may come from Open Food Facts, nor what is there already. */
const suggested = (row: Row) => uploadable(row) && !isThere(row) && !row.mayBeOff;

const tick = (row: Row, value: boolean): Row => ({ ...row, upload: value && uploadable(row), withPhoto: value && canPhoto(row) });
/** A new coffee's photo needs the coffee: ticking its photo ticks it, unticking it unticks its photo. */
const tickUpload = (row: Row, value: boolean): Row => ({ ...row, upload: value && uploadable(row), withPhoto: inCatalog(row) ? row.withPhoto : row.withPhoto && value });
const tickPhoto = (row: Row, value: boolean): Row => ({ ...row, withPhoto: value && canPhoto(row), upload: inCatalog(row) ? row.upload : row.upload || (value && canPhoto(row)) });
/** What is sent for a row: a new coffee's data, and the photo. */
const sendsData = (row: Row) => row.upload && !inCatalog(row);
const sends = (row: Row) => sendsData(row) || row.withPhoto;

/** Errors after which every next request would fail the same way. */
const stopsAll = (error: unknown) => error instanceof AdminApiError && [0, 401, 403, 429, 500, 503].includes(error.status);

export function Import() {
  const { client, handle, changed } = usePanel();
  const [rows, setRows] = useState<Row[]>();
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(new Map());
  const [published, setPublished] = useState<string>();
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggleDetails = (key: string) =>
    setOpened((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const stop = useRef(false);
  /** The upload under way created or changed something. */
  const wrote = useRef(false);

  // Leaving the screen stops the upload.
  useEffect(() => {
    stop.current = false;
    return () => {
      stop.current = true;
    };
  }, []);

  const load = async (file: File) => {
    setRows(undefined);
    setOutcomes(new Map());
    setOpened(new Set());
    setPublished(undefined);
    setMessage(undefined);
    if (file.size > MAX_FILE_BYTES) {
      setMessage('The file is larger than 200 MB.');
      return;
    }
    setLoading(true);
    try {
      const backup = await parseBackup(await readFile(file));
      const items: ImportItem[] = backup.rows.flatMap((row) =>
        row.submission === undefined
          ? []
          : [{ key: row.key, id: row.submission.id, name: row.submission.name, roaster: row.roaster, barcodes: row.submission.packages.flatMap((p) => (p.barcode !== undefined && isCatalogBarcode(p.barcode) ? [p.barcode] : [])).slice(0, 10) }],
      );
      const checks = new Map<string, ImportCheck>();
      for (let i = 0; i < items.length; i += CHECK_SIZE) {
        const answer = await client.checkImport(items.slice(i, i + CHECK_SIZE));
        for (const check of answer.items) checks.set(check.key, check);
      }
      setTruncated(backup.truncated);
      setRows(
        backup.rows.map((found) => {
          const check = checks.get(found.key);
          const row: Row = { ...found, upload: false, withPhoto: false, ...(check === undefined ? {} : { check }) };
          return tick(row, suggested(row));
        }),
      );
    } catch (error) {
      setMessage(error instanceof BackupError ? error.message : handle(error));
    } finally {
      setLoading(false);
    }
  };

  const sendPhoto = async (id: string, photo: BackupPhoto, updatedAt: number): Promise<string | undefined> => {
    let blob: Blob | null;
    try {
      blob = await toWebp(photoBlob(photo));
    } catch {
      return 'photo could not be read, skipped';
    }
    if (blob === null) return 'photo too large, skipped';
    await client.putPhoto(id, 'front', blob, updatedAt);
    wrote.current = true;
    return undefined;
  };

  /** The photo of a coffee already in the catalog, unless it has one: its data stays as it is. */
  const addPhoto = async (id: string, photo: BackupPhoto): Promise<Outcome> => {
    const { coffee } = await client.getCoffee(id);
    if (coffee.hasFrontPhoto) return { done: true, text: '✔ already has a photo, kept' };
    const skipped = await sendPhoto(id, photo, coffee.updatedAt);
    return skipped === undefined ? { done: true, text: '✔ photo added' } : { done: false, text: skipped };
  };

  const upload = async (queue: Row[]) => {
    setConfirming(false);
    setMessage(undefined);
    setPublished(undefined);
    stop.current = false;
    wrote.current = false;
    setProgress({ done: 0, total: queue.length });
    const record = (key: string, outcome: Outcome) => setOutcomes((now) => new Map(now).set(key, outcome));
    let done = 0;
    for (const row of queue) {
      if (stop.current) break;
      let what: string | undefined;
      try {
        const there = inCatalog(row) ? row.check?.coffee : undefined;
        if (there !== undefined) {
          // Only sent with its photo ticked.
          record(row.key, await addPhoto(there.id, row.photo!));
          done += 1;
          setProgress({ done, total: queue.length });
          continue;
        }
        // Only rows with a submission can be ticked.
        const saved = await client.importCoffee(row.submission!);
        if (saved.already !== true) wrote.current = true;
        what = saved.already === true ? '✔ already imported' : '✔ created';
        const skipped = row.withPhoto && row.photo !== undefined ? await sendPhoto(saved.id, row.photo, saved.updatedAt) : undefined;
        record(row.key, { done: true, text: skipped === undefined ? what : `${what}, ${skipped}` });
      } catch (error) {
        const reason = describeError(error);
        record(row.key, { done: false, text: what === undefined ? `✖ ${reason}` : `${what}, ✖ photo: ${reason}` });
        if (stopsAll(error)) {
          setMessage(handle(error));
          break;
        }
      }
      done += 1;
      setProgress({ done, total: queue.length });
    }
    setProgress(undefined);
    if (wrote.current) changed();
  };

  const publish = () => {
    client.publish().then(
      () => {
        changed();
        setPublished('Publication requested. It runs in a few minutes.');
      },
      (error: unknown) => setMessage(handle(error)),
    );
  };

  const change = (key: string, update: (row: Row) => Row) => setRows((now) => now?.map((row) => (row.key === key ? update(row) : row)));
  const all = (update: (row: Row) => Row) => setRows((now) => now?.map(update));
  const pending = (rows ?? []).filter((row) => sends(row) && outcomes.get(row.key)?.done !== true);
  const coffees = (rows ?? []).filter(sendsData).length;
  const photos = (rows ?? []).filter((row) => row.withPhoto).length;
  const pendingCoffees = pending.filter(sendsData).length;
  const pendingPhotos = pending.filter((row) => row.withPhoto).length;
  const pendingThere = pending.filter(inCatalog).length;
  const busy = progress !== undefined;
  const guard = useLeaveGuard(busy, { title: 'Leave while uploading?', text: 'The upload stops. What is already uploaded stays.' });

  return (
    <>
      <PageHeader title="Import" description="Adds coffees from a Brewari backup as approved. Pick the file, check each row, then upload." />
      <Notice kind="warning">Only upload data you wrote from the bag and photos you took. Nothing copied from Open Food Facts or roaster websites.</Notice>
      <Section>
        <div className="flex flex-wrap items-center gap-3">
          <FileButton label="Choose a Brewari backup (.json)" accept=".json,application/json" disabled={loading || busy} onPick={(file) => void load(file)} />
          <span className="text-sm text-stone-600">A catalog exported from this panel (Catalog → Export catalog) works too.</span>
        </div>
      </Section>
      {loading ? <Loading>Reading and checking…</Loading> : null}
      {message === undefined ? null : <Notice kind="error">{message}</Notice>}
      {truncated ? <Notice>The file has more than {MAX_COFFEES} coffees: only the first {MAX_COFFEES} are listed.</Notice> : null}
      {rows === undefined ? null : (
        <>
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white/95 px-3 py-2.5 shadow-sm backdrop-blur">
            <Button disabled={busy} onClick={() => all((row) => tick(row, true))}>
              Select all
            </Button>
            <Button disabled={busy} onClick={() => all((row) => tick(row, false))}>
              Select none
            </Button>
            <span className="text-sm font-medium text-stone-700">
              To upload: {coffees} new {coffees === 1 ? 'coffee' : 'coffees'}, {photos} {photos === 1 ? 'photo' : 'photos'}
            </span>
            <Button variant="primary" className="ml-auto" disabled={busy || pending.length === 0} onClick={() => setConfirming(true)}>
              <Icon name="upload" />
              Upload selected
            </Button>
          </div>
          <p className="text-xs text-stone-600">
            Coffees already in the catalog keep their data: for them only the photo is uploaded, and only if they have none. A new coffee’s photo goes with the coffee. “Select all” also ticks rows with ⚠: check them. Repeated rows are left out.
          </p>
          {progress === undefined ? null : (
            <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm shadow-xs">
              <progress aria-label="Upload progress" value={progress.done} max={progress.total} className="h-2 flex-1 accent-brand-700" />
              {progress.done} / {progress.total}
              <Button
                onClick={() => {
                  stop.current = true;
                }}
              >
                Stop
              </Button>
            </div>
          )}
          {!busy && [...outcomes.values()].some((outcome) => outcome.done) ? (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
              <Button variant="primary" onClick={publish}>
                Publish now
              </Button>
              {published === undefined ? null : <span role="status">{published}</span>}
            </div>
          ) : null}
          <div className={`${TABLE_BOX} @container`}>
          <table className={`${TABLE} min-w-[56rem] [&_td]:align-top`}>
            <thead>
              <tr>
                <th>
                  <HeaderBox label="Upload" rows={rows.filter(uploadable)} on={(row) => row.upload} disabled={busy} onChange={(value) => all((row) => tickUpload(row, value))} />
                </th>
                <th>
                  <HeaderBox label="Photo" rows={rows.filter(canPhoto)} on={(row) => row.withPhoto} disabled={busy} onChange={(value) => all((row) => tickPhoto(row, value))} />
                </th>
                <th>Picture</th>
                <th>Name</th>
                <th>Roaster</th>
                <th>Barcode</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Fragment key={row.key}>
                  <tr className={`${sends(row) ? 'bg-brand-50' : ''} ${opened.has(row.key) ? '[&>td]:border-b-0!' : ''}`}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Upload ${row.name}`}
                        checked={row.upload}
                        disabled={busy || !uploadable(row)}
                        onChange={(event) => change(row.key, (now) => tickUpload(now, event.target.checked))}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Photo of ${row.name}`}
                        checked={row.withPhoto}
                        disabled={busy || !canPhoto(row)}
                        onChange={(event) => change(row.key, (now) => tickPhoto(now, event.target.checked))}
                      />
                    </td>
                    <td>{row.photo === undefined ? '—' : <Thumbnail photo={row.photo} name={row.name} />}</td>
                    <td className="font-medium">
                      {row.name}
                      {row.submission === undefined ? null : (
                        <button
                          type="button"
                          aria-expanded={opened.has(row.key)}
                          onClick={() => toggleDetails(row.key)}
                          className="mt-0.5 -ml-0.5 flex cursor-pointer items-center gap-0.5 text-xs font-normal text-brand-700 hover:underline dark:text-brand-400"
                        >
                          <span className={`transition-transform [&_svg]:size-3.5 ${opened.has(row.key) ? 'rotate-90' : ''}`}>
                            <Icon name="right" />
                          </span>
                          Details
                        </button>
                      )}
                    </td>
                    <td>{row.roaster}</td>
                    <td>{row.barcode}</td>
                    <td>
                      <Notes row={row} outcome={outcomes.get(row.key)} />
                    </td>
                  </tr>
                  {row.submission !== undefined && opened.has(row.key) ? (
                    <tr className="bg-stone-50">
                      <td colSpan={7} className="p-0!">
                        <Details coffee={row.submission} photo={row.photo} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Upload ${pendingCoffees} new ${pendingCoffees === 1 ? 'coffee' : 'coffees'} as approved and ${pendingPhotos} ${pendingPhotos === 1 ? 'photo' : 'photos'}?`}
        confirmLabel="Upload"
        onClose={() => setConfirming(false)}
        onConfirm={() => void upload(pending)}
      >
        {pendingThere === 0 ? null : (
          <p className="text-sm">
            {pendingThere} of the photos are for coffees already in the catalog: each is added only if the coffee has none. Their data is not changed.
          </p>
        )}
        {pending.some((row) => row.mayBeOff) ? (
          <p className="text-sm">⚠ {pending.filter((row) => row.mayBeOff).length} of them may come from Open Food Facts: upload only data and photos that are yours.</p>
        ) : null}
      </ConfirmDialog>
      {guard.dialog}
    </>
  );
}

/** A column's own box: ticks or unticks it for every row; half-ticked when only some are. */
function HeaderBox({ label, rows, on, disabled, onChange }: { label: string; rows: Row[]; on: (row: Row) => boolean; disabled: boolean; onChange: (value: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const ticked = rows.filter(on).length;
  const every = rows.length > 0 && ticked === rows.length;
  useLayoutEffect(() => {
    if (ref.current !== null) ref.current.indeterminate = ticked > 0 && !every;
  }, [ticked, every]);
  return (
    <label className="inline-flex items-center gap-2">
      <input ref={ref} type="checkbox" aria-label={`${label}: all`} checked={every} disabled={disabled || rows.length === 0} onChange={() => onChange(!every)} />
      {label}
    </label>
  );
}

const coffeeLink = (id: string, name: string) => (
  <a href={href('coffee', id)} target="_blank" rel="noopener" className="underline">
    {name}
  </a>
);

function Notes({ row, outcome }: { row: Row; outcome: Outcome | undefined }) {
  const { check } = row;
  return (
    <div className="flex flex-col items-start gap-1">
      {outcome === undefined ? null : <span className={`font-medium ${outcome.done ? 'text-emerald-800 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>{outcome.text}</span>}
      {row.errors.map((error) => (
        <span key={error} className="text-red-700 dark:text-red-400">
          {error}
        </span>
      ))}
      {check?.state === 'new' ? <Badge tone="green">new</Badge> : null}
      {check?.state === 'imported' ? <Badge>already imported</Badge> : null}
      {check?.state === 'exists' && check.coffee !== undefined ? (
        <span>
          <Badge tone="amber">already in catalog</Badge> {coffeeLink(check.coffee.id, check.coffee.name)}
        </span>
      ) : null}
      {check?.similar?.map((similar) => (
        <span key={similar.id}>similar to {coffeeLink(similar.id, similar.name)}</span>
      ))}
      {row.repeats === undefined ? null : <span>repeated in this file ({row.repeats})</span>}
      {row.mayBeOff ? <span className="text-amber-800 dark:text-amber-400">⚠ May come from Open Food Facts: check the data and photo are yours</span> : null}
    </div>
  );
}

const label = (name: EnumName, value: string | undefined) => (value === undefined ? undefined : (enumLabel(name, value) ?? value));
const country = (code: string) => catalog.countries.find((entry) => entry.code === code)?.name ?? code;
const joined = (parts: readonly (string | undefined)[], by = ', ') => parts.filter((part) => part !== undefined && part !== '').join(by);

type Field = [string, string | undefined];

function Fields({ title, fields }: { title: string; fields: Field[] }) {
  const shown = fields.filter(([, value]) => value !== undefined && value !== '');
  return shown.length === 0 ? null : (
    <section className="min-w-0 break-inside-avoid pb-5">
      <h4 className="mb-2 text-xs font-semibold text-stone-900">{title}</h4>
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        {shown.map(([name, value], i) => (
          <Fragment key={i}>
            <dt className="text-stone-500">{name}</dt>
            <dd className="wrap-break-word whitespace-pre-line text-stone-900">{value}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}

function originFields(origin: CoffeeSubmission['origins'][number]): Field[] {
  const { altitudeMin: low, altitudeMax: high } = origin;
  return [
    ['Country', country(origin.countryCode)],
    ['Region', origin.region],
    ['Producer', origin.producer],
    ['Washing station', origin.washingStation],
    ['Altitude', low === undefined && high === undefined ? undefined : `${joined([low?.toString(), high?.toString()], '–')} masl`],
    ['Varieties', joined(origin.varieties)],
    ['Harvest', origin.harvest],
    ['Process', joined([label('process', origin.process), origin.processDetail], ' · ')],
  ];
}

/** Everything that would be uploaded for one row, to check it before ticking: across the whole table, under the row. */
function Details({ coffee, photo }: { coffee: CoffeeSubmission; photo: BackupPhoto | undefined }) {
  const many = coffee.origins.length > 1;
  return (
    <div className="sticky left-0 w-[100cqw]">
      <div className="flex flex-col gap-5 border-t border-stone-100 px-4 py-5 text-[0.8125rem] leading-5 @3xl:flex-row @3xl:gap-7">
        {photo === undefined ? null : (
          <div className="shrink-0 [&_img]:mt-0 [&_img]:max-h-64 [&_img]:w-44">
            <Thumbnail photo={photo} name={`${coffee.name}, large`} large />
          </div>
        )}
        <div className="-mb-5 min-w-0 flex-1">
          <div className="gap-8 @2xl:columns-2">
            <Fields
              title="Coffee"
              fields={[
                ['Edition', coffee.edition],
                ['Limited edition', coffee.limitedEdition ? 'Yes' : undefined],
                ['Discontinued', coffee.discontinued ? 'Yes' : undefined],
                ['Composition', label('composition', coffee.composition)],
                ['Roast', label('roastLevel', coffee.roastLevel)],
                ['Best for', joined(coffee.bestFor.map((value) => label('bestFor', value)))],
                ['Species', label('species', coffee.species)],
                ['Arabica', coffee.arabicaPercent === undefined ? undefined : `${coffee.arabicaPercent}%`],
                ['Decaf', coffee.isDecaf ? 'Yes' : undefined],
                ['Decaf method', label('decafMethod', coffee.decafMethod)],
                ['Specialty', coffee.isSpecialty ? 'Yes' : undefined],
                ['SCA score', coffee.scaScore?.toString()],
                ['Roaster notes', joined(coffee.roasterNotes)],
                ['Certifications', joined(coffee.certifications.map((value) => label('certification', value)))],
                ['Importer', coffee.importer],
              ]}
            />
            {coffee.origins.map((origin, i) => (
              <Fields
                key={i}
                title={joined([many ? `Origin ${i + 1}` : 'Origin', origin.percent === undefined ? undefined : `${origin.percent}%`], ' · ')}
                fields={originFields(origin)}
              />
            ))}
            <Fields
              title={coffee.packages.length > 1 ? 'Packages' : 'Package'}
              fields={coffee.packages.map((p) => [p.weightG === undefined ? '—' : `${p.weightG} g`, joined([label('form', p.form), p.barcode], ' · ')])}
            />
          </div>
          <Fields title="From the roaster" fields={[['Description', coffee.description], ['Product link', coffee.productUrl]]} />
        </div>
      </div>
    </div>
  );
}

/** A `blob:` address: the panel's CSP allows no `data:` images. */
function Thumbnail({ photo, name, large = false }: { photo: BackupPhoto; name: string; large?: boolean }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let made: string;
    try {
      made = URL.createObjectURL(photoBlob(photo));
    } catch {
      return;
    }
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [photo]);
  return url === undefined ? <span>—</span> : <img src={url} alt={`Photo of ${name}`} className={large ? 'mt-2 max-h-96 max-w-sm rounded-lg border border-stone-200' : 'size-12 rounded-md border border-stone-200 object-cover'} />;
}
