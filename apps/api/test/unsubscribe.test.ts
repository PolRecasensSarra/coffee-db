import { createSignedLinkToken } from '@coffee-db/auth';
import { beforeAll, describe, expect, it } from 'vitest';
import { START, UNSUBSCRIBE_SECRET, USER_UID, harness, row, sql, type Harness } from './helpers.ts';

let h: Harness;
const now = Math.floor(START / 1000);

beforeAll(async () => {
  h = await harness();
  await sql('INSERT OR IGNORE INTO users (uid, created_at) VALUES (?, ?)', USER_UID, START);
});

const token = (change: { uid?: string; env?: string; expiry?: number; secret?: string } = {}) =>
  createSignedLinkToken(change.secret ?? UNSUBSCRIBE_SECRET, 'unsubscribe', change.uid ?? USER_UID, change.env ?? 'dev', change.expiry ?? now + 3600);

describe('/v1/unsubscribe', () => {
  it('GET shows a page with a button and changes nothing (mail scanners open links)', async () => {
    await sql('UPDATE users SET notify_by_email = 1 WHERE uid = ?', USER_UID);
    const res = await h.call('GET', `/v1/unsubscribe?token=${await token()}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    const html = await res.text();
    expect(html).toContain('<form method="post"');
    expect(html).not.toContain(USER_UID);
    expect(await row('SELECT notify_by_email AS n FROM users WHERE uid = ?', USER_UID)).toEqual({ n: 1 });
    expect(h.lastLog().queries).toBe(0);
  });

  it('POST turns emails off without signing in (1 query), and again is the same', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await h.call('POST', `/v1/unsubscribe?token=${await token()}`, {
        body: 'List-Unsubscribe=One-Click',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      expect(res.status).toBe(200);
      expect(h.lastLog().queries).toBe(1);
    }
    expect(await row('SELECT notify_by_email AS n FROM users WHERE uid = ?', USER_UID)).toEqual({ n: 0 });
  });

  it('POST for a deleted account answers the same and creates nothing', async () => {
    const res = await h.call('POST', `/v1/unsubscribe?token=${await token({ uid: 'gone-uid' })}`);
    expect(res.status).toBe(200);
    expect(await row('SELECT uid FROM users WHERE uid = ?', 'gone-uid')).toBeNull();
  });

  it.each([
    ['expired', () => token({ expiry: now - 1 })],
    ['for another environment', () => token({ env: 'prod' })],
    ['signed with another secret', () => token({ secret: 'another-secret-another-secret-12345' })],
    ['tampered', async () => (await token()).replace(/^v1\.[^.]+/, `v1.${btoa('admin-uid').replace(/=+$/, '')}`)],
    ['missing', async () => ''],
    ['garbage', async () => 'v1.<script>.1.x'],
  ])('400 page for a link that is %s, nothing changes', async (_name, make) => {
    await sql('UPDATE users SET notify_by_email = 1 WHERE uid = ?', USER_UID);
    for (const method of ['GET', 'POST']) {
      const res = await h.call(method, `/v1/unsubscribe?token=${encodeURIComponent(await make())}`);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain('Account');
    }
    expect(await row('SELECT notify_by_email AS n FROM users WHERE uid = ?', USER_UID)).toEqual({ n: 1 });
  });

  it('503 when the secret is not configured, never "valid"', async () => {
    const bare = await harness({ UNSUBSCRIBE_SECRET: undefined });
    const res = await bare.call('POST', `/v1/unsubscribe?token=${await token()}`);
    expect(res.status).toBe(503);
  });

  it('413 for a large body', async () => {
    const res = await h.call('POST', `/v1/unsubscribe?token=${await token()}`, { body: 'x'.repeat(2000) });
    expect(res.status).toBe(413);
  });
});
