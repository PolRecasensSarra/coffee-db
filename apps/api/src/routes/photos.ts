import { PHOTO_MAX_SIDE, readWebpInfo } from '@coffee-db/core-ts';
import { LIBRARY_SQL, PHOTOS_PER_USER, PHOTOS_SQL } from '@coffee-db/db';
import type { ApiDeps } from '../app.ts';
import { ApiError, invalid, notFound } from '../errors.ts';
import { readBody, tokenOf, type Ctx } from '../pipeline.ts';
import { countUsage } from '../usage.ts';
import { ITEM_ID } from './library.ts';

/** The coffee id of the path, or 400. */
function coffeeIdOf(c: Ctx): string {
  const id = c.req.param('coffeeId') ?? '';
  if (!ITEM_ID.test(id)) throw invalid('Check these fields: coffeeId.');
  return id;
}

const hex = (digest: ArrayBuffer) =>
  [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * PUT /v1/library/photos/:coffeeId (card BumxdFXf): stores or replaces the
 * one WebP (≤ 120 KB, ≤ 1200 px) of a coffee of the token's own library.
 * Repeating it with the same bytes changes nothing. At most PHOTOS_PER_USER
 * photos per user (409 `conflict`). Each one counts as one item of the day's
 * maximum of the library (429 `rateLimited`).
 */
export async function putPhoto(c: Ctx, deps: ApiDeps) {
  const { uid } = tokenOf(c);
  const coffeeId = coffeeIdOf(c);
  if (!(c.req.header('Content-Type') ?? '').toLowerCase().startsWith('image/webp')) {
    throw new ApiError(415, 'invalid', 'Send a WebP photo.');
  }
  const bytes = await readBody(c);
  if (bytes.byteLength === 0) throw invalid('The photo is empty.');
  const info = readWebpInfo(bytes);
  if (info === null) throw invalid('The photo is not a WebP image.');
  if (info.width > PHOTO_MAX_SIDE || info.height > PHOTO_MAX_SIDE) {
    throw invalid(`The photo is larger than ${PHOTO_MAX_SIDE} px.`);
  }
  const live = await c.get('library').first<{ ok: number }>({ sql: LIBRARY_SQL.liveCoffee, params: [uid, coffeeId] });
  if (live === null) throw notFound('Coffee not found.');

  const photoId = hex(await crypto.subtle.digest('SHA-256', bytes));
  const tooMany = () => new ApiError(409, 'conflict', 'You have too many photos.');
  const room = await c.get('photos').first<{ ok: number }>({ sql: PHOTOS_SQL.hasRoom, params: [uid, coffeeId, PHOTOS_PER_USER] });
  if (room === null) throw tooMany();
  const now = deps.now();
  await countUsage(c.get('library'), uid, now, 1, 0);
  const stored = await c.get('photos').first<{ photo_id: string }>({
    sql: PHOTOS_SQL.upsert,
    params: [uid, coffeeId, photoId, bytes, now, PHOTOS_PER_USER],
  });
  // Another request took the last place meanwhile.
  if (stored === null) throw tooMany();
  return c.json({ photoId });
}

/** GET /v1/library/photos/:coffeeId: the owner's photo, or 404. */
export async function getPhoto(c: Ctx) {
  const { uid } = tokenOf(c);
  const coffeeId = coffeeIdOf(c);
  const row = await c.get('photos').first<{ photo_id: string; bytes: ArrayBuffer | Uint8Array | number[] }>({
    sql: PHOTOS_SQL.get,
    params: [uid, coffeeId],
  });
  if (row === null) throw notFound('Photo not found.');
  // D1 gives a BLOB back as an ArrayBuffer, a Uint8Array or a list of numbers, depending on the runtime.
  const bytes = Array.isArray(row.bytes) ? Uint8Array.from(row.bytes) : row.bytes;
  return new Response(bytes, {
    status: 200,
    headers: { 'Content-Type': 'image/webp', 'X-Photo-Id': row.photo_id, 'Cache-Control': 'private, no-store' },
  });
}

/** DELETE /v1/library/photos/:coffeeId: removes it; 200 whether it existed or not. */
export async function deletePhoto(c: Ctx) {
  const { uid } = tokenOf(c);
  const coffeeId = coffeeIdOf(c);
  await c.get('photos').run({ sql: PHOTOS_SQL.deleteOne, params: [uid, coffeeId] }, { idempotent: true });
  return c.json({ deleted: true });
}
