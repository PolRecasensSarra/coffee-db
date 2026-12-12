import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom has <dialog> but not its methods.
HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
  this.open = false;
};

afterEach(() => {
  cleanup();
  window.location.hash = '';
  sessionStorage.clear();
});

// jsdom has no matchMedia. Tests change the system's mode with setSystemDark.
const media = Object.assign(new EventTarget(), { matches: false }) as EventTarget & { matches: boolean };
window.matchMedia = () => media as unknown as MediaQueryList;

export function setSystemDark(dark: boolean): void {
  media.matches = dark;
  media.dispatchEvent(new Event('change'));
}

afterEach(() => {
  media.matches = false;
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});
