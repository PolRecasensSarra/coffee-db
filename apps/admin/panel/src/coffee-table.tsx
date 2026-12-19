/** The coffees of Catalog as a table, ordered by clicking its titles (block A4). */
import type { AdminClient, CoffeeListItem, CoffeeSort } from '@coffee-db/data';
import { Badge, Checkbox, StatusBadge } from '@coffee-db/ui';
import { date } from './format.ts';
import { href } from './router.ts';
import { Thumb } from './thumb.tsx';
import { ROW_LINK, SECOND_LINE, STACKED, TABLE, TABLE_BOX } from './ui.tsx';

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
  selected,
  onSelect,
}: {
  client: AdminClient;
  thumbs: Promise<Map<string, string>>;
  items: CoffeeListItem[];
  sort: CoffeeSort;
  onSort: (sort: CoffeeSort) => void;
  selected: ReadonlySet<string>;
  onSelect: (selected: Set<string>) => void;
}) {
  const ticked = items.filter((coffee) => selected.has(coffee.id)).length;
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onSelect(next);
  };
  return (
    <div className={TABLE_BOX}>
      <table className={`${TABLE} ${STACKED} max-sm:[&_tbody_tr]:grid-cols-[auto_auto_minmax(0,1fr)_auto]`}>
        <thead>
          <tr>
            <th scope="col" className="w-10">
              <Checkbox
                label=""
                // eslint-disable-next-line no-restricted-syntax -- a label that starts with "Select", not SQL.
                aria-label="Select all loaded"
                checked={ticked === items.length}
                ref={(box) => {
                  if (box !== null) box.indeterminate = ticked > 0 && ticked < items.length;
                }}
                onChange={() => onSelect(new Set(ticked === items.length ? [] : items.map((coffee) => coffee.id)))}
              />
            </th>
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
              <td className="w-10 max-sm:row-span-2 max-sm:w-auto max-sm:[&_label]:-m-3 max-sm:[&_label]:p-3">
                <Checkbox label="" aria-label={`Select ${coffee.name}`} checked={selected.has(coffee.id)} onChange={() => toggle(coffee.id)} />
              </td>
              <td className="w-14 max-sm:row-span-2 max-sm:w-auto">
                <a href={href('coffee', coffee.id)} tabIndex={-1} aria-hidden="true" className="block w-10">
                  <Thumb client={client} thumbs={thumbs} id={coffee.id} version={coffee.updatedAt} present={coffee.hasFrontPhoto} square />
                </a>
              </td>
              <td className="max-sm:col-start-3 max-sm:row-start-1">
                <a className={`${ROW_LINK} break-words`} href={href('coffee', coffee.id)}>
                  {coffee.name}
                </a>
              </td>
              <td className={`text-stone-600 max-sm:col-start-3 max-sm:row-start-2 ${SECOND_LINE}`}>{coffee.roasterName ?? '—'}</td>
              <td className="max-sm:col-start-4 max-sm:row-start-1">
                <span className="flex flex-wrap items-center gap-1.5 max-sm:flex-col max-sm:items-end max-sm:gap-1">
                  <StatusBadge status={coffee.status} />
                  {coffee.discontinued ? <Badge tone="neutral">Discontinued</Badge> : null}
                </span>
              </td>
              <td className={`whitespace-nowrap text-stone-600 max-sm:col-start-4 max-sm:row-start-2 max-sm:text-right ${SECOND_LINE}`}>{date(coffee.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
