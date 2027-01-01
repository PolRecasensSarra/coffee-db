/** What every screen gets: the API client and the handling of session errors. */
import type { AdminClient, QueuePage } from '@coffee-db/data';
import { createContext, useContext, useEffect, useRef, useState } from 'react';

export interface Panel {
  client: AdminClient;
  /** Who is signed in, and where: for the Audit screen. */
  uid: string;
  env: 'prod' | 'dev' | 'local';
  /**
   * The message to show for a failed call. Session errors (code needed, sign
   * in again) also open what fixes them; the admin then repeats the action.
   */
  handle(error: unknown): string;
  /** A short "it was done" message that goes away by itself; with `undo`, it can be taken back. */
  toast(text: string, undo?: () => void): void;
  /** What reading users' emails needs; undefined when it is not set up. */
  google?: { clientId: string; projectId: string } | undefined;
  /** Something was changed without leaving the screen: the counters and the publish strip ask again. */
  changed(): void;
  /** The queue as last read, so reviewing can move through it without asking again. */
  queue: { current: QueuePage | null };
}

export const PanelContext = createContext<Panel | null>(null);

export function usePanel(): Panel {
  const panel = useContext(PanelContext);
  if (panel === null) throw new Error('No panel context');
  return panel;
}

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  reload(): void;
  set(data: T): void;
}

/**
 * One call when the screen opens (and one per `reload` or change of `key`): never on a timer.
 * With `initial` (what the screen had when it was left) the first call is not made.
 */
export function useLoad<T>(load: () => Promise<T>, key = '', initial?: T): Loaded<T> {
  const { handle } = usePanel();
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>(initial === undefined ? { key } : { key, data: initial });
  const [version, setVersion] = useState(0);
  const seeded = useRef(initial === undefined ? undefined : key);
  useEffect(() => {
    if (seeded.current === key && version === 0) return;
    seeded.current = undefined;
    let live = true;
    load().then(
      (data) => live && setState({ key, data }),
      (error: unknown) => live && setState({ key, error: handle(error) }),
    );
    return () => {
      live = false;
    };
    // Only `key` and `reload` ask again.
  }, [key, version]);
  // An answer for the list shown before ("Load more", then another filter) is not for this one.
  const shown = useRef(key);
  shown.current = key;
  const current = state.key === key ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    reload: () => setVersion((n) => n + 1),
    set: (data) => {
      if (shown.current === key) setState({ key, data });
    },
  };
}
