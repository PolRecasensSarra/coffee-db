/** The check of `watchdog.yml`: is the last backup recent enough? */
import type { Manifest } from './backup.ts';

/**
 * At 07:23 UTC the day's backup is about 4 hours old. When it is missing, the
 * one before is about 28, or 21 if that one was started late by hand.
 */
export const MAX_BACKUP_AGE_MS = 20 * 60 * 60 * 1000;

/** Hours since the backup; an error when it is too old or its date makes no sense. */
export function backupAge(manifest: Partial<Pick<Manifest, 'createdAt'>> | null, now: number): number {
  const createdAt = manifest?.createdAt;
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) throw new Error('The manifest of the last backup has no date');
  const age = now - createdAt;
  const hours = Math.round(age / 360_000) / 10;
  if (age > MAX_BACKUP_AGE_MS) throw new Error(`The last backup is ${hours} hours old`);
  return hours;
}
