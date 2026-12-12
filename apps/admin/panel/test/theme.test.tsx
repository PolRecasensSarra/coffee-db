import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { applyTheme, readChoice, saveChoice } from '../src/theme.ts';
import { ThemeSwitch } from '../src/theme-switch.tsx';
import { start } from './fakes.tsx';
import { setSystemDark } from './setup.ts';

const theme = () => document.documentElement.dataset.theme;
const radio = (name: string) => screen.getByRole('radio', { name });

describe('theme', () => {
  it('reads anything unknown as System', () => {
    localStorage.setItem('remembrew-theme', 'purple');
    expect(readChoice()).toBe('system');
    localStorage.setItem('remembrew-theme', 'dark');
    expect(readChoice()).toBe('dark');
  });

  it('forgets the choice for System', () => {
    saveChoice('light');
    expect(localStorage.getItem('remembrew-theme')).toBe('light');
    saveChoice('system');
    expect(localStorage.getItem('remembrew-theme')).toBeNull();
  });

  it('follows the system only for System', () => {
    setSystemDark(true);
    applyTheme('system');
    expect(theme()).toBe('dark');
    applyTheme('light');
    expect(theme()).toBe('light');
    setSystemDark(false);
    applyTheme('system');
    expect(theme()).toBe('light');
  });

  it('works when localStorage refuses', () => {
    const fail = () => {
      throw new Error('blocked');
    };
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail);
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail);
    expect(readChoice()).toBe('system');
    expect(() => saveChoice('dark')).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe('theme selector', () => {
  it('changes, remembers and goes back to the system', async () => {
    const user = userEvent.setup();
    render(<ThemeSwitch />);
    expect(radio('System').getAttribute('aria-checked')).toBe('true');
    await user.click(radio('Dark'));
    expect(theme()).toBe('dark');
    expect(localStorage.getItem('remembrew-theme')).toBe('dark');
    act(() => setSystemDark(false));
    expect(theme()).toBe('dark');
    await user.click(radio('System'));
    expect(localStorage.getItem('remembrew-theme')).toBeNull();
    expect(theme()).toBe('light');
    act(() => setSystemDark(true));
    expect(theme()).toBe('dark');
  });

  it('moves with the arrow keys', async () => {
    const user = userEvent.setup();
    render(<ThemeSwitch />);
    radio('System').focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(radio('Light'));
    expect(radio('Light').tabIndex).toBe(0);
    expect(radio('System').tabIndex).toBe(-1);
    await user.keyboard('{ArrowLeft}{ArrowUp}');
    expect(document.activeElement).toBe(radio('Dark'));
    await user.keyboard('{ArrowDown}x');
    expect(document.activeElement).toBe(radio('System'));
  });

  it('sits in the menu once signed in', async () => {
    start();
    expect(await screen.findByRole('radiogroup', { name: 'Theme' })).toBeTruthy();
  });
});
