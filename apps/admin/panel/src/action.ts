/** One action at a time, with what to tell the admin when it ends. */
import { useState } from 'react';
import { usePanel } from './panel.ts';

export function useAction(onError?: (error: unknown) => void) {
  const { handle } = usePanel();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const run = (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(undefined);
    action()
      .then(
        (text) => setMessage(text ?? undefined),
        (error: unknown) => {
          setMessage(handle(error));
          onError?.(error);
        },
      )
      .finally(() => setBusy(false));
  };
  return { busy, message, run };
}
