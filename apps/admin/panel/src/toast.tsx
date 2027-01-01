/** Short "it was done" messages, floating bottom right. Errors stay on the page, in a Notice. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons.tsx';

const SHOWN_MS = 3000;
const UNDO_MS = 8000;
/** Of those without `undo`: one that can be taken back is never pushed out before its time. */
const MAX_SHOWN = 3;

/** With `undo`, a button that takes it back; it stays longer. */
type Show = (text: string, undo?: () => void) => void;

const ToastContext = createContext<Show | null>(null);

export function useToast(): Show {
  const show = useContext(ToastContext);
  if (show === null) throw new Error('No toast context');
  return show;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; text: string; undo?: (() => void) | undefined }[]>([]);
  const next = useRef(0);
  const show = useCallback<Show>((text, undo) => {
    const id = next.current++;
    setToasts((now) => {
      const all = [...now, { id, text, undo }];
      const plain = all.filter((toast) => toast.undo === undefined).slice(-MAX_SHOWN);
      return all.filter((toast) => toast.undo !== undefined || plain.includes(toast));
    });
  }, []);
  const close = useCallback((id: number) => setToasts((now) => now.filter((toast) => toast.id !== id)), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* Always there, so screen readers announce what is added to it. */}
      <div role="status" aria-live="polite" className="fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2">
        {toasts.map((toast) => (
          <Toast key={toast.id} id={toast.id} text={toast.text} undo={toast.undo} close={close} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ id, text, undo, close }: { id: number; text: string; undo: (() => void) | undefined; close: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => close(id), undo === undefined ? SHOWN_MS : UNDO_MS);
    return () => clearTimeout(timer);
  }, [id, undo, close]);
  if (undo !== undefined) {
    return (
      <div className="flex max-w-sm items-center gap-4 rounded-lg bg-stone-900 py-1.5 pr-1.5 pl-4 text-sm font-medium text-white shadow-lg dark:bg-stone-100 dark:text-stone-900">
        {text}
        <button
          type="button"
          className="cursor-pointer rounded-md px-2.5 py-1 font-semibold text-amber-300 hover:bg-white/10 dark:text-amber-400"
          onClick={() => {
            close(id);
            undo();
          }}
        >
          Undo
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      className="flex max-w-sm cursor-pointer items-center gap-2 rounded-lg bg-stone-900 px-4 py-2.5 text-left text-sm font-medium text-white shadow-lg dark:bg-stone-100 dark:text-stone-900"
      onClick={() => close(id)}
    >
      <Icon name="check" />
      {text}
    </button>
  );
}
