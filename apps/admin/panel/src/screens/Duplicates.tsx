/** Possible duplicates in the whole published catalog; nothing is read until asked for. */
import type { AdminClient, CoffeePair } from '@coffee-db/data';
import { Badge, Button, Checkbox, Empty, Notice, PageHeader } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { useAction } from '../action.ts';
import { pairKey, readPublished, resultOf, type DuplicatePair, type Published, type ScanResult } from '../duplicates.ts';
import { Icon } from '../icons.tsx';
import { usePanel } from '../panel.ts';
import { href } from '../router.ts';
import { Loading, ROW_LINK, SECOND_LINE, STACKED, TABLE, TABLE_BOX } from '../ui.tsx';

interface Scan {
  /** The files as read: coming back to the screen does not read them again. */
  published: Published;
  /** Marked here as different since they were read. */
  different: CoffeePair[];
  result: ScanResult;
}

/** The last scan, shown again on coming back to the screen. */
const last = new WeakMap<AdminClient, Scan>();

const WHY = { name: 'similar name', components: 'same origin and process' } as const;

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

const keyOf = (pair: DuplicatePair) => pairKey(pair.first.id, pair.second.id);

interface PairsProps {
  pairs: DuplicatePair[];
  /** The rows being saved. */
  saving: ReadonlySet<string>;
  onDifferent: (pair: DuplicatePair) => void;
}

function Pairs({ pairs, saving, onDifferent }: PairsProps) {
  return (
    <div className={TABLE_BOX}>
      <table className={`${TABLE} ${STACKED} max-sm:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto]`}>
        <thead>
          <tr>
            <th scope="col">Roaster</th>
            <th scope="col">Coffee</th>
            <th scope="col">Looks like</th>
            <th scope="col" className="hidden sm:table-cell">
              Why
            </th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {pairs.map((pair) => (
            <tr key={`${pair.first.id} ${pair.second.id}`}>
              <td className={`text-stone-600 max-sm:col-start-1 max-sm:row-start-3 ${SECOND_LINE}`}>{pair.roaster}</td>
              {[pair.first, pair.second].map((coffee) => (
                <td key={coffee.id} className={coffee === pair.first ? 'max-sm:col-start-1 max-sm:row-start-1' : `max-sm:col-start-1 max-sm:row-start-2 ${SECOND_LINE}`}>
                  {coffee === pair.second ? <span className="sm:hidden">Looks like </span> : null}
                  <a className={ROW_LINK} href={href('coffee', coffee.id)}>
                    {coffee.name}
                  </a>
                </td>
              ))}
              <td className="hidden sm:table-cell max-sm:hidden!">
                <Badge>{WHY[pair.reason]}</Badge>
              </td>
              <td className="text-right max-sm:col-start-2 max-sm:row-span-3 max-sm:row-start-1">
                <Button variant="ghost" aria-label="Not a duplicate" className="px-2.5! py-1.5!" disabled={saving.has(keyOf(pair))} onClick={() => onDifferent(pair)}>
                  <Icon name="x" />
                  <span className="hidden sm:inline">Not a duplicate</span>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Duplicates() {
  const { client, handle } = usePanel();
  const { busy, message, run } = useAction();
  const [result, setResult] = useState(() => last.get(client)?.result);
  const [alsoComponents, setAlsoComponents] = useState(false);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set<string>());
  const [failed, setFailed] = useState<string>();
  // Coming back, perhaps after merging or deleting one: the same files, without what is gone now.
  useEffect(() => {
    const published = last.get(client)?.published;
    if (published === undefined) return;
    client.notDuplicates().then(
      (left) => {
        const scan = last.get(client);
        // A new scan was made meanwhile.
        if (scan?.published !== published) return;
        const next = resultOf(published, { ...left, pairs: [...left.pairs, ...scan.different] });
        last.set(client, { ...scan, result: next });
        setResult(next);
      },
      // What was there stays.
      () => undefined,
    );
  }, [client]);

  const different = (pair: DuplicatePair) => {
    const key = keyOf(pair);
    setFailed(undefined);
    setSaving((rows) => new Set(rows).add(key));
    client
      .addNotDuplicate(pair.first.id, pair.second.id)
      .then(
        () => {
          const current = last.get(client);
          if (current === undefined) return;
          const next = { ...current.result, pairs: current.result.pairs.filter((other) => keyOf(other) !== key) };
          last.set(client, { ...current, different: [...current.different, { first: pair.first.id, second: pair.second.id }], result: next });
          setResult(next);
        },
        (error: unknown) => setFailed(handle(error)),
      )
      .finally(() => setSaving((rows) => new Set([...rows].filter((row) => row !== key))));
  };
  const scan = () => {
    setFailed(undefined);
    run(async () => {
      const [published, left] = await Promise.all([readPublished(client), client.notDuplicates()]);
      const found = resultOf(published, left);
      last.set(client, { published, different: [], result: found });
      setResult(found);
    });
  };
  const pairs = result?.pairs.filter((pair) => alsoComponents || pair.reason === 'name') ?? [];
  return (
    <>
      <PageHeader
        title="Duplicates"
        description="Coffees of the same roaster that look alike, across the whole published catalog. Open one and use Compare to merge them."
        actions={
          <Button variant="primary" disabled={busy} onClick={scan}>
            <Icon name="search" />
            {result === undefined ? 'Scan catalog' : 'Scan again'}
          </Button>
        }
      />
      {(message ?? failed) === undefined ? null : <Notice kind="error">{message ?? failed}</Notice>}
      {busy ? (
        <Loading>Reading the published catalog…</Loading>
      ) : result === undefined ? null : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <p role="status" className="text-sm text-stone-600">
              Scanned {count(result.scanned, 'coffee')}: {count(pairs.length, 'possible duplicate')}.
            </p>
            <Checkbox label="Also same origin and process" checked={alsoComponents} onChange={(event) => setAlsoComponents(event.target.checked)} />
          </div>
          {pairs.length === 0 ? <Empty>No possible duplicates found.</Empty> : <Pairs pairs={pairs} saving={saving} onDifferent={different} />}
        </>
      )}
    </>
  );
}
