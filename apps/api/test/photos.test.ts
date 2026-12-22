/** Users' own coffee photos (card BumxdFXf): /v1/library/photos/:coffeeId, sync deletions, account deletion. */
import { DAILY_ITEMS, PHOTOS_PER_USER, PHOTO_DELETE_CHUNK, PHOTO_DELETE_ROUNDS } from '@coffee-db/db';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { START, harness, libraryRows, librarySql, photosAll, photosRun, sql, webp, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

beforeEach(async () => {
  h.clock.now = START;
  h.deps.lockdown.until = 0;
  await sql('DELETE FROM settings');
});

let users = 0;
const newUid = () => `photo-user-${++users}`;

async function headersOf(uid: string): Promise<Record<string, string>> {
  return { 'X-Firebase-AppCheck': await h.appCheck(), Authorization: `Bearer ${await h.idToken(uid)}` };
}

/** A live coffee in the user's library. */
async function addCoffee(uid: string, id: string, deleted = false): Promise<void> {
  await librarySql(
    'INSERT INTO items (uid, kind, id, data, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
    uid,
    'coffee',
    id,
    deleted ? null : '{}',
    START,
    deleted ? START : null,
  );
}

async function put(uid: string, id: string, bytes: Uint8Array | null, contentType: string | null = 'image/webp'): Promise<Response> {
  const headers = await headersOf(uid);
  if (contentType !== null) headers['Content-Type'] = contentType;
  return h.call('PUT', `/v1/library/photos/${id}`, { headers, ...(bytes === null ? {} : { body: bytes }) });
}

const get = async (uid: string, id: string) => h.call('GET', `/v1/library/photos/${id}`, { headers: await headersOf(uid) });
const del = async (uid: string, id: string) => h.call('DELETE', `/v1/library/photos/${id}`, { headers: await headersOf(uid) });

async function sha256(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const photoRows = (uid: string) => photosAll<{ coffee_id: string; photo_id: string }>('SELECT coffee_id, photo_id FROM photos WHERE uid = ? ORDER BY coffee_id', uid);

async function seedPhotos(uid: string, count: number): Promise<void> {
  await photosRun(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?2)
     INSERT INTO photos (uid, coffee_id, photo_id, bytes, updated_at) SELECT ?1, 'seed-' || i, printf('%064d', i), x'00', ?3 FROM n`,
    uid,
    count,
    START,
  );
}

describe('PUT /v1/library/photos/:coffeeId', () => {
  it('stores the photo of an own coffee and answers its SHA-256', async () => {
    const uid = newUid();
    await addCoffee(uid, 'c1');
    const bytes = webp(800, 600, 500);
    const res = await put(uid, 'c1', bytes);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photoId: await sha256(bytes) });
    expect(await photoRows(uid)).toEqual([{ coffee_id: 'c1', photo_id: await sha256(bytes) }]);
  });

  it('a second PUT replaces it: same coffee, new photo id, still one row', async () => {
    const uid = newUid();
    await addCoffee(uid, 'c1');
    await put(uid, 'c1', webp(800, 600, 500));
    const other = webp(800, 600, 700);
    expect((await put(uid, 'c1', other)).status).toBe(200);
    expect(await photoRows(uid)).toEqual([{ coffee_id: 'c1', photo_id: await sha256(other) }]);
  });

  it('404 for a coffee that is not in the library, a deleted one, or another user\'s', async () => {
    const uid = newUid();
    const owner = newUid();
    await addCoffee(uid, 'gone', true);
    await addCoffee(owner, 'theirs');
    expect((await put(uid, 'missing', webp())).status).toBe(404);
    expect((await put(uid, 'gone', webp())).status).toBe(404);
    expect((await put(uid, 'theirs', webp())).status).toBe(404);
    expect(await photoRows(uid)).toEqual([]);
    expect(await photoRows(owner)).toEqual([]);
  });

  it('refuses what is not a WebP photo of the right size', async () => {
    const uid = newUid();
    await addCoffee(uid, 'c1');
    expect((await put(uid, 'c1', webp(), null)).status).toBe(415);
    expect((await put(uid, 'c1', webp(), 'image/jpeg')).status).toBe(415);
    expect((await put(uid, 'c1', webp(), 'IMAGE/WEBP')).status).toBe(200);
    expect((await put(uid, 'c1', new TextEncoder().encode('not an image at all, just text'))).status).toBe(400);
    expect((await put(uid, 'c1', webp(1300, 800))).status).toBe(400);
    expect((await put(uid, 'c1', webp(800, 600, 122_881))).status).toBe(413);
    expect((await put(uid, 'c1', new Uint8Array())).status).toBe(400);
    expect((await put(uid, 'c1', webp(1200, 1200, 122_880))).status).toBe(200);
  });

  it('a coffee id that is not valid is refused', async () => {
    const uid = newUid();
    // A "/" never reaches the route (Hono answers 404); 65 characters are a 400 from the handler.
    expect((await put(uid, `a/b`, webp())).status).toBe(404);
    expect((await put(uid, 'x'.repeat(65), webp())).status).toBe(400);
    expect((await put(uid, 'bad%20id', webp())).status).toBe(400);
  });

  it('at most PHOTOS_PER_USER photos: a new one is 409, replacing one is fine', async () => {
    const uid = newUid();
    await seedPhotos(uid, PHOTOS_PER_USER);
    await addCoffee(uid, 'new-one');
    await addCoffee(uid, 'seed-5');
    const refused = await put(uid, 'new-one', webp());
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'conflict' } });
    // A refused photo does not use the day's maximum.
    expect(await libraryRows('SELECT items FROM sync_usage WHERE uid = ?', uid)).toEqual([]);
    expect((await put(uid, 'seed-5', webp())).status).toBe(200);
    expect((await photoRows(uid)).length).toBe(PHOTOS_PER_USER);
  });
});

describe('daily maximum', () => {
  it('each photo counts as one item; past the maximum it is a 429 and the photo stays as it was', async () => {
    const uid = newUid();
    const day = Math.floor(START / 86_400_000);
    await addCoffee(uid, 'c1');
    await librarySql('INSERT INTO sync_usage (day, uid, items, chars) VALUES (?, ?, ?, 0)', day, uid, DAILY_ITEMS - 1);
    expect((await put(uid, 'c1', webp())).status).toBe(200);
    const before = await photoRows(uid);
    expect((await put(uid, 'c1', webp(800, 600, 90))).status).toBe(429);
    expect(await photoRows(uid)).toEqual(before);
    h.clock.now = (day + 1) * 86_400_000;
    expect((await put(uid, 'c1', webp(800, 600, 90))).status).toBe(200);
  });
});

describe('GET /v1/library/photos/:coffeeId', () => {
  it('gives the owner their bytes with the photo id', async () => {
    const uid = newUid();
    await addCoffee(uid, 'c1');
    const bytes = webp(800, 600, 400);
    await put(uid, 'c1', bytes);
    const res = await get(uid, 'c1');
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(res.headers.get('X-Photo-Id')).toBe(await sha256(bytes));
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('404 when there is no photo, or it is another user\'s', async () => {
    const uid = newUid();
    const owner = newUid();
    await addCoffee(owner, 'c1');
    await addCoffee(uid, 'c1');
    await put(owner, 'c1', webp());
    expect((await get(uid, 'c1')).status).toBe(404);
    expect((await get(uid, 'nothing')).status).toBe(404);
    expect((await get(owner, 'c1')).status).toBe(200);
  });
});

describe('DELETE /v1/library/photos/:coffeeId', () => {
  it('removes the photo, and is fine when it is not there', async () => {
    const uid = newUid();
    const other = newUid();
    await addCoffee(uid, 'c1');
    await addCoffee(other, 'c1');
    await put(uid, 'c1', webp());
    await put(other, 'c1', webp());
    const res = await del(uid, 'c1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(await photoRows(uid)).toEqual([]);
    expect((await del(uid, 'c1')).status).toBe(200);
    expect(await photoRows(other)).toHaveLength(1);
  });
});

describe('lockdown', () => {
  it('PUT and DELETE are 503, GET still answers', async () => {
    const uid = newUid();
    await addCoffee(uid, 'c1');
    expect((await put(uid, 'c1', webp())).status).toBe(200);
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', 'true', 1)");
    h.deps.lockdown.until = 0;
    const locked = await put(uid, 'c1', webp(800, 600, 90));
    expect(locked.status).toBe(503);
    expect((await del(uid, 'c1')).status).toBe(503);
    expect((await get(uid, 'c1')).status).toBe(200);
    expect(await photoRows(uid)).toHaveLength(1);
  });
});

describe('who may call', () => {
  it('no token or no App Check is a 401', async () => {
    for (const [method, init] of [
      ['PUT', { headers: { 'Content-Type': 'image/webp' }, body: webp() }],
      ['GET', {}],
      ['DELETE', {}],
    ] as const) {
      expect((await h.call(method, '/v1/library/photos/c1', init)).status).toBe(401);
      expect((await h.call(method, '/v1/library/photos/c1', { ...init, as: 'noAppCheck' })).status).toBe(401);
    }
  });
});

describe('sync and account deletion', () => {
  const syncCoffee = async (uid: string, id: string, data: Record<string, unknown> | null) =>
    h.call('POST', '/v1/library/sync', { headers: await headersOf(uid), json: { cursor: null, changes: [{ kind: 'coffee', id, data }] } });

  it('a coffee sent as deleted loses its photo; a live one and other users\' keep theirs', async () => {
    const uid = newUid();
    const other = newUid();
    await addCoffee(uid, 'c1');
    await addCoffee(uid, 'c2');
    await addCoffee(other, 'c1');
    for (const [who, id] of [[uid, 'c1'], [uid, 'c2'], [other, 'c1']] as const) await put(who, id, webp(800, 600, 100 + id.length));
    expect((await syncCoffee(uid, 'c2', { name: 'still here' })).status).toBe(200);
    expect(await photoRows(uid)).toHaveLength(2);
    expect((await syncCoffee(uid, 'c1', null)).status).toBe(200);
    expect((await photoRows(uid)).map((r) => r.coffee_id)).toEqual(['c2']);
    expect(await photoRows(other)).toHaveLength(1);
  });

  it('DELETE /v1/me removes the user\'s photos and nobody else\'s', async () => {
    const uid = newUid();
    const other = newUid();
    await seedPhotos(uid, 3);
    await seedPhotos(other, 2);
    const res = await h.call('DELETE', '/v1/me', { headers: await headersOf(uid) });
    expect(res.status).toBe(200);
    expect(await photoRows(uid)).toEqual([]);
    expect(await photoRows(other)).toHaveLength(2);
  });

  it('many photos are deleted over several calls (202, then 200)', async () => {
    const uid = newUid();
    await seedPhotos(uid, PHOTO_DELETE_CHUNK * PHOTO_DELETE_ROUNDS + 5);
    const first = await h.call('DELETE', '/v1/me', { headers: await headersOf(uid) });
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ deleted: false, retry: true });
    expect(await photoRows(uid)).toHaveLength(5);
    expect((await h.call('DELETE', '/v1/me', { headers: await headersOf(uid) })).status).toBe(200);
    expect(await photoRows(uid)).toEqual([]);
  });
});
