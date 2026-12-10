/** One-letter shortcuts: they press the button that carries `data-key`. */
import { useEffect } from 'react';

const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function useShortcuts(): void {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (TYPING.has((event.target as HTMLElement).tagName) || document.querySelector('dialog[open]') !== null) return;
      const key = event.key.toLowerCase();
      if (!/^[a-z?]$/.test(key)) return;
      const button = document.querySelector<HTMLButtonElement>(`button[data-key="${key}"]`);
      if (button === null) return;
      event.preventDefault();
      button.click();
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, []);
}
