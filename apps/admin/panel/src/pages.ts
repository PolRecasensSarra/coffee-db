/** A list paged by the API's cursor: one request per page, only when asked. */
import type { Page } from '@coffee-db/data';
import { useEffect, useRef, useState } from 'react';
import { useLoad, usePanel } from './panel.ts';

export function usePages<T>(load: (cursor?: string) => Promise<Page<T>>, key = '', initial?: Page<T>) {
  const { handle } = usePanel();
  const first = useLoad(() => load(), key, initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const page = first.data;

  // `initial` is painted at once, then asked for again, as many pages as it had: it may have changed.
  const stale = useRef(initial === undefined ? undefined : { key, count: initial.items.length });
  /** As many pages as had `count` rows, asked for one after another. */
  const again = async (count: number) => {
    let next = await load();
    const { total } = next;
    const items = [...next.items];
    while (items.length < count && next.cursor !== null) {
      next = await load(next.cursor);
      items.push(...next.items);
    }
    return { ...next, items, ...(total === undefined ? {} : { total }) };
  };
  useEffect(() => {
    const old = stale.current;
    if (old?.key !== key) {
      stale.current = undefined;
      return;
    }
    let live = true;
    setBusy(true);
    again(old.count)
      .then(
        (next) => live && first.set(next),
        (error: unknown) => live && setFailed(handle(error)),
      )
      .finally(() => setBusy(false));
    return () => {
      live = false;
    };
    // Only coming back, once per screen.
  }, [key]);

  const loadMore = () => {
    if (page === undefined || page.cursor === null) return;
    setBusy(true);
    setFailed(undefined);
    load(page.cursor)
      .then(
        (next) => first.set({ ...next, items: [...page.items, ...next.items], ...(page.total === undefined ? {} : { total: page.total }) }),
        (error: unknown) => setFailed(handle(error)),
      )
      .finally(() => setBusy(false));
  };

  return {
    page,
    items: page?.items,
    more: page?.more === true,
    /** How many there are in all, when the API says (first page of the coffee search). */
    total: page?.total,
    busy,
    error: failed ?? first.error,
    loadMore,
    reload: first.reload,
    /** After a change: the same list again, as long as it was, so the screen does not jump. */
    refresh: () => {
      if (page === undefined) return first.reload();
      setBusy(true);
      setFailed(undefined);
      again(page.items.length)
        .then(first.set, (error: unknown) => setFailed(handle(error)))
        .finally(() => setBusy(false));
    },
    /** Edits items in place without asking for the list again. */
    change: (edit: (item: T) => T) => {
      if (page !== undefined) first.set({ ...page, items: page.items.map(edit) });
    },
    /** Takes an item out without asking for the list again. */
    drop: (gone: (item: T) => boolean) => {
      if (page !== undefined) first.set({ ...page, items: page.items.filter((item) => !gone(item)) });
    },
  };
}
