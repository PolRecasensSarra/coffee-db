import { CATALOG_QUERIES, type Db } from '@coffee-db/db';

/**
 * The emergency switch (Principle 2, layer 9): a `settings` row the API
 * reads before every user write, cached 30 s per instance, so turning it on
 * takes up to 30 s to apply everywhere (accepted, block 5).
 */
export const LOCKDOWN_CACHE_MS = 30_000;

export interface LockdownCache {
  value: boolean;
  until: number;
}

export function newLockdownCache(): LockdownCache {
  return { value: false, until: 0 };
}

/** `true`, or `{"enabled": true}`; anything else (or no row) is off. */
export function parseLockdown(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === true) return true;
    return typeof parsed === 'object' && parsed !== null && (parsed as { enabled?: unknown }).enabled === true;
  } catch {
    return false;
  }
}

export async function isLockedDown(db: Db, cache: LockdownCache, now: number): Promise<boolean> {
  if (now < cache.until) return cache.value;
  const row = await db.first<{ value: string }>({ sql: CATALOG_QUERIES.setting, params: ['lockdown'] });
  cache.value = parseLockdown(row?.value);
  cache.until = now + LOCKDOWN_CACHE_MS;
  return cache.value;
}
