/** Roasters: search, edit, merge two that are the same and delete one with all its coffees. */
import { AdminApiError, type CoffeeStatus, type PhotoPermission, type RoasterDetail, type RoasterListItem } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, countryName, Empty, Notice, PageHeader, SafeLink, safeUrl, Section, Select, TextField, Segmented } from '@coffee-db/ui';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useDebounced } from '../debounce.ts';
import { useAction } from '../action.ts';
import { CoffeeRows, LoadMoreWhenSeen, STATUSES } from '../coffee-rows.tsx';
import { publishedThumbs } from '../thumb.tsx';
import { useLeaveGuard } from '../leave-guard.tsx';
import { usePages } from '../pages.ts';
import { useLoad, usePanel } from '../panel.ts';
import { Icon } from '../icons.tsx';
import { go, href, setHashQuery, useHashQuery } from '../router.ts';
import { Loading, ROW_LINK, SECOND_LINE, STACKED, TABLE, TABLE_BOX } from '../ui.tsx';

function RoasterList({ items, onPick }: { items: RoasterListItem[]; onPick?: ((roaster: RoasterListItem) => void) | undefined }) {
  return (
    <ul className="flex flex-col divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white text-sm shadow-xs">
      {items.map((roaster) => (
        <li key={roaster.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-stone-50">
          <a className={`${ROW_LINK} break-all`} href={href('roasters', roaster.id)}>
            {roaster.name}
          </a>
          {roaster.isNew ? <Badge tone="amber">pending</Badge> : null}
          {onPick === undefined ? null : (
            <Button className="ml-auto" onClick={() => onPick(roaster)}>
              Pick
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Roasters can be anywhere; the form's map only has the producing countries. */
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
export const countryOf = (code: string) => countryName.get(code) ?? regionNames.of(code) ?? code;

/** The website's domain, linked. */
function Website({ url }: { url: string | null }) {
  if (url === null) return '—';
  const href = safeUrl(url);
  if (href === null) return <span className="break-all">{url}</span>;
  return (
    <a className="break-all underline max-sm:block max-sm:truncate" href={href} rel="noopener noreferrer" target="_blank">
      {new URL(href).hostname.replace(/^www\./, '')}
    </a>
  );
}

/** The Roasters screen: the same rows as RoasterList, with what the admin compares. */
function RoasterTable({ items }: { items: RoasterListItem[] }) {
  return (
    <div className={TABLE_BOX}>
      <table className={`${TABLE} ${STACKED} max-sm:[&_tbody_tr]:grid-cols-[auto_minmax(0,1fr)_auto]`}>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Country</th>
            <th scope="col">Website</th>
            <th scope="col" className="text-right">
              Coffees
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((roaster) => (
            <tr key={roaster.id}>
              <td className="max-sm:col-span-2 max-sm:row-start-1">
                <span className="flex items-center gap-3">
                  <a className={ROW_LINK} href={href('roasters', roaster.id)}>
                    {roaster.name}
                  </a>
                  {roaster.photoPermission === 'yes' ? (
                    <span title="Photos allowed" className="-ml-1.5 text-stone-400">
                      <Icon name="camera" className="size-3.5 shrink-0" />
                      <span className="sr-only">Photos allowed</span>
                    </span>
                  ) : null}
                  {roaster.isNew ? <Badge tone="amber">pending</Badge> : null}
                </span>
              </td>
              <td className={`whitespace-nowrap max-sm:col-start-1 max-sm:row-start-2 ${SECOND_LINE}`}>{roaster.countryCode === null ? '—' : countryOf(roaster.countryCode)}</td>
              <td className={`max-sm:col-start-2 max-sm:row-start-2 max-sm:min-w-0 ${SECOND_LINE}`}>
                <Website url={roaster.website} />
              </td>
              <td className="text-right tabular-nums max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1">
                {roaster.coffeeCount}
                <span className="block text-xs text-stone-500 sm:hidden">{roaster.coffeeCount === 1 ? 'coffee' : 'coffees'}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Search by any part of the name. With `all` (the Roasters screen), every
 * roaster is listed A to Z until the admin searches, 20 at a time; `fresh` is how many are new.
 */
function RoasterSearch({ label, onPick, without, all = false, fresh }: { label: string; onPick?: (roaster: RoasterListItem) => void; without?: string; all?: boolean; fresh?: number | undefined }) {
  const { client } = usePanel();
  const { busy, message, run } = useAction();
  const [text, setText] = useState('');
  const [found, setFound] = useState<RoasterListItem[]>();
  const latest = useRef(0);
  const find = (typed: string) => {
    const q = typed.trim();
    const mine = ++latest.current;
    if (q === '') return;
    run(async () => {
      const { items: result } = await client.searchRoasters(q);
      if (mine === latest.current) setFound(result);
    });
  };
  const search = (event: FormEvent) => {
    event.preventDefault();
    find(text);
  };
  // Searches as the admin types, after a short pause; an empty box goes back to the full list.
  const typed = useDebounced(text);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (typed.trim() === '') {
      latest.current++;
      setFound(undefined);
    } else find(typed);
  }, [typed]);
  const items = found?.filter((roaster) => roaster.id !== without && roaster.status !== 'merged');
  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={search}>
        <div className="max-w-sm min-w-56 flex-1">
          <TextField label={label} value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <Button type="submit" disabled={busy}>
          <Icon name="search" />
          Search
        </Button>
        {all && found !== undefined ? (
          <Button
            variant="ghost"
            onClick={() => {
              setFound(undefined);
              setText('');
            }}
          >
            Show all A–Z
          </Button>
        ) : null}
      </form>
      {message === undefined ? null : <Notice kind="error">{message}</Notice>}
      {items?.length === 0 ? <Empty>No roasters found.</Empty> : null}
      {items === undefined || items.length === 0 ? null : all ? <RoasterTable items={items} /> : <RoasterList items={items} onPick={onPick} />}
      {all && found === undefined ? <AllRoasters fresh={fresh} /> : null}
    </div>
  );
}

/** Every roaster A to Z, or only the new ones: one request when the screen opens, one more per "Load more". */
function AllRoasters({ fresh }: { fresh: number | undefined }) {
  const { client } = usePanel();
  const shown = useHashQuery().get('show') === 'new' ? 'new' : 'all';
  const list = usePages<RoasterListItem>((cursor) => client.listRoasters({ ...(shown === 'new' ? { isNew: true } : {}), ...(cursor === undefined ? {} : { cursor }) }), shown);
  return (
    <>
      <Segmented
        label="Roasters shown"
        value={shown}
        onChange={(next) => setHashQuery(new URLSearchParams(next === 'new' ? { show: 'new' } : {}))}
        options={[
          ['all', 'All'],
          ['new', fresh === undefined || fresh === 0 ? 'New' : `New ${fresh}`],
        ]}
      />
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>{shown === 'new' ? 'No new roasters.' : 'There are no roasters yet.'}</Empty>
      ) : (
        <RoasterTable items={list.items} />
      )}
      {list.more ? (
        <Button className="self-start" disabled={list.busy} onClick={list.loadMore}>
          Load more
        </Button>
      ) : null}
    </>
  );
}

export function Roasters() {
  const { client } = usePanel();
  /** For the number of new ones. */
  const stats = useLoad(() => client.stats());
  return (
    <>
      <PageHeader title="Roasters" description="Every roaster A to Z. Search by any part of the name. Open one to fix its details, merge it or delete it." />
      <Section>
        <RoasterSearch label="Name contains" all fresh={stats.data?.roastersPending} />
      </Section>
    </>
  );
}

/** The roaster's approved coffees at a glance. */
function RoasterStats({ stats }: { stats: RoasterDetail['stats'] }) {
  const { approved, withPhoto, withSca } = stats;
  const share = (name: string, count: number) =>
    [
      name,
      `${count} of ${approved}`,
      approved > 0 ? `(${Math.round((count / approved) * 100)} %)` : null,
    ] as const;
  return (
    <dl className="grid grid-cols-3 gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-xs">
      {/* eslint-disable-next-line no-restricted-syntax -- labels that start with "With", not SQL. */}
      {([['Approved coffees', String(approved), null], share('With photo', withPhoto), share('With SCA score', withSca)] as const).map(
        ([name, value, percent]) => (
          <div key={name} className="flex flex-col gap-1 rounded-lg bg-stone-50 px-3 py-2">
            <dt className="min-h-8 text-xs text-stone-500">{name}</dt>
            <dd className="font-semibold tabular-nums">
              {value} {percent === null ? null : <span className="block text-xs font-normal text-stone-500">{percent}</span>}
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}

const PERMISSIONS = [
  ['none', 'Not asked'],
  ['pending', 'Pending'],
  ['yes', 'Yes'],
  ['no', 'No'],
] as const;

const PERMISSION_DATE = { pending: 'Asked on', yes: 'Granted on', no: 'Refused on' } as const;

/** A day as a date input holds it (YYYY-MM-DD); it is stored as that day's midnight UTC. */
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const today = () => {
  const now = new Date();
  return dayOf(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
};

/** Part of the Details form: the parent reads both values from its fields. */
function PhotoPermissionField({ permission, at, onChange }: { permission: PhotoPermission | null; at: number | null; onChange: () => void }) {
  const [value, setValue] = useState<PhotoPermission | 'none'>(permission ?? 'none');
  const [day, setDay] = useState(at === null ? '' : dayOf(at));
  // Its buttons fire no event of the form: told here, once the fields hold the new value.
  const told = useRef(onChange);
  told.current = onChange;
  useEffect(() => told.current(), [value, day]);
  const choose = (next: PhotoPermission | 'none') => {
    setValue(next);
    if (next !== 'none' && day === '') setDay(today());
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-stone-700">Photo permission</span>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Photo permission" options={PERMISSIONS} value={value} onChange={choose} />
        <input type="hidden" name="photoPermission" value={value} />
      </div>
      {value === 'none' ? null : (
        <TextField label={PERMISSION_DATE[value]} type="date" name="photoPermissionDay" value={day} onChange={(event) => setDay(event.target.value)} />
      )}
      <p className="text-xs text-stone-500">Only for you: it is never published.</p>
    </div>
  );
}

/** The Details form as it is sent. */
function fieldsOf(form: HTMLFormElement) {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? '').trim();
  const permission = value('photoPermission') as PhotoPermission | 'none';
  const day = value('photoPermissionDay');
  return {
    name: value('name'),
    countryCode: value('countryCode').toUpperCase() || null,
    website: value('website') || null,
    photoPermission: permission === 'none' ? null : permission,
    photoPermissionAt: permission === 'none' || day === '' ? null : Date.parse(day),
  };
}

/** Whether the form says something else than what is stored. */
function differs(form: HTMLFormElement, roaster: RoasterDetail): boolean {
  const now = fieldsOf(form);
  const at = roaster.photoPermissionAt;
  // The form only holds the day.
  const stored = { ...roaster, photoPermissionAt: at === null ? null : Date.parse(dayOf(at)) };
  return (Object.keys(now) as (keyof typeof now)[]).some((key) => now[key] !== stored[key]);
}

export function RoasterPage({ id }: { id: string }) {
  const { client } = usePanel();
  const card = useLoad(() => client.getRoaster(id), id);
  if (card.data === undefined) {
    return card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>;
  }
  return <RoasterCard roaster={card.data} reload={card.reload} />;
}

function RoasterCard({ roaster, reload }: { roaster: RoasterDetail; reload: () => void }) {
  const { client, toast, changed } = usePanel();
  const [into, setInto] = useState<RoasterListItem>();
  const [twins, setTwins] = useState(false);
  /** The roaster that already has the name just sent; the warning goes once another is typed. */
  const [sameName, setSameName] = useState<{ id: string; name: string; typing?: boolean }>();
  const [deleting, setDeleting] = useState(false);
  const { busy, message, run } = useAction((error) => {
    if (!(error instanceof AdminApiError)) return;
    if (error.code === 'duplicate_name') setSameName(error.extra.existing as { id: string; name: string });
    if (error.code === 'duplicate') setTwins(true);
    if (error.code === 'conflict' || error.code === 'wrong_status') reload();
  });
  const merged = roaster.status === 'merged';
  const form = useRef<HTMLFormElement>(null);
  const [dirty, setDirty] = useState(false);
  const check = () => setDirty(!merged && form.current !== null && differs(form.current, roaster));
  const guard = useLeaveGuard(dirty, { text: 'Your changes to this roaster will be lost.' });
  const empty = roaster.coffeeCount === 0;
  const coffees = roaster.coffeeCount === 1 ? '1 coffee' : `${roaster.coffeeCount} coffees`;

  const remove = () => {
    setDeleting(false);
    setSameName(undefined);
    run(async () => {
      await client.deleteRoaster(roaster.id, roaster.updatedAt);
      changed();
      toast('Roaster deleted.');
      guard.release();
      go('roasters');
    });
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = fieldsOf(event.currentTarget);
    setSameName(undefined);
    run(async () => {
      await client.updateRoaster(roaster.id, fields, roaster.updatedAt);
      changed();
      guard.release();
      setDirty(false);
      reload();
      toast('Saved.');
    });
  };

  const merge = () => {
    const target = into;
    setInto(undefined);
    setTwins(false);
    setSameName(undefined);
    if (target === undefined) return;
    run(async () => {
      await client.mergeRoaster(roaster.id, target.id, roaster.updatedAt);
      changed();
      guard.release();
      go('roasters', target.id);
    });
  };

  return (
    <>
      <nav aria-label="Breadcrumb" className="-mb-2 flex items-center gap-1.5 text-sm text-stone-600">
        <a href={href('roasters')}>Roasters</a>
        <Icon name="right" className="size-3.5" />
      </nav>
      <PageHeader
        title={roaster.name}
        badges={
          <>
            {/* Pending with nothing in the queue waits for nobody: no badge. */}
            {roaster.status !== 'pending' || roaster.isNew ? <Badge tone={roaster.isNew ? 'amber' : 'neutral'}>{roaster.status}</Badge> : null}
            <span className="text-sm text-stone-600">{roaster.coffeeCount} coffees</span>
          </>
        }
      />
      {message === undefined || twins || sameName !== undefined ? null : <Notice kind="info">{message}</Notice>}
      {twins ? (
        <Notice kind="error">
          Both roasters have the same coffee. Merge those coffees first.{' '}
          <a className="underline" href={href('catalog')}>
            Search the catalog
          </a>
        </Notice>
      ) : null}
      {roaster.mergedInto === null ? null : (
        <a className="text-sm underline" href={href('roasters', roaster.mergedInto)}>
          Merged into another roaster
        </a>
      )}
      {/* Block 22 layout: the coffees take the wide column; Details and Merge stay in view beside them (above them on narrow screens). */}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-5 xl:sticky xl:top-6 xl:col-start-2 xl:row-start-1">
          <RoasterStats stats={roaster.stats} />
          <Section title="Details">
            {roaster.website === null ? null : (
              <p className="-mt-2 text-sm">
                <SafeLink url={roaster.website} />
              </p>
            )}
            {/* Remounted after a reload so the fields show what is stored. */}
            <form key={roaster.updatedAt} ref={form} className="flex max-w-md flex-col gap-3" onInput={check} onSubmit={save}>
              <TextField
                label="Name"
                name="name"
                required
                maxLength={120}
                defaultValue={roaster.name}
                onChange={() => setSameName((found) => (found === undefined ? undefined : { ...found, typing: true }))}
              />
              {sameName === undefined || sameName.typing === true ? null : (
                <Notice kind="error">
                  <a className="underline" href={href('roasters', sameName.id)}>
                    {sameName.name}
                  </a>{' '}
                  already exists. Use another name, or merge them below.
                </Notice>
              )}
              {/* Any ISO country: roasters are not only in producing countries. */}
              <TextField label="Country code (2 letters)" name="countryCode" maxLength={2} pattern="[A-Za-z]{2}" defaultValue={roaster.countryCode ?? ''} />
              <TextField label="Website (https)" name="website" maxLength={500} defaultValue={roaster.website ?? ''} />
              <PhotoPermissionField permission={roaster.photoPermission} at={roaster.photoPermissionAt} onChange={check} />
              <Button type="submit" variant="primary" className="self-start" disabled={busy || merged}>
                Save
              </Button>
            </form>
          </Section>
          {merged ? null : (
            <Section title="Merge into…">
              <p className="-mt-2 text-sm text-stone-600">All its coffees move to the roaster you pick, and this one disappears.</p>
              <RoasterSearch label="Roaster to keep" without={roaster.id} onPick={setInto} />
            </Section>
          )}
          {merged ? null : (
            <Section title="Delete">
              <p className="-mt-2 text-sm text-stone-600">
                {empty ? 'This roaster has no coffees.' : `Deletes the roaster and its ${coffees}.`} This cannot be undone.
              </p>
              <Button variant="dangerOutline" className="self-start" disabled={busy} onClick={() => setDeleting(true)}>
                Delete roaster
              </Button>
            </Section>
          )}
        </div>
        <RoasterCoffees roasterId={roaster.id} states={roaster.coffeeStates} />
      </div>
      <ConfirmDialog
        open={into !== undefined}
        title={`Merge into “${into?.name ?? ''}”?`}
        confirmLabel="Merge"
        danger
        onConfirm={merge}
        onClose={() => setInto(undefined)}
      />
      <ConfirmDialog
        open={deleting}
        title={empty ? `Delete “${roaster.name}”?` : `Delete “${roaster.name}” and its ${coffees}?`}
        confirmLabel="Delete"
        danger
        {...(empty ? {} : { typeToConfirm: roaster.name })}
        onConfirm={remove}
        onClose={() => setDeleting(false)}
      >
        {empty ? null : <p className="text-sm text-stone-700">They leave the app with the next publication. This cannot be undone.</p>}
      </ConfirmDialog>
      {guard.dialog}
    </>
  );
}

/** Every coffee of this roaster in one state (first, one that has any), A to Z; the next 50 load when the end of the list is in view. */
function RoasterCoffees({ roasterId, states }: { roasterId: string; states: CoffeeStatus[] }) {
  const { client } = usePanel();
  const [status, setStatus] = useState<CoffeeStatus>(STATUSES.find((value) => states.includes(value)) ?? 'approved');
  const thumbs = useMemo(() => publishedThumbs(client), [client]);
  const list = usePages(
    (cursor) => client.searchCoffees({ status, roaster: roasterId, ...(cursor === undefined ? {} : { cursor }) }),
    `${roasterId}|${status}`,
  );
  return (
    <Section title="Coffees" className="xl:col-start-1 xl:row-start-1">
      <div className="-mt-1 self-start">
        <Select
          label="State"
          options={STATUSES.map((value) => ({ value, label: value }))}
          value={status}
          onChange={(event) => setStatus(event.target.value as CoffeeStatus)}
        />
      </div>
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>No {status} coffees.</Empty>
      ) : (
        <CoffeeRows client={client} thumbs={thumbs} items={list.items} roaster={false} />
      )}
      <LoadMoreWhenSeen
        more={list.more}
        busy={list.busy}
        loadMore={list.loadMore}
        button={(load) => (
          <Button className="self-start" disabled={list.busy} onClick={load}>
            Load more
          </Button>
        )}
      />
    </Section>
  );
}
