import { describe, expect, it } from 'vitest';
import { MAX_BACKUP_AGE_MS, MAX_KEPT_MS, checkBackups } from '../lib/watchdog.ts';

const NOW = Date.UTC(2026, 11, 23, 7, 23);
const HOUR = 3_600_000;
const at = (time: number, draft = false) => ({ at: time, draft });

describe('watchdog', () => {
  it('accepts a last backup of up to 20 hours', () => {
    expect(checkBackups([at(NOW - 28 * HOUR), at(NOW - 4.4 * HOUR)], NOW)).toEqual({ hours: 4.4, days: 1 });
    expect(checkBackups([at(NOW - MAX_BACKUP_AGE_MS)], NOW)).toEqual({ hours: 20, days: 0 });
  });

  it('fails the same day a backup is missing, also after one started late by hand', () => {
    expect(() => checkBackups([at(Date.UTC(2026, 11, 22, 3))], NOW)).toThrow('28.4 hours old');
    expect(() => checkBackups([at(Date.UTC(2026, 11, 22, 10, 1))], NOW)).toThrow('21.4 hours old');
    expect(() => checkBackups([at(NOW - MAX_BACKUP_AGE_MS - 1)], NOW)).toThrow('20 hours old');
  });

  it('fails when there is none, or only one that never finished', () => {
    expect(() => checkBackups([], NOW)).toThrow('no backups');
    expect(() => checkBackups([at(NOW - HOUR, true)], NOW)).toThrow('no backups');
  });

  it('fails when an old one is still there, finished or not', () => {
    const recent = at(NOW - 4 * HOUR);
    expect(checkBackups([at(NOW - MAX_KEPT_MS), recent], NOW).days).toBe(30);
    expect(() => checkBackups([at(NOW - MAX_KEPT_MS - 1), recent], NOW)).toThrow('30 days was not deleted');
    expect(() => checkBackups([at(NOW - 40 * 24 * HOUR, true), recent], NOW)).toThrow('40 days was not deleted');
  });
});
