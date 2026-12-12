/** Light or dark (block 22b). `<html data-theme>` always holds the resolved one; theme-init.js sets it before the first paint. */
import { useCallback, useEffect, useState } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';

const KEY = 'remembrew-theme';
const DARK = '(prefers-color-scheme: dark)';

export function readChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function saveChoice(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Not remembered, but still applied.
  }
}

export function applyTheme(choice: ThemeChoice): void {
  const theme = choice === 'system' ? (window.matchMedia(DARK).matches ? 'dark' : 'light') : choice;
  document.documentElement.dataset.theme = theme;
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setState] = useState(readChoice);

  const setChoice = useCallback((next: ThemeChoice) => {
    saveChoice(next);
    applyTheme(next);
    setState(next);
  }, []);

  useEffect(() => {
    if (choice !== 'system') return;
    const media = window.matchMedia(DARK);
    const follow = () => applyTheme('system');
    follow();
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  }, [choice]);

  return [choice, setChoice];
}
