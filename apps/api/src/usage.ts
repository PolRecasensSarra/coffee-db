import { DAILY_CHARS, DAILY_ITEMS, LIBRARY_SQL, utcDayKey, type Db } from '@coffee-db/db';
import { ApiError } from './errors.ts';

/**
 * Counts what the user is about to write in their cloud library, or answers
 * 429 past the day's maximum (UTC, like the free plan's limits). Called right
 * before writing. A write that fails afterwards stays counted: harmless.
 */
export async function countUsage(library: Db, uid: string, now: number, items: number, chars: number): Promise<void> {
  const counted = await library.first<{ items: number }>({
    sql: LIBRARY_SQL.countUsage,
    params: [utcDayKey(now), uid, items, chars, DAILY_ITEMS, DAILY_CHARS],
  });
  if (counted === null) throw new ApiError(429, 'rateLimited', 'You saved the most changes allowed for today.');
}
