/** Roasters: search, edit and merge two that are the same. */
import { AdminApiError, type Roaster, type RoasterListItem } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Notice, SafeLink, TextField } from '@coffee-db/ui';
import { useState, type FormEvent } from 'react';
import { useAction } from '../action.ts';
import { useLoad, usePanel } from '../panel.ts';
import { go, href } from '../router.ts';

function RoasterSearch({ label, onPick, without }: { label: string; onPick?: (roaster: RoasterListItem) => void; without?: string }) {
  const { client } = usePanel();
  const { busy, message, run } = useAction();
  const [text, setText] = useState('');
  const [found, setFound] = useState<RoasterListItem[]>();
  const search = (event: FormEvent) => {
    event.preventDefault();
    const q = text.trim();
    if (q === '') return;
    run(async () => setFound((await client.searchRoasters(q)).items));
  };
  const items = found?.filter((roaster) => roaster.id !== without && roaster.status !== 'merged');
  return (
    <div className="flex flex-col gap-2">
      <form className="flex items-end gap-2" onSubmit={search}>
        <TextField label={label} value={text} onChange={(event) => setText(event.target.value)} />
        <Button type="submit" disabled={busy}>
          Search
        </Button>
      </form>
      {message === undefined ? null : <Notice kind="error">{message}</Notice>}
      {items?.length === 0 ? <p className="text-sm">No roasters found.</p> : null}
      <ul className="flex flex-col gap-1 text-sm">
        {items?.map((roaster) => (
          <li key={roaster.id} className="flex items-center gap-2">
            {onPick === undefined ? null : <Button onClick={() => onPick(roaster)}>Pick</Button>}
            <a className="break-all underline" href={href('roasters', roaster.id)}>
              {roaster.name}
            </a>
            {roaster.status === 'pending' ? <Badge tone="amber">pending</Badge> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Roasters() {
  return (
    <>
      <h2 className="text-lg font-semibold">Roasters</h2>
      <RoasterSearch label="Roaster name starts with" />
    </>
  );
}

export function RoasterPage({ id }: { id: string }) {
  const { client } = usePanel();
  const card = useLoad(() => client.getRoaster(id), id);
  if (card.data === undefined) {
    return card.error === undefined ? <p>Loading…</p> : <Notice kind="error">{card.error}</Notice>;
  }
  return <RoasterCard roaster={card.data} reload={card.reload} />;
}

function RoasterCard({ roaster, reload }: { roaster: Roaster; reload: () => void }) {
  const { client } = usePanel();
  const [into, setInto] = useState<RoasterListItem>();
  const [twins, setTwins] = useState(false);
  const { busy, message, run } = useAction((error) => {
    if (!(error instanceof AdminApiError)) return;
    if (error.code === 'duplicate') setTwins(true);
    if (error.code === 'conflict' || error.code === 'wrong_status') reload();
  });
  const merged = roaster.status === 'merged';

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? '').trim();
    run(async () => {
      await client.updateRoaster(
        roaster.id,
        { name: value('name'), countryCode: value('countryCode').toUpperCase() || null, website: value('website') || null },
        roaster.updatedAt,
      );
      reload();
      return 'Saved.';
    });
  };

  const merge = () => {
    const target = into;
    setInto(undefined);
    setTwins(false);
    if (target === undefined) return;
    run(async () => {
      await client.mergeRoaster(roaster.id, target.id, roaster.updatedAt);
      go('roasters', target.id);
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="break-all text-lg font-semibold">{roaster.name}</h2>
        <Badge tone={roaster.status === 'pending' ? 'amber' : 'neutral'}>{roaster.status}</Badge>
        <span className="text-sm">{roaster.coffeeCount} coffees</span>
      </div>
      {message === undefined || twins ? null : <Notice>{message}</Notice>}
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
      {roaster.website === null ? null : <SafeLink url={roaster.website} />}
      {/* Remounted after a reload so the fields show what is stored. */}
      <form key={roaster.updatedAt} className="flex max-w-md flex-col gap-2" onSubmit={save}>
        <TextField label="Name" name="name" required maxLength={120} defaultValue={roaster.name} />
        {/* Any ISO country: roasters are not only in producing countries. */}
        <TextField label="Country code (2 letters)" name="countryCode" maxLength={2} pattern="[A-Za-z]{2}" defaultValue={roaster.countryCode ?? ''} />
        <TextField label="Website (https)" name="website" maxLength={500} defaultValue={roaster.website ?? ''} />
        <Button type="submit" className="self-start" disabled={busy || merged}>
          Save
        </Button>
      </form>
      {merged ? null : (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Merge into…</h3>
          <p className="text-sm">All its coffees move to the roaster you pick, and this one disappears.</p>
          <RoasterSearch label="Roaster to keep" without={roaster.id} onPick={setInto} />
        </section>
      )}
      <ConfirmDialog
        open={into !== undefined}
        title={`Merge into “${into?.name ?? ''}”?`}
        confirmLabel="Merge"
        danger
        onConfirm={merge}
        onClose={() => setInto(undefined)}
      />
    </>
  );
}
