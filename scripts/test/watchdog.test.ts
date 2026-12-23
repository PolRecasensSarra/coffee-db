import { describe, expect, it } from 'vitest';
import { MAX_BACKUP_AGE_MS, backupAge } from '../lib/watchdog.ts';

const NOW = Date.UTC(2026, 11, 23, 7, 23);

describe('watchdog', () => {
  it('accepts a backup of up to 20 hours', () => {
    expect(backupAge({ createdAt: NOW - 4.4 * 3_600_000 }, NOW)).toBe(4.4);
    expect(backupAge({ createdAt: NOW - MAX_BACKUP_AGE_MS }, NOW)).toBe(20);
  });

  it('fails the same day a backup is missing, also after one started late by hand', () => {
    expect(() => backupAge({ createdAt: Date.UTC(2026, 11, 22, 3) }, NOW)).toThrow('28.4 hours old');
    expect(() => backupAge({ createdAt: Date.UTC(2026, 11, 22, 10, 1) }, NOW)).toThrow('21.4 hours old');
  });

  it('fails when it is older, or there is no date', () => {
    expect(() => backupAge({ createdAt: NOW - MAX_BACKUP_AGE_MS - 1 }, NOW)).toThrow('20 hours old');
    expect(() => backupAge(null, NOW)).toThrow('no date');
    expect(() => backupAge({}, NOW)).toThrow('no date');
    expect(() => backupAge({ createdAt: Number.NaN }, NOW)).toThrow('no date');
  });
});
