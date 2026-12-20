/**
 * POST /v1/coffees (block 5.4) and the duplicate rules the API owns (block 6,
 * server side): idempotent retries, someone else's id, exact and similar
 * duplicates, roaster resolution, photos, limits (30 s, 30 pending, 20 a
 * day, guaranteed by the DB even for simultaneous requests) and lockdown.
 */
import { newUuidV7 } from '@coffee-db/core-ts';
import { utcDayKey } from '@coffee-db/db';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN_UID,
  AUTHOR_UID,
  BANNED_UID,
  START,
  USER_UID,
  banUser,
  coffeeForm,
  harness,
  row,
  sql,
  submission,
  webp,
  type Harness,
} from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  await banUser(BANNED_UID);
});

/** Each test starts with users that may submit right away. */
beforeEach(async () => {
  await sql('UPDATE users SET last_submit_at = NULL, pending_count = 0, day_count = 0');
  h.clock.now = START;
});

const send = (coffee: unknown, as: Parameters<Harness['call']>[2] extends infer I ? (I extends { as?: infer U } ? U : never) : never = 'user', photos = {}) =>
  h.call('POST', '/v1/coffees', { as, form: coffeeForm(coffee, photos) });

async function count(table: string, where: string, ...params: unknown[]): Promise<number> {
  return (await row<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, ...params))?.n ?? 0;
}

describe('a new coffee', () => {
  it('201 writes the coffee, its parts, the roaster, counters and the event in one batch', async () => {
    const coffee = submission({
      name: 'Café de Burundi en grano 250g',
      roaster: { name: 'Brand New Coffee Roasters' },
      origins: [{ countryCode: 'BI', process: 'washed', varieties: ['Red Bourbon'], altitudeMin: 1700, altitudeMax: 1900 }],
      packages: [
        { weightG: 250, form: 'wholeBean', barcode: '8412345678905' },
        { weightG: 1000, form: 'ground', barcode: '2000000000008' },
      ],
      description: '<script>alert(1)</script>',
      productUrl: 'https://example.com/burundi',
    });
    const res = await send(coffee, 'user', { front: webp(), back: webp(400, 400) });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: coffee.id, status: 'pending' });

    const saved = await row<Record<string, unknown>>('SELECT * FROM coffees WHERE id = ?', coffee.id);
    expect(saved).toMatchObject({
      name: 'Café de Burundi en grano 250g',
      status: 'pending',
      created_by: USER_UID,
      created_via: 'app',
      name_key: 'burundi',
      has_front_photo: 1,
      has_back_photo: 1,
      description: '<script>alert(1)</script>',
      created_at: START,
      updated_at: START,
      reviewed_by: null,
    });
    const roaster = await row<Record<string, unknown>>('SELECT * FROM roasters WHERE id = ?', saved?.roaster_id);
    expect(roaster).toMatchObject({ name: 'Brand New Coffee Roasters', name_key: 'brand new', status: 'pending', coffee_count: 1 });
    expect(saved?.dedupe_key).toBe(`${roaster?.id}|burundi`);
    expect(await row('SELECT country_code, process, varieties, altitude_min FROM coffee_origins WHERE coffee_id = ?', coffee.id)).toEqual({
      country_code: 'BI',
      process: 'washed',
      varieties: '["Red Bourbon"]',
      altitude_min: 1700,
    });
    expect(await count('coffee_packages', 'coffee_id = ?', coffee.id)).toBe(2);
    // Only the valid GTIN; the shop code starting with 2 stays on the package only.
    expect(await count('barcodes', 'coffee_id = ?', coffee.id)).toBe(1);
    expect(await count('pending_photos', 'coffee_id = ?', coffee.id)).toBe(2);
    expect(await row('SELECT pending_count, day_count, day_key, last_submit_at FROM users WHERE uid = ?', USER_UID)).toEqual({
      pending_count: 1,
      day_count: 1,
      day_key: utcDayKey(START),
      last_submit_at: START,
    });
    expect(await count('events', "coffee_id = ? AND type = 'coffee_submitted' AND uid = ?", coffee.id, USER_UID)).toBe(1);
    expect(await row("SELECT value FROM meta WHERE key = 'last_change_at'")).toEqual({ value: String(START) });
    expect((await row<{ value: number }>("SELECT value FROM stats WHERE key = 'roasters.pending'"))?.value).toBeGreaterThanOrEqual(1);
    expect(h.lastLog().queries).toBeLessThanOrEqual(25);
  });

  it('marks coffees sent from the web app', async () => {
    const coffee = submission();
    const headers = {
      'X-Firebase-AppCheck': await h.appCheck({ sub: '1:123456:web:def' }),
      Authorization: `Bearer ${await h.idToken('web-user')}`,
    };
    const res = await h.call('POST', '/v1/coffees', { headers, form: coffeeForm(coffee) });
    expect(res.status).toBe(201);
    expect(await row('SELECT created_via FROM coffees WHERE id = ?', coffee.id)).toEqual({ created_via: 'web' });
  });

  it('never takes control fields or keys from the client (400)', async () => {
    for (const field of ['status', 'createdBy', 'nameKey', 'dedupeKey', 'mergedInto', 'hasFrontPhoto', 'updatedAt']) {
      expect((await send(submission({ [field]: 'x' }))).status, field).toBe(400);
    }
  });
});

describe('the automatic filter (card 5gjteBLj)', () => {
  const words = (id: string) => row<{ offensive_words: string | null }>('SELECT offensive_words FROM coffees WHERE id = ?', id);

  it('marks a coffee with an offensive word, and the answer does not change', async () => {
    const coffee = submission({ description: 'Un café de mierda' });
    const res = await send(coffee);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: coffee.id, status: 'pending' });
    expect(await words(coffee.id as string)).toEqual({ offensive_words: '["mierda"]' });
  });

  it('leaves a clean coffee unmarked', async () => {
    const coffee = submission({ description: 'Chocolate con leche y cacao' });
    expect((await send(coffee)).status).toBe(201);
    expect(await words(coffee.id as string)).toEqual({ offensive_words: null });
  });

  it("does not filter the admin's own coffees", async () => {
    const coffee = submission({ description: 'Un café de mierda' });
    expect((await send(coffee, 'admin')).status).toBe(201);
    expect(await words(coffee.id as string)).toEqual({ offensive_words: null });
  });

  it('also looks at the name of a roaster typed by the user', async () => {
    const coffee = submission({ roaster: { name: 'Puta Roasters' } });
    expect((await send(coffee)).status).toBe(201);
    expect(await words(coffee.id as string)).toEqual({ offensive_words: '["puta"]' });
  });
});

describe('the catalog id (Part 0-B)', () => {
  it('a retry by the same author answers 200 with the current state and writes nothing', async () => {
    const coffee = submission();
    expect((await send(coffee, 'author')).status).toBe(201);
    await sql('UPDATE users SET last_submit_at = NULL WHERE uid = ?', AUTHOR_UID);
    const pending = await row('SELECT pending_count FROM users WHERE uid = ?', AUTHOR_UID);
    const retry = await send(coffee, 'author');
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ id: coffee.id, status: 'pending', mergedInto: null });
    expect(await row('SELECT pending_count FROM users WHERE uid = ?', AUTHOR_UID)).toEqual(pending);
    expect(await count('events', 'coffee_id = ?', coffee.id)).toBe(1);
  });

  it('a retry still works at the limits (it is not a new submission)', async () => {
    const coffee = submission();
    expect((await send(coffee, 'author')).status).toBe(201);
    expect((await send(coffee, 'author')).status).toBe(200); // within 30 s
  });

  it('two identical requests at once: one creates, the other is the retry', async () => {
    const coffee = submission();
    const statuses = (await Promise.all([send(coffee, 'author'), send(coffee, 'author')])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 201]);
    expect(await count('coffees', 'id = ?', coffee.id)).toBe(1);
  });

  it('the same id from someone else is 409, never a retry', async () => {
    const coffee = submission();
    expect((await send(coffee, 'author')).status).toBe(201);
    const res = await send(coffee, 'user');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'duplicate' } });
    expect(await row('SELECT created_by FROM coffees WHERE id = ?', coffee.id)).toEqual({ created_by: AUTHOR_UID });
  });

  it.each([
    ['in the future', () => newUuidV7(START + 120_000)],
    ['not a v7', () => '0199aaaa-0000-4000-8000-000000000001'],
    ['upper case', () => newUuidV7(START).toUpperCase()],
  ])('400 for an id %s', async (_name, id) => {
    expect((await send(submission({ id: id() }))).status).toBe(400);
  });
});

describe('roasters (block 4.3)', () => {
  it('reuses the roaster with the same name_key instead of creating another ("Nomad" / "NOMAD COFFEE")', async () => {
    const first = submission({ roaster: { name: 'Nomad' } });
    expect((await send(first, 'author')).status).toBe(201);
    const second = submission({ roaster: { name: 'NOMAD COFFEE ROASTERS' } });
    expect((await send(second, 'user')).status).toBe(201);
    const ids = await row<{ a: string; b: string }>(
      'SELECT (SELECT roaster_id FROM coffees WHERE id = ?) AS a, (SELECT roaster_id FROM coffees WHERE id = ?) AS b',
      first.id,
      second.id,
    );
    expect(ids?.a).toBe(ids?.b);
    expect(await row('SELECT coffee_count FROM roasters WHERE id = ?', ids?.a)).toEqual({ coffee_count: 2 });
  });

  it('uses a chosen roaster id, and the good one when that roaster was merged', async () => {
    const good = newUuidV7(START - 10);
    const old = newUuidV7(START - 9);
    await sql("INSERT INTO roasters (id, name, name_key, status, created_at, updated_at) VALUES (?, 'Good', 'good', 'approved', 1, 1)", good);
    await sql("INSERT INTO roasters (id, name, name_key, status, merged_into, created_at, updated_at) VALUES (?, 'Old', 'old', 'merged', ?, 1, 1)", old, good);
    const coffee = submission({ roaster: { id: old } });
    expect((await send(coffee)).status).toBe(201);
    expect(await row('SELECT roaster_id FROM coffees WHERE id = ?', coffee.id)).toEqual({ roaster_id: good });
  });

  it('400 for a roaster id that does not exist, or a name with no letters', async () => {
    expect((await send(submission({ roaster: { id: newUuidV7(START) } }))).status).toBe(400);
    expect((await send(submission({ roaster: { name: '!!!' } }))).status).toBe(400);
  });
});

describe('duplicates (block 6.2–6.3, server side)', () => {
  it('409 with the existing coffee for the same roaster + name, whatever the client wrote', async () => {
    const first = submission({ name: 'Kenya Kiambu', roaster: { name: 'Dup Roasters' } });
    expect((await send(first, 'author')).status).toBe(201);
    const res = await send(submission({ name: 'KENYA  Kiambu whole bean 12 oz', roaster: { name: 'dup coffee' } }), 'user');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: { code: 'duplicate', message: expect.any(String), existing: { id: first.id, name: 'Kenya Kiambu', status: 'pending' } },
    });
  });

  it('409 for a barcode that is already taken, and nothing is written', async () => {
    const first = submission({ packages: [{ form: 'wholeBean', barcode: '4006381333931' }] });
    expect((await send(first, 'author')).status).toBe(201);
    const second = submission({ name: 'Another name', packages: [{ form: 'ground', barcode: '4006381333931' }] });
    const res = await send(second, 'user');
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: 'duplicate', existing: { id: first.id } } });
    expect(await count('coffees', 'id = ?', second.id)).toBe(0);
  });

  it('two simultaneous submissions with the same barcode: the UNIQUE lets one through', async () => {
    const a = submission({ name: 'Race A', packages: [{ form: 'wholeBean', barcode: '5901234123457' }] });
    const b = submission({ name: 'Race B', packages: [{ form: 'wholeBean', barcode: '5901234123457' }] });
    const statuses = (await Promise.all([send(a, 'author'), send(b, 'user')])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(await count('barcodes', "barcode = '5901234123457'")).toBe(1);
  });

  it('a rejected coffee does not block a new one with the same name', async () => {
    const first = submission({ name: 'Rwanda Huye', roaster: { name: 'Rejecting Roasters' } });
    expect((await send(first, 'author')).status).toBe(201);
    await sql("UPDATE coffees SET status = 'rejected' WHERE id = ?", first.id);
    expect((await send(submission({ name: 'Rwanda Huye', roaster: { name: 'Rejecting Roasters' } }), 'user')).status).toBe(201);
  });

  it('stores similar coffees of the same roaster for the admin, with the ones the user dismissed', async () => {
    const roaster = { name: 'Similar Roasters' };
    const a = submission({ name: 'Ethiopia Guji', roaster });
    const b = submission({ name: 'Colombia Huila', roaster, origins: [{ countryCode: 'CO', process: 'washed' }, { countryCode: 'BR', process: 'natural' }] });
    expect((await send(a, 'author')).status).toBe(201);
    expect((await send(b, 'admin')).status).toBe(201);
    const c = submission({
      name: 'Ethiopia Guji Natural',
      roaster,
      origins: [{ countryCode: 'BR', process: 'natural' }, { countryCode: 'CO', process: 'washed' }],
      dismissedDuplicates: [a.id],
    });
    expect((await send(c, 'user')).status).toBe(201);
    const saved = await row<{ possible_duplicates: string }>('SELECT possible_duplicates FROM coffees WHERE id = ?', c.id);
    expect(JSON.parse(saved!.possible_duplicates)).toEqual(
      expect.arrayContaining([
        { id: a.id, reason: 'name', dismissed: true },
        { id: b.id, reason: 'components', dismissed: false },
      ]),
    );
  });

  it('"Etiopía 1" and "Etiopía 2" are similar but not the same: both are accepted', async () => {
    const roaster = { name: 'Numbered Roasters' };
    expect((await send(submission({ name: 'Etiopía 1', roaster }), 'author')).status).toBe(201);
    expect((await send(submission({ name: 'Etiopía 2', roaster }), 'user')).status).toBe(201);
  });

  it('400 when the name has nothing to compare (only punctuation)', async () => {
    expect((await send(submission({ name: '¡¡¡!!!' }))).status).toBe(400);
  });
});

describe('photos (Principle 3.2)', () => {
  it.each([
    ['not a WebP (PNG)', () => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...new Array(60).fill(0)]), 400],
    ['an SVG', () => new TextEncoder().encode('<svg><script>alert(1)</script></svg>'.padEnd(64)), 400],
    ['wider than 1200 px', () => webp(1201, 800), 400],
    ['larger than 120 KB', () => webp(800, 600, 122_881), 413],
  ])('%s → %s', async (_name, photo, status) => {
    const coffee = submission();
    expect((await send(coffee, 'user', { front: photo() })).status).toBe(status);
    expect(await count('coffees', 'id = ?', coffee.id)).toBe(0);
  });

  it('accepts exactly 120 KB and 1200 px', async () => {
    expect((await send(submission(), 'user', { front: webp(1200, 1200, 122_880) })).status).toBe(201);
  });
});

describe('the request', () => {
  it('415 for JSON instead of multipart', async () => {
    expect((await h.call('POST', '/v1/coffees', { as: 'user', json: submission() })).status).toBe(415);
  });

  it('400 for an unknown part, a repeated part or no coffee', async () => {
    const extra = coffeeForm(submission());
    extra.set('side', 'x');
    expect((await h.call('POST', '/v1/coffees', { as: 'user', form: extra })).status).toBe(400);
    const twice = coffeeForm(submission());
    twice.append('coffee', '{}');
    expect((await h.call('POST', '/v1/coffees', { as: 'user', form: twice })).status).toBe(400);
    const none = new FormData();
    none.set('front', new File([webp()], 'f.webp'));
    expect((await h.call('POST', '/v1/coffees', { as: 'user', form: none })).status).toBe(400);
  });

  it('413 for a body over 300 KB', async () => {
    const form = coffeeForm(submission(), { front: webp(100, 100, 100_000), back: webp(100, 100, 100_000) });
    form.set('coffee', JSON.stringify({ ...submission(), pad: 'x'.repeat(120_000) }));
    expect((await h.call('POST', '/v1/coffees', { as: 'user', form })).status).toBe(413);
  });
});

describe('limits (block 5.8)', () => {
  it('429 within 30 s of the previous submission, fine after', async () => {
    expect((await send(submission())).status).toBe(201);
    h.clock.now += 29_000;
    const res = await send(submission());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'rateLimited' } });
    h.clock.now += 1_000;
    expect((await send(submission())).status).toBe(201);
  });

  it('429 with 30 pending', async () => {
    await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', USER_UID);
    await sql('UPDATE users SET pending_count = 30 WHERE uid = ?', USER_UID);
    expect((await send(submission())).status).toBe(429);
  });

  it('429 after 20 today; the next day starts again', async () => {
    await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', USER_UID);
    await sql('UPDATE users SET day_key = ?, day_count = 20 WHERE uid = ?', utcDayKey(START), USER_UID);
    expect((await send(submission())).status).toBe(429);
    h.clock.now += 86_400_000;
    expect((await send(submission())).status).toBe(201);
    expect(await row('SELECT day_count FROM users WHERE uid = ?', USER_UID)).toEqual({ day_count: 1 });
  });

  it('two at once at 29 pending: the CHECK of the DB stops the second (429)', async () => {
    await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', USER_UID);
    await sql('UPDATE users SET pending_count = 29 WHERE uid = ?', USER_UID);
    const a = submission();
    const b = submission();
    const statuses = (await Promise.all([send(a), send(b)])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 429]);
    expect(await row('SELECT pending_count FROM users WHERE uid = ?', USER_UID)).toEqual({ pending_count: 30 });
  });

  it('an admin has no daily limits ("Upload several", block 13) and no counters', async () => {
    await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', ADMIN_UID);
    await sql('UPDATE users SET pending_count = 30, day_key = ?, day_count = 20 WHERE uid = ?', utcDayKey(START), ADMIN_UID);
    for (let i = 0; i < 3; i++) expect((await send(submission(), 'admin')).status).toBe(201);
    expect(await row('SELECT pending_count FROM users WHERE uid = ?', ADMIN_UID)).toEqual({ pending_count: 30 });
  });

  it('403 banned, 403 unverified, 503 lockdown', async () => {
    expect((await send(submission(), 'banned')).status).toBe(403);
    expect((await send(submission(), 'unverified')).status).toBe(403);
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', 'true', 1)");
    h.deps.lockdown.until = 0;
    const res = await send(submission());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: 'lockdown' } });
    await sql("DELETE FROM settings WHERE key = 'lockdown'");
    h.deps.lockdown.until = 0;
  });
});
