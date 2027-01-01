import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BANNED_UID, USER_UID, banUser, coffeeFixture, harness, row, sql, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  await banUser(BANNED_UID);
});

beforeEach(async () => {
  await sql('UPDATE users SET suggestion_count = 0');
});

const UNKNOWN = '0199ffff-0000-7000-8000-000000000000';
const openCount = async () => (await row<{ value: number }>("SELECT value FROM stats WHERE key = 'suggestions.open'"))?.value ?? 0;
const send = (id: string, changes: unknown, as: 'user' | 'banned' | 'unverified' | 'anonymous' = 'user') =>
  h.call('POST', `/v1/coffees/${id}/suggestions`, { as, json: { changes } });
const stored = (id: string) => row<{ changes: string; base: string; status: string }>("SELECT changes, base, status FROM suggestions WHERE coffee_id = ? AND status = 'open'", id);

async function approved(): Promise<string> {
  const id = await coffeeFixture({ status: 'approved' });
  await sql("INSERT OR REPLACE INTO coffee_origins (coffee_id, position, country_code, process) VALUES (?, 0, 'ET', 'washed')", id);
  return id;
}

describe('POST /v1/coffees/:id/suggestions', () => {
  it('201 stores only what differs, with what the catalog said, and counts it', async () => {
    const id = await approved();
    const current = await row<{ name: string }>('SELECT name FROM coffees WHERE id = ?', id);
    const before = await openCount();
    const res = await send(id, { name: current?.name, edition: 'Winter lot' });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(JSON.parse((await stored(id))!.changes)).toEqual({ edition: 'Winter lot' });
    expect(await openCount()).toBe(before + 1);
    // The coffee stays as it was.
    expect(await row('SELECT edition, status FROM coffees WHERE id = ?', id)).toEqual({ edition: null, status: 'approved' });
  });

  it('notes when the user last sent something, and leaves the limit between coffees alone', async () => {
    const id = await approved();
    await sql('UPDATE users SET last_sent_at = NULL, last_submit_at = 5 WHERE uid = ?', USER_UID);
    expect((await send(id, { edition: 'Winter lot' })).status).toBe(201);
    const user = await row<{ sent: number; submit: number }>('SELECT last_sent_at AS sent, last_submit_at AS submit FROM users WHERE uid = ?', USER_UID);
    expect(user).toEqual({ sent: (await row<{ at: number }>('SELECT created_at AS at FROM suggestions WHERE coffee_id = ?', id))?.at, submit: 5 });
  });

  it('a new change takes the place of the open one; the same one again is nothing', async () => {
    const id = await approved();
    expect((await send(id, { edition: 'First' })).status).toBe(201);
    const count = await openCount();
    expect((await send(id, { edition: 'Second' })).status).toBe(201);
    expect((await send(id, { edition: 'Second' })).status).toBe(200);
    expect(JSON.parse((await stored(id))!.changes)).toEqual({ edition: 'Second' });
    expect(await openCount()).toBe(count);
  });

  it('{} takes the open change back', async () => {
    const id = await approved();
    const count = await openCount();
    expect((await send(id, { edition: 'First' })).status).toBe(201);
    expect((await send(id, {})).status).toBe(200);
    expect(await stored(id)).toBeNull();
    expect(await openCount()).toBe(count);
  });

  it('200 and nothing new for a change the admin rejected', async () => {
    const id = await approved();
    expect((await send(id, { edition: 'No' })).status).toBe(201);
    await sql("UPDATE suggestions SET status = 'rejected' WHERE coffee_id = ?", id);
    expect((await send(id, { edition: 'No' })).status).toBe(200);
    expect(await stored(id)).toBeNull();
    expect((await send(id, { edition: 'Another' })).status).toBe(201);
  });

  it('keeps a unit whole, and drops the percentage the new species no longer has', async () => {
    const id = await approved();
    await sql("UPDATE coffees SET species = 'arabicaRobusta', arabica_percent = 60 WHERE id = ?", id);
    expect((await send(id, { species: 'arabica' })).status).toBe(201);
    expect(JSON.parse((await stored(id))!.changes)).toEqual({ species: 'arabica' });
    expect(JSON.parse((await stored(id))!.base)).toEqual({ species: 'arabicaRobusta' });
  });

  it("changes the user's own unreviewed coffee at once", async () => {
    const id = await coffeeFixture({ status: 'pending' });
    await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', USER_UID);
    await sql('UPDATE coffees SET created_by = ? WHERE id = ?', USER_UID, id);
    const res = await send(id, { name: 'Another name', edition: 'Winter lot' });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await row('SELECT name, edition, status FROM coffees WHERE id = ?', id)).toEqual({ name: 'Another name', edition: 'Winter lot', status: 'pending' });
    expect(await stored(id)).toBeNull();
  });

  it("leaves someone else's unreviewed coffee to the admin", async () => {
    const id = await coffeeFixture({ status: 'pending' });
    expect((await send(id, { edition: 'Winter lot' })).status).toBe(201);
    expect(await row('SELECT edition FROM coffees WHERE id = ?', id)).toEqual({ edition: null });
  });

  describe('the automatic filter (card 5gjteBLj)', () => {
    const words = (id: string) => row<{ offensive_words: string | null }>('SELECT offensive_words FROM coffees WHERE id = ?', id);

    it("marks the user's own coffee when the change adds a word, and clears it when the change takes it out", async () => {
      const id = await coffeeFixture({ status: 'pending' });
      await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', USER_UID);
      await sql('UPDATE coffees SET created_by = ? WHERE id = ?', USER_UID, id);
      expect((await send(id, { description: 'Un café de mierda' })).status).toBe(200);
      expect(await words(id)).toEqual({ offensive_words: '["mierda"]' });
      expect((await send(id, { description: 'Un café rico' })).status).toBe(200);
      expect(await words(id)).toEqual({ offensive_words: null });
    });

    it("also looks at the roaster's name when the user changes their own coffee", async () => {
      const id = await coffeeFixture({ status: 'pending' });
      await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, 1)', USER_UID);
      await sql('UPDATE coffees SET created_by = ? WHERE id = ?', USER_UID, id);
      await sql('UPDATE roasters SET name = ? WHERE id = (SELECT roaster_id FROM coffees WHERE id = ?)', 'Puta Roasters', id);
      expect((await send(id, { edition: 'Winter lot' })).status).toBe(200);
      expect(await words(id)).toEqual({ offensive_words: '["puta"]' });
    });

    it('stores what it finds in a change to an approved coffee, and nothing when it is clean', async () => {
      const id = await approved();
      expect((await send(id, { name: 'Café de mierda' })).status).toBe(201);
      expect(await row('SELECT offensive_words FROM suggestions WHERE coffee_id = ? AND status = ?', id, 'open')).toEqual({ offensive_words: '["mierda"]' });
      expect((await send(id, { edition: 'Winter lot' })).status).toBe(201);
      expect(await row('SELECT offensive_words FROM suggestions WHERE coffee_id = ? AND status = ?', id, 'open')).toEqual({ offensive_words: null });
    });
  });

  it('429 after 20 changes in a day', async () => {
    const id = await approved();
    for (let i = 0; i < 20; i++) expect((await send(id, { edition: `Lot ${i}` })).status).toBe(201);
    expect((await send(id, { edition: 'One more' })).status).toBe(429);
    h.clock.now += 86_400_000;
    expect((await send(id, { edition: 'Tomorrow' })).status).toBe(201);
    h.clock.now -= 86_400_000;
  });

  it.each(['rejected', 'deleted'])('404 for a %s coffee', async (status) => {
    expect((await send(await coffeeFixture({ status }), { edition: 'x' })).status).toBe(404);
  });

  it('404 for no such coffee; 403 banned or unverified; 401 anonymous', async () => {
    const id = await approved();
    expect((await send(UNKNOWN, { edition: 'x' })).status).toBe(404);
    expect((await send(id, { edition: 'x' }, 'banned')).status).toBe(403);
    expect((await send(id, { edition: 'x' }, 'unverified')).status).toBe(403);
    expect((await send(id, { edition: 'x' }, 'anonymous')).status).toBe(401);
  });

  it.each([
    ['the roaster', { roaster: { name: 'Other' } }],
    ['the id', { id: UNKNOWN }],
    ['a status', { status: 'approved' }],
    ['an unknown value', { roastLevel: 'burnt' }],
    ['an empty name', { name: '' }],
  ])('400 for %s', async (_name, changes) => {
    expect((await send(await approved(), changes)).status).toBe(400);
  });
});
