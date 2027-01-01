/** Asks before leaving a screen with unsaved changes: reload, close, links, "back" and go(). */
import { ConfirmDialog } from '@coffee-db/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { holdRoute } from './router.ts';

interface Question {
  title?: string;
  text?: string;
}

export function useLeaveGuard(dirty: boolean, { title = 'Leave without saving?', text = 'Your changes to this coffee will be lost.' }: Question = {}) {
  const [target, setTarget] = useState<string>();
  const off = useRef(false);

  useEffect(() => {
    if (!dirty) return;
    off.current = false;
    const here = window.location.hash;
    holdRoute(here);
    const unload = (event: BeforeUnloadEvent) => {
      if (!off.current) event.preventDefault();
    };
    const change = () => {
      const wanted = window.location.hash;
      if (off.current || wanted === here) return;
      window.history.replaceState(null, '', here || window.location.pathname + window.location.search);
      setTarget(wanted);
    };
    window.addEventListener('beforeunload', unload);
    window.addEventListener('hashchange', change);
    return () => {
      window.removeEventListener('beforeunload', unload);
      window.removeEventListener('hashchange', change);
      holdRoute(null);
    };
  }, [dirty]);

  /** For leaving on purpose (saved, decided): no question until the form is dirty again. */
  const release = useCallback(() => {
    off.current = true;
    holdRoute(null);
  }, []);

  const dialog = (
    <ConfirmDialog
      open={target !== undefined}
      title={title}
      confirmLabel="Leave"
      cancelLabel="Stay"
      danger
      onClose={() => setTarget(undefined)}
      onConfirm={() => {
        release();
        setTarget(undefined);
        window.location.hash = target ?? '';
      }}
    >
      <p className="text-sm">{text}</p>
    </ConfirmDialog>
  );
  return { dialog, release };
}
