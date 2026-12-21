/**
 * Users' own coffee photos (D1 `PHOTOS`, card BumxdFXf). Only the owner's
 * uid, taken from the token, ever reaches these statements; nothing internal
 * reads them (removing gone accounts only deletes), and they are not in the
 * daily export.
 */

/** Photos one user may keep (one per library coffee). */
export const PHOTOS_PER_USER = 500;
/** Deleting an account: photos removed per statement… */
export const PHOTO_DELETE_CHUNK = 100;
/** …and statements per request; more answers 202 and the app calls again. */
export const PHOTO_DELETE_ROUNDS = 8;

export const PHOTOS_SQL = {
  /**
   * Stores or replaces the photo of one coffee. A new one only while the user
   * has fewer than ?6; returns no row when refused. Params: uid, coffee id,
   * photo id, bytes, now, PHOTOS_PER_USER.
   */
  upsert:
    'INSERT INTO photos (uid, coffee_id, photo_id, bytes, updated_at) SELECT ?1, ?2, ?3, ?4, ?5 ' +
    'WHERE EXISTS (SELECT 1 FROM photos WHERE uid = ?1 AND coffee_id = ?2) OR (SELECT count(*) FROM photos WHERE uid = ?1) < ?6 ' +
    'ON CONFLICT (uid, coffee_id) DO UPDATE SET photo_id = excluded.photo_id, bytes = excluded.bytes, updated_at = excluded.updated_at ' +
    'RETURNING photo_id',
  /**
   * Whether `upsert` would take the photo: asked first, so a refused one does
   * not use the day's maximum. Params: uid, coffee id, PHOTOS_PER_USER.
   */
  hasRoom:
    'SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM photos WHERE uid = ?1 AND coffee_id = ?2) ' +
    'OR (SELECT count(*) FROM photos WHERE uid = ?1) < ?3',
  /** Params: uid, coffee id. */
  get: 'SELECT photo_id, bytes FROM photos WHERE uid = ?1 AND coffee_id = ?2',
  /** Params: uid, coffee id. */
  deleteOne: 'DELETE FROM photos WHERE uid = ?1 AND coffee_id = ?2',
  /** The photos of deleted coffees. Params: uid, JSON array of coffee ids. */
  deleteMany: 'DELETE FROM photos WHERE uid = ?1 AND coffee_id IN (SELECT value FROM json_each(?2))',
  /** Deleting an account, PHOTO_DELETE_CHUNK at a time. Params: uid. */
  deleteSome:
    'DELETE FROM photos WHERE uid = ?1 AND coffee_id IN (SELECT coffee_id FROM photos WHERE uid = ?1 LIMIT 100)',
} as const;

/** Photos of several deleted accounts, PHOTO_DELETE_CHUNK at a time. Param: JSON array of uids. */
export const PHOTOS_DELETE_MANY =
  'DELETE FROM photos WHERE (uid, coffee_id) IN (SELECT uid, coffee_id FROM photos WHERE uid IN (SELECT value FROM json_each(?1)) LIMIT 100)';
