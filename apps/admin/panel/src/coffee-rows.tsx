/** The coffee rows of Catalog and of a roaster's page: photo, name, roaster, state and last change. */
import type { AdminClient, CoffeeListItem, CoffeeStatus } from '@coffee-db/data';
import { Badge, StatusBadge } from '@coffee-db/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import { date } from './format.ts';
import { href } from './router.ts';
import { Thumb } from './thumb.tsx';
import { ROW_LINK } from './ui.tsx';

/** The states a coffee list can show, in the order of the State menu. */
export const STATUSES: CoffeeStatus[] = ['approved', 'pending', 'rejected', 'deleted', 'merged'];

export function CoffeeRows({
  client,
  thumbs,
  items,
  roaster = true,
}: {
  client: AdminClient;
  thumbs: Promise<Map<string, string>>;
  items: CoffeeListItem[];
  /** false on a roaster's own page, where every row has the same one. */
  roaster?: boolean;
}) {
  return (
    <ul className="flex flex-col divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white text-sm shadow-xs">
      {items.map((coffee) => (
        <li key={coffee.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-stone-50">
          <a href={href('coffee', coffee.id)} tabIndex={-1} aria-hidden="true">
            <Thumb client={client} thumbs={thumbs} id={coffee.id} version={coffee.updatedAt} present={coffee.hasFrontPhoto} />
          </a>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            <a className={`${ROW_LINK} break-all`} href={href('coffee', coffee.id)}>
              {coffee.name}
            </a>
            {!roaster || coffee.roasterName === null ? null : <span className="text-stone-600">{coffee.roasterName}</span>}
            <StatusBadge status={coffee.status} />
            {coffee.discontinued ? <Badge tone="neutral">Discontinued</Badge> : null}
            <span className="ml-auto text-xs text-stone-500">Changed {date(coffee.updatedAt)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Asks for the next page when the end of the list scrolls into view. Without
 * IntersectionObserver (old browsers, tests) it is a "Load more" button.
 */
export function LoadMoreWhenSeen({ more, busy, loadMore, button }: { more: boolean; busy: boolean; loadMore: () => void; button: (load: () => void) => ReactNode }) {
  const mark = useRef<HTMLDivElement>(null);
  const watching = typeof IntersectionObserver !== 'undefined';
  useEffect(() => {
    const element = mark.current;
    if (!watching || !more || busy || element === null) return;
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        watcher.disconnect();
        loadMore();
      }
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [watching, more, busy, loadMore]);
  if (!more) return null;
  if (!watching) return <>{button(loadMore)}</>;
  return (
    <div ref={mark} className="py-2 text-center text-xs text-stone-500" aria-live="polite">
      {busy ? 'Loading more…' : ''}
    </div>
  );
}
