/** Hash routes: the Worker serves one page and never needs to know them. */
import { useMemo, useSyncExternalStore } from 'react';

/** `history.replaceState` fires no event of its own. */
const QUERY_CHANGED = 'hashquery';

const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  window.addEventListener(QUERY_CHANGED, listener);
  return () => {
    window.removeEventListener('hashchange', listener);
    window.removeEventListener(QUERY_CHANGED, listener);
  };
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
  const [page = '', id] = (hash.replace(/^#\/?/, '').split('?')[0] ?? '').split('/');
  return [page === '' ? 'queue' : page, id === undefined || id === '' ? undefined : decodeURIComponent(id)];
}

/** What follows `?` in the address: `#/catalog?status=approved`. */
export function useHashQuery(): URLSearchParams {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => new URLSearchParams(hash.split('?')[1] ?? ''), [hash]);
}

/** Changes it without a new entry in the history: typing does not fill "back". */
export function setHashQuery(params: URLSearchParams): void {
  const query = params.toString();
  window.history.replaceState(null, '', `${window.location.hash.split('?')[0] ?? ''}${query === '' ? '' : `?${query}`}`);
  window.dispatchEvent(new Event(QUERY_CHANGED));
}

export const href = (page: string, id?: string) => `#/${page}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;

export function go(page: string, id?: string): void {
  window.location.hash = href(page, id);
}
