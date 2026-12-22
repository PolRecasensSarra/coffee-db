import { LIBRARY_KINDS, LIBRARY_PAGE, LIBRARY_SQL, PHOTOS_SQL, TOMBSTONE_MS, type Query } from '@coffee-db/db';
import { z } from 'zod';
import type { ApiDeps } from '../app.ts';
import { ApiError, invalid } from '../errors.ts';
import { isLockedDown } from '../lockdown.ts';
import { readJson, tokenOf, type Ctx } from '../pipeline.ts';
import { countUsage } from '../usage.ts';

/** One item's JSON, as D1 stores it (its CHECK says the same). */
export const ITEM_MAX_CHARS = 32_768;

export const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * `<updated_at>.<kind>.<id>.<safe>`: the last position read (`~` as the kind
 * means "after every item of that time") and the server time from which the
 * phone has missed no deletion. Every deletion it has not seen yet is newer
 * than `safe`; once `safe` is older than the tombstones' life, one may have
 * been purged, so the phone starts over (resync).
 */
const CURSOR = /^(\d{1,15})\.([a-z]{1,16}|~)\.([A-Za-z0-9_-]{0,64})\.(\d{1,15})$/;

/** Clocks of different Cloudflare machines differ a little; a whole day covers it. */
export const CLOCK_MARGIN_MS = 24 * 60 * 60 * 1000;

const itemSchema = z.strictObject({
  kind: z.enum(LIBRARY_KINDS),
  id: z.string().regex(ITEM_ID),
  // The fields inside are the app's (block 21): kept as they come, unknown
  // ones included, so an older app never drops a newer one's fields (21.4).
  data: z.record(z.string().max(64), z.unknown()).nullable(),
});

const syncSchema = z.strictObject({
  cursor: z.string().max(100).nullable().optional(),
  changes: z.array(itemSchema).max(LIBRARY_PAGE).default([]),
});

interface ItemRow {
  kind: string;
  id: string;
  data: string | null;
  updated_at: number;
  deleted_at: number | null;
}

interface Cursor {
  updatedAt: number;
  kind: string;
  id: string;
  safe: number;
}

function parseCursor(cursor: string | null | undefined): Cursor | null {
  if (cursor === undefined || cursor === null || cursor === '') return null;
  const match = CURSOR.exec(cursor);
  if (match === null) throw invalid('Check these fields: cursor.');
  return { updatedAt: Number(match[1]), kind: match[2] as string, id: match[3] as string, safe: Number(match[4]) };
}

const cursorText = (at: Cursor) => `${at.updatedAt}.${at.kind}.${at.id}.${at.safe}`;

/**
 * POST /v1/library/sync (block 21.4): the phone sends its changed items
 * (≤ 500) and its cursor; it gets back what changed in the cloud since then
 * (≤ 500), the new cursor and the stamp of what it sent. Always the token's
 * uid: nobody reads or writes another user's library.
 *
 * A coffee sent as deleted loses its photo too (D1 `PHOTOS`).
 *
 * Uploads have a daily maximum per user (429 `rateLimited`): the phone keeps
 * its changes and sends them later. Downloading alone never counts.
 *
 * Last write wins per item, with the server's time. One `batch()`: the
 * upsert and the read of the changes, so nothing written by another phone
 * in between is skipped. Rows read ≈ rows changed.
 *
 * `resync: true` (the cursor is too old, or there was none): the pages that
 * follow are the whole library; when the last one arrives (`more: false`)
 * the phone drops its synced items that did not come, keeping unsent ones.
 */
export async function syncLibrary(c: Ctx, deps: ApiDeps) {
  const { uid } = tokenOf(c);
  const body = await readJson(c, syncSchema);
  const now = deps.now();

  const keys = body.changes.map((item) => `${item.kind}|${item.id}`);
  if (new Set(keys).size !== keys.length) throw invalid('Each item can only appear once per request.');
  const items = body.changes.map((item) => ({ kind: item.kind, id: item.id, data: item.data }));
  let chars = 0;
  for (const item of items) {
    const length = item.data === null ? 0 : JSON.stringify(item.data).length;
    chars += length;
    if (length > ITEM_MAX_CHARS) {
      throw new ApiError(413, 'tooLarge', 'An item is too large.', { kind: item.kind, id: item.id });
    }
  }
  // Downloading still works in lockdown; only writing waits.
  if (items.length > 0 && (await isLockedDown(c.get('db'), deps.lockdown, now))) {
    throw new ApiError(503, 'lockdown', 'Remembrew is read-only for a while. Try again later.');
  }

  const given = parseCursor(body.cursor);
  // Deletions older than TOMBSTONE_MS are purged (block 7): start over.
  const resync = given !== null && given.safe < now - TOMBSTONE_MS;
  const fresh = given === null || resync;
  const after = fresh ? { updatedAt: 0, kind: '', id: '', safe: now - CLOCK_MARGIN_MS } : given;

  const read: Query = {
    sql: LIBRARY_SQL.changesAfter,
    params: [uid, after.updatedAt, after.kind, after.id, JSON.stringify(keys), LIBRARY_PAGE],
  };
  if (items.length > 0) await countUsage(c.get('library'), uid, now, items.length, chars);
  const queries: Query[] =
    items.length === 0 ? [read] : [{ sql: LIBRARY_SQL.upsertItems, params: [uid, JSON.stringify(items), now] }, read];
  // Running it twice only stamps the same data again: safe to retry.
  const results = await c.get('library').batch<Record<string, unknown>>(queries, { idempotent: true });
  const rows = results.at(-1) as unknown as ItemRow[];
  const stamp = items.length === 0 ? null : Number((results[0]?.[0] as { updated_at: number }).updated_at);

  // A coffee sent as deleted loses its photo too; if this fails the phone repeats the request.
  const deletedCoffees = items.filter((item) => item.kind === 'coffee' && item.data === null).map((item) => item.id);
  if (deletedCoffees.length > 0) {
    await c.get('photos').run({ sql: PHOTOS_SQL.deleteMany, params: [uid, JSON.stringify(deletedCoffees)] }, { idempotent: true });
  }

  const more = rows.length === LIBRARY_PAGE;
  const last = rows.at(-1);
  let next: Cursor;
  if (more) {
    // Halfway through: the rest after the last row read; still safe from the same time.
    next = { updatedAt: (last as ItemRow).updated_at, kind: (last as ItemRow).kind, id: (last as ItemRow).id, safe: after.safe };
  } else {
    // Up to date: anything newer is written later, so it is newer than now.
    const safe = now - CLOCK_MARGIN_MS;
    if (stamp !== null) next = { updatedAt: stamp, kind: '~', id: '', safe };
    else if (last !== undefined) next = { updatedAt: last.updated_at, kind: last.kind, id: last.id, safe };
    else next = fresh ? { updatedAt: 0, kind: '~', id: '', safe } : { ...after, safe };
  }

  return c.json({
    changes: rows.map((row) => ({
      kind: row.kind,
      id: row.id,
      data: row.data === null ? null : (JSON.parse(row.data) as unknown),
      updatedAt: row.updated_at,
      deleted: row.deleted_at !== null,
    })),
    cursor: cursorText(next),
    more,
    resync,
    accepted: items.length,
    stamp,
  });
}
