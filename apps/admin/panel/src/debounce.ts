/** A value that follows `value` only after it has stopped changing for `ms`: search as you type, without a request per key. */
import { useEffect, useState } from 'react';

export const TYPING_PAUSE_MS = 300;

export function useDebounced<T>(value: T, ms = TYPING_PAUSE_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
