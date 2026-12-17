/** Short "it was done" messages, floating bottom right. Errors stay on the page, in a Notice. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons.tsx';

const SHOWN_MS = 3000;
const MAX_SHOWN = 3;

type Show = (text: string) => void;

const ToastContext = createContext<Show | null>(null);

export function useToast(): Show {
  const show = useContext(ToastContext);
  if (show === null) throw new Error('No toast context');
  return show;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const next = useRef(0);
  const show = useCallback<Show>((text) => {
    const id = next.current++;
    setToasts((now) => [...now, { id, text }].slice(-MAX_SHOWN));
  }, []);
  const close = useCallback((id: number) => setToasts((now) => now.filter((toast) => toast.id !== id)), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* Always there, so screen readers announce what is added to it. */}
      <div role="status" aria-live="polite" className="fixed right-4 bottom-4 z-50 flex flex-col items-end gap-2">
        {toasts.map((toast) => (
          <Toast key={toast.id} id={toast.id} text={toast.text} close={close} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ id, text, close }: { id: number; text: string; close: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => close(id), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [id, close]);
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
