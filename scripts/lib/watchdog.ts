/** The checks of `watchdog.yml`: is the last backup recent, and are the old ones gone? */
import type { StoredBackup } from './backup-store.ts';

const HOUR = 60 * 60 * 1000;

/**
 * At 07:23 UTC the day's backup is about 4 hours old. When it is missing, the
 * one before is about 28, or 21 if that one was started late by hand.
 */
export const MAX_BACKUP_AGE_MS = 20 * HOUR;

/** The privacy policy says 30 days. A backup is deleted on the first run after 29. */
export const MAX_KEPT_MS = 30.5 * 24 * HOUR;

/** Hours since the last backup and days since the first; an error when either is too old. */
export function checkBackups(stored: readonly Pick<StoredBackup, 'at' | 'draft'>[], now: number): { hours: number; days: number } {
  const finished = stored.filter((backup) => !backup.draft).map((backup) => backup.at);
  if (finished.length === 0) throw new Error('There are no backups');
  const age = now - Math.max(...finished);
  const hours = Math.round((age / HOUR) * 10) / 10;
  if (age > MAX_BACKUP_AGE_MS) throw new Error(`The last backup is ${hours} hours old`);
  // Drafts count here: they may hold data too.
  const oldest = now - Math.min(...stored.map((backup) => backup.at));
  const days = Math.floor(oldest / (24 * HOUR));
  if (oldest > MAX_KEPT_MS) throw new Error(`A backup of ${days} days was not deleted`);
  return { hours, days };
}
