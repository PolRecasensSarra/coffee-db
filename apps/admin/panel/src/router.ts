/** Hash routes: the Worker serves one page and never needs to know them. */
import { useSyncExternalStore } from 'react';

const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};

/**
 * While set, the screen stays on this route whatever the address says. Not
 * enough to undo the change on `hashchange`: any render before that event
 * would already read the new address and drop the screen.
 */
let held: string | null = null;
export function holdRoute(hash: string | null): void {
  held = hash;
}

/** `#/coffee/abc` → ['coffee', 'abc']; anything empty is the queue. */
export function useRoute(): [string, string | undefined] {
  const hash = useSyncExternalStore(subscribe, () => held ?? window.location.hash);
  const [page = '', id] = hash.replace(/^#\/?/, '').split('/');
  return [page === '' ? 'queue' : page, id === undefined || id === '' ? undefined : decodeURIComponent(id)];
}

export const href = (page: string, id?: string) => `#/${page}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;

export function go(page: string, id?: string): void {
  window.location.hash = href(page, id);
}
