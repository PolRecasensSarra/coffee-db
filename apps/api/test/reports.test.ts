import { beforeAll, describe, expect, it } from 'vitest';
import { BANNED_UID, USER_UID, banUser, coffeeFixture, harness, row, sql, type Harness } from './helpers.ts';

let h: Harness;

beforeAll(async () => {
  h = await harness();
  await banUser(BANNED_UID);
});

async function openReports(): Promise<number> {
  return (await row<{ value: number }>("SELECT value FROM stats WHERE key = 'reports.open'"))?.value ?? 0;
}

describe('POST /v1/reports', () => {
  it('201 creates the report, the user row and bumps the counter in one batch', async () => {
    const coffee = await coffeeFixture();
    const before = await openReports();
    const res = await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, reason: 'offensive', text: '<script>alert(1)</script>' } });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(await row('SELECT coffee_id, reason, text, created_by, status FROM reports WHERE id = ?', id)).toEqual({
      coffee_id: coffee,
      reason: 'offensive',
      text: '<script>alert(1)</script>', // stored as is, escaped when shown (Principle 3.1)
      created_by: USER_UID,
      status: 'open',
    });
    expect(await openReports()).toBe(before + 1);
    expect(h.lastLog().queries).toBeLessThanOrEqual(5);
  });

  it('409 duplicate the second time, and the counter does not move', async () => {
    const coffee = await coffeeFixture();
    expect((await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, reason: 'spam' } })).status).toBe(201);
    const before = await openReports();
    const again = await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, reason: 'other' } });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { code: 'duplicate' } });
    expect(await openReports()).toBe(before);
  });

  it('two users can report the same coffee', async () => {
    const coffee = await coffeeFixture();
    expect((await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, reason: 'spam' } })).status).toBe(201);
    expect((await h.call('POST', '/v1/reports', { as: 'admin', json: { coffeeId: coffee, reason: 'spam' } })).status).toBe(201);
  });

  it.each(['rejected', 'deleted'])('404 for a %s coffee', async (status) => {
    const coffee = await coffeeFixture({ status });
    expect((await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, reason: 'spam' } })).status).toBe(404);
  });

  it('404 for a coffee that does not exist', async () => {
    const res = await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: '0199ffff-0000-7000-8000-000000000000', reason: 'spam' } });
    expect(res.status).toBe(404);
  });

  it('403 for a banned user, 403 unverified, 401 anonymous', async () => {
    const coffee = await coffeeFixture();
    const json = { coffeeId: coffee, reason: 'spam' };
    expect((await h.call('POST', '/v1/reports', { as: 'banned', json })).status).toBe(403);
    expect((await h.call('POST', '/v1/reports', { as: 'unverified', json })).status).toBe(403);
    expect((await h.call('POST', '/v1/reports', { as: 'anonymous', json })).status).toBe(401);
  });

  it.each([
    ['an unknown reason', { reason: 'boring' }],
    ['a text over 500 characters', { reason: 'other', text: 'x'.repeat(501) }],
    ['a status field', { reason: 'spam', status: 'resolved' }],
    ['a bad id', { reason: 'spam', coffeeId: 'not-a-uuid' }],
  ])('400 for %s', async (_name, change) => {
    const coffee = await coffeeFixture();
    expect((await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, ...change } })).status).toBe(400);
  });

  it('503 lockdown', async () => {
    const coffee = await coffeeFixture();
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('lockdown', 'true', 1)");
    h.deps.lockdown.until = 0;
    expect((await h.call('POST', '/v1/reports', { as: 'user', json: { coffeeId: coffee, reason: 'spam' } })).status).toBe(503);
    await sql("DELETE FROM settings WHERE key = 'lockdown'");
    h.deps.lockdown.until = 0;
  });
});
