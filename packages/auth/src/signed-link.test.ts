import { describe, expect, it } from 'vitest';
import { AuthError, base64UrlEncode } from './jwt.ts';
import { UNSUBSCRIBE_LINK_MAX_AGE, createSignedLinkToken, verifySignedLinkToken } from './signed-link.ts';

const SECRET = 'a-very-long-secret-for-the-links-0123456789';
const NOW = 1_800_000_000;

const make = (uid = 'user-1', env = 'dev', expiry = NOW + 60, secret = SECRET) =>
  createSignedLinkToken(secret, 'unsubscribe', uid, env, expiry);

describe('signed links', () => {
  it('round-trips the uid before the expiry', async () => {
    expect(await verifySignedLinkToken(SECRET, 'unsubscribe', await make(), 'dev', NOW)).toBe('user-1');
  });

  it('keeps any uid, including non-ASCII', async () => {
    expect(await verifySignedLinkToken(SECRET, 'unsubscribe', await make('ünïcode-ü'), 'dev', NOW)).toBe('ünïcode-ü');
  });

  it.each([
    ['expired', async () => make('user-1', 'dev', NOW)],
    ['for another environment', async () => make('user-1', 'prod')],
    ['signed with another secret', async () => make('user-1', 'dev', NOW + 60, `${SECRET}x`)],
    ['with a swapped uid', async () => (await make()).replace(/^v1\.[^.]+/, `v1.${base64UrlEncode('admin')}`)],
    ['with a longer expiry', async () => (await make()).replace(`.${NOW + 60}.`, `.${NOW + 999}.`)],
    ['empty', async () => ''],
    ['null', async () => null],
    ['huge', async () => 'v1.'.padEnd(600, 'a')],
    ['with a bad signature length', async () => `${await make()}A`],
  ])('null when %s', async (_name, token) => {
    expect(await verifySignedLinkToken(SECRET, 'unsubscribe', await token(), 'dev', NOW)).toBeNull();
  });

  it('throws (never "valid") when the secret is missing or too short', async () => {
    await expect(verifySignedLinkToken(undefined, 'unsubscribe', 'x', 'dev', NOW)).rejects.toBeInstanceOf(AuthError);
    await expect(verifySignedLinkToken('short', 'unsubscribe', 'x', 'dev', NOW)).rejects.toBeInstanceOf(AuthError);
    await expect(make('u', 'dev', NOW, 'short')).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses to sign a bad uid or expiry', async () => {
    await expect(make('')).rejects.toBeInstanceOf(AuthError);
    await expect(make('x'.repeat(129))).rejects.toBeInstanceOf(AuthError);
    await expect(make('u', 'dev', -1)).rejects.toBeInstanceOf(AuthError);
    await expect(make('u', 'dev', 1.5)).rejects.toBeInstanceOf(AuthError);
  });

  it('lasts long enough for an email in the inbox', () => {
    expect(UNSUBSCRIBE_LINK_MAX_AGE).toBeGreaterThanOrEqual(90 * 24 * 3600);
  });
});
