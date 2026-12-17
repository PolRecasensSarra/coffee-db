/** Opening what waits in the queue: a new coffee or a proposed change. */
import type { QueueItem } from '@coffee-db/data';
import { go, href } from './router.ts';

const page = (item: QueueItem) => (item.kind === 'suggestion' ? 'suggestion' : 'coffee');

export const itemHref = (item: QueueItem) => href(page(item), item.id);

export function openItem(item: QueueItem | undefined): void {
  if (item !== undefined) go(page(item), item.id);
}
