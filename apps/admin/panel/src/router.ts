/** Hash routes: the Worker serves one page and never needs to know them. */
import { useSyncExternalStore } from 'react';

const subscribe = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};

/** `#/coffee/abc` → ['coffee', 'abc']; anything empty is the queue. */
export function useRoute(): [string, string | undefined] {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [page = '', id] = hash.replace(/^#\/?/, '').split('/');
  return [page === '' ? 'queue' : page, id === undefined || id === '' ? undefined : decodeURIComponent(id)];
}

export const href = (page: string, id?: string) => `#/${page}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;

export function go(page: string, id?: string): void {
  window.location.hash = href(page, id);
}
