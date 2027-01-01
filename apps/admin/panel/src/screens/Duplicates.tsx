/** Possible duplicates in the whole published catalog; nothing is read until asked for. */
import type { AdminClient, CoffeePair, NotDuplicates } from '@coffee-db/data';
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
  /** What the files still have and is not shown, as last asked. */
  left: NotDuplicates;
  /** Marked here as different since the files were read. */
  different: CoffeePair[];
  result: ScanResult;
}

/** The last scan, shown again on coming back to the screen. */
const last = new WeakMap<AdminClient, Scan>();

/** The screen as it is open now: "Undo" may come after leaving it and coming back. */
let open: { paint: (result: ScanResult) => void; fail: (message: string) => void } | undefined;

/** How many marks were taken back: a list asked for before the last one may still have it. */
let takenBack = 0;

/** The pairs marked and the coffees gone, as they are after the last "Undo". */
async function readLeft(client: AdminClient): Promise<NotDuplicates> {
  for (;;) {
    const before = takenBack;
    const left = await client.notDuplicates();
    if (before === takenBack) return left;
  }
}

/** Shows the pairs again with something of the last scan changed; the files are not read again. */
function update(client: AdminClient, change: (scan: Scan) => Partial<Scan>) {
  const old = last.get(client);
  if (old === undefined) return;
  const scan = { ...old, ...change(old) };
  const result = resultOf(scan.published, { ...scan.left, pairs: [...scan.left.pairs, ...scan.different] });
  last.set(client, { ...scan, result });
  open?.paint(result);
}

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
  const { client, toast, handle } = usePanel();
  const { busy, message, run } = useAction();
  const [result, setResult] = useState(() => last.get(client)?.result);
  const [alsoComponents, setAlsoComponents] = useState(false);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set<string>());
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    open = { paint: setResult, fail: setFailed };
    return () => {
      open = undefined;
    };
  }, []);
  // Coming back, perhaps after merging or deleting one: the same files, without what is gone now.
  useEffect(() => {
    const published = last.get(client)?.published;
    if (published === undefined) return;
    readLeft(client).then(
      (left) => {
        // Unless a new scan was made meanwhile.
        if (last.get(client)?.published === published) update(client, () => ({ left }));
      },
      // What was there stays.
      () => undefined,
    );
  }, [client]);

  /** Takes back "Not a duplicate": the pair shows again, where it was. */
  const back = (pair: DuplicatePair) => {
    client.removeNotDuplicate(pair.first.id, pair.second.id).then(
      () => {
        takenBack++;
        const others = (pairs: CoffeePair[]) => pairs.filter((other) => pairKey(other.first, other.second) !== keyOf(pair));
        update(client, ({ left, different }) => ({ left: { ...left, pairs: others(left.pairs) }, different: others(different) }));
      },
      (error: unknown) => (open === undefined ? toast : open.fail)(handle(error)),
    );
  };
  const different = (pair: DuplicatePair) => {
    const key = keyOf(pair);
    setFailed(undefined);
    setSaving((rows) => new Set(rows).add(key));
    client
      .addNotDuplicate(pair.first.id, pair.second.id)
      .then(
        () => {
          update(client, (scan) => ({ different: [...scan.different, { first: pair.first.id, second: pair.second.id }] }));
          toast('Marked as not a duplicate.', () => back(pair));
        },
        (error: unknown) => setFailed(handle(error)),
      )
      .finally(() => setSaving((rows) => new Set([...rows].filter((row) => row !== key))));
  };
  const scan = () => {
    setFailed(undefined);
    run(async () => {
      const published = await readPublished(client);
      const left = await readLeft(client);
      const found = resultOf(published, left);
      last.set(client, { published, left, different: [], result: found });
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
