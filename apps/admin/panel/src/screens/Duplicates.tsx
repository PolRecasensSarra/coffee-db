/** Possible duplicates in the whole published catalog; nothing is read until asked for. */
import type { AdminClient } from '@coffee-db/data';
import { Badge, Button, Checkbox, Empty, Notice, PageHeader } from '@coffee-db/ui';
import { useState } from 'react';
import { useAction } from '../action.ts';
import { scanCatalog, type DuplicatePair, type ScanResult } from '../duplicates.ts';
import { Icon } from '../icons.tsx';
import { usePanel } from '../panel.ts';
import { href } from '../router.ts';
import { Loading, ROW_LINK, TABLE, TABLE_BOX } from '../ui.tsx';

/** The last result, shown again on coming back to the screen. */
const last = new WeakMap<AdminClient, ScanResult>();

const WHY = { name: 'similar name', components: 'same origin and process' } as const;

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

function Pairs({ pairs }: { pairs: DuplicatePair[] }) {
  return (
    <div className={TABLE_BOX}>
      <table className={TABLE}>
        <thead>
          <tr>
            <th scope="col">Roaster</th>
            <th scope="col">Coffee</th>
            <th scope="col">Looks like</th>
            <th scope="col">Why</th>
          </tr>
        </thead>
        <tbody>
          {pairs.map((pair) => (
            <tr key={`${pair.first.id} ${pair.second.id}`}>
              <td className="text-stone-600">{pair.roaster}</td>
              {[pair.first, pair.second].map((coffee) => (
                <td key={coffee.id}>
                  <a className={ROW_LINK} href={href('coffee', coffee.id)}>
                    {coffee.name}
                  </a>
                </td>
              ))}
              <td>
                <Badge>{WHY[pair.reason]}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Duplicates() {
  const { client } = usePanel();
  const { busy, message, run } = useAction();
  const [result, setResult] = useState(() => last.get(client));
  const [alsoComponents, setAlsoComponents] = useState(false);
  const scan = () =>
    run(async () => {
      const found = await scanCatalog(client);
      last.set(client, found);
      setResult(found);
    });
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
      {message === undefined ? null : <Notice kind="error">{message}</Notice>}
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
          {pairs.length === 0 ? <Empty>No possible duplicates found.</Empty> : <Pairs pairs={pairs} />}
        </>
      )}
    </>
  );
}
