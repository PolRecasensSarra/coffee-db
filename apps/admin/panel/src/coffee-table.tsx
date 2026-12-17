/** The coffees of Catalog as a table, ordered by clicking its titles (block A4). */
import type { AdminClient, CoffeeListItem, CoffeeSort } from '@coffee-db/data';
import { Badge, StatusBadge } from '@coffee-db/ui';
import { date } from './format.ts';
import { href } from './router.ts';
import { Thumb } from './thumb.tsx';
import { ROW_LINK, TABLE, TABLE_BOX } from './ui.tsx';

function SortTitle(props: { label: string; sort: CoffeeSort; up: CoffeeSort; down: CoffeeSort; first: CoffeeSort; onSort: (sort: CoffeeSort) => void }) {
  const { label, sort, up, down, first, onSort } = props;
  const direction = sort === up ? 'ascending' : sort === down ? 'descending' : undefined;
  const second = first === up ? down : up;
  return (
    <th scope="col" aria-sort={direction}>
      <button type="button" className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-stone-900" onClick={() => onSort(sort === first ? second : first)}>
        {label}
        {direction === undefined ? null : (
          <span aria-hidden="true" className="text-stone-400">
            {direction === 'ascending' ? '↑' : '↓'}
          </span>
        )}
      </button>
    </th>
  );
}

export function CoffeeTable({
  client,
  thumbs,
  items,
  sort,
  onSort,
}: {
  client: AdminClient;
  thumbs: Promise<Map<string, string>>;
  items: CoffeeListItem[];
  sort: CoffeeSort;
  onSort: (sort: CoffeeSort) => void;
}) {
  return (
    <div className={TABLE_BOX}>
      <table className={TABLE}>
        <thead>
          <tr>
            <th scope="col" className="w-14">
              <span className="sr-only">Photo</span>
            </th>
            <SortTitle label="Name" sort={sort} up="az" down="za" first="az" onSort={onSort} />
            <th scope="col">Roaster</th>
            <th scope="col">State</th>
            <SortTitle label="Added" sort={sort} up="added_old" down="added_new" first="added_new" onSort={onSort} />
          </tr>
        </thead>
        <tbody>
          {items.map((coffee) => (
            <tr key={coffee.id}>
              <td className="w-14">
                <a href={href('coffee', coffee.id)} tabIndex={-1} aria-hidden="true" className="block w-10">
                  <Thumb client={client} thumbs={thumbs} id={coffee.id} version={coffee.updatedAt} present={coffee.hasFrontPhoto} square />
                </a>
              </td>
              <td>
                <a className={`${ROW_LINK} break-words`} href={href('coffee', coffee.id)}>
                  {coffee.name}
                </a>
              </td>
              <td className="text-stone-600">{coffee.roasterName ?? '—'}</td>
              <td>
                <span className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={coffee.status} />
                  {coffee.discontinued ? <Badge tone="neutral">Discontinued</Badge> : null}
                </span>
              </td>
              <td className="whitespace-nowrap text-stone-600">{date(coffee.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
