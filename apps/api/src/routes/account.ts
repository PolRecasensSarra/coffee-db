import { bearerToken, isLocal } from '@coffee-db/auth';
import { CATALOG_WRITES, LIBRARY_SQL, PHOTO_DELETE_CHUNK, PHOTO_DELETE_ROUNDS, PHOTOS_SQL } from '@coffee-db/db';
import type { ApiDeps, Env } from '../app.ts';
import { ApiError } from '../errors.ts';
import { tokenOf, type Ctx } from '../pipeline.ts';

/** Deleting the account needs a sign-in this recent (block 5.5). */
export const RECENT_SIGN_IN_SECONDS = 5 * 60;
/** Library rows the delete statement removes at most at once. */
export const LIBRARY_DELETE_CHUNK = 1000;
/** Chunks per request; more items than this answer 202 and the app calls again. */
export const LIBRARY_DELETE_ROUNDS = 8;

const IDENTITY_TOOLKIT = 'identitytoolkit.googleapis.com/v1/accounts:delete';

/** Where the Auth account is deleted; null = not configured (local without the emulator: skipped). */
function authDeleteTarget(env: Env): { url: string; key: string } | null | 'skip' {
  if (isLocal(env.ENV)) {
    const host = env.FIREBASE_AUTH_EMULATOR_HOST;
    return host === undefined || host === '' ? 'skip' : { url: `http://${host}/${IDENTITY_TOOLKIT}`, key: 'local' };
  }
  const key = env.FIREBASE_API_KEY;
  return key === undefined || key === '' ? null : { url: `https://${IDENTITY_TOOLKIT}`, key };
}

/**
 * DELETE /v1/me (block 5.5, decision 22). Repeatable: if it stops halfway,
 * calling it again finishes the job.
 * 1. A sign-in of < 5 minutes.
 * 2. Catalog, one statement: the user row goes; their coffees and reports
 *    stay with no author (foreign keys), their events go.
 * 3. Photos: every one, in chunks; many answer 202 to call again.
 * 4. Library: every item, in chunks; a huge one answers 202 to call again.
 * 5. The Auth account, with the user's own ID token (Identity Toolkit).
 */
export async function deleteMe(c: Ctx, deps: ApiDeps) {
  const token = tokenOf(c);
  const now = deps.now();
  if (Math.floor(now / 1000) - token.authTime > RECENT_SIGN_IN_SECONDS) {
    throw new ApiError(403, 'forbidden', 'Sign in again to delete your account.', { reauthenticate: true });
  }
  const target = authDeleteTarget(c.env);
  if (target === null) throw new ApiError(503, 'internal', 'Deleting accounts is not available right now.');

  await c.get('db').batch([{ sql: CATALOG_WRITES.deleteUser, params: [token.uid] }], { idempotent: true });

  const photos = c.get('photos');
  for (let round = 0; ; round++) {
    if (round === PHOTO_DELETE_ROUNDS) return c.json({ deleted: false, retry: true }, 202);
    const removed = await photos.run({ sql: PHOTOS_SQL.deleteSome, params: [token.uid] }, { idempotent: true });
    if (removed < PHOTO_DELETE_CHUNK) break;
  }

  const library = c.get('library');
  for (let round = 0; ; round++) {
    if (round === LIBRARY_DELETE_ROUNDS) return c.json({ deleted: false, retry: true }, 202);
    const removed = await library.run({ sql: LIBRARY_SQL.deleteSome, params: [token.uid] }, { idempotent: true });
    if (removed < LIBRARY_DELETE_CHUNK) break;
  }

  if (target !== 'skip') {
    const response = await deps.fetch(target.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': target.key },
      body: JSON.stringify({ idToken: bearerToken(c.req.raw) }),
    });
    // Already gone (deleted from the console, or a retry): that is done too.
    if (!response.ok && !(await response.text()).includes('USER_NOT_FOUND')) {
      throw new ApiError(503, 'internal', 'Your data is deleted; finishing the account failed. Try again.', { retry: true });
    }
  }
  return c.json({ deleted: true });
}
