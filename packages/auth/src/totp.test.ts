import { describe, expect, it } from 'vitest';
import {
  ADMIN_SESSION_MAX_AGE,
  base32Decode,
  base32Encode,
  createAdminSession,
  readCookie,
  totpCode,
  verifyAdminSession,
  verifyTotp,
} from './totp.ts';

// RFC 6238 appendix B: the SHA-1 secret is ASCII "12345678901234567890".
const RFC_SECRET = base32Encode(new TextEncoder().encode('12345678901234567890'));
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const NOW = 1_800_000_000;

describe('base32', () => {
  it('round-trips and ignores spaces, dashes, padding and case', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255, 7]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(base32Decode('jbsw y3dp-ehpk 3pxp==')).toEqual(base32Decode('JBSWY3DPEHPK3PXP'));
  });

  it.each([[''], ['0189'], ['ABC!']])('rejects %j', (input) => {
    expect(() => base32Decode(input)).toThrow();
  });
});

describe('TOTP (RFC 6238, 6 digits)', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('matches the RFC test vector at %i', async (time, code) => {
    expect(await totpCode(RFC_SECRET, time)).toBe(code);
  });

  it('accepts the current code and one step of clock drift either way', async () => {
    for (const offset of [-30, 0, 30]) {
      expect(await verifyTotp(SECRET, await totpCode(SECRET, NOW + offset), NOW)).toBe(true);
    }
  });

  it('rejects codes two steps away, wrong codes and malformed input', async () => {
    expect(await verifyTotp(SECRET, await totpCode(SECRET, NOW - 90), NOW)).toBe(false);
    expect(await verifyTotp(SECRET, await totpCode(SECRET, NOW + 90), NOW)).toBe(false);
    const right = await totpCode(SECRET, NOW);
    const wrong = String((Number(right) + 1) % 1_000_000).padStart(6, '0');
    expect(await verifyTotp(SECRET, wrong, NOW)).toBe(false);
    for (const bad of ['', '12345', '1234567', 'abcdef', ` ${right}`]) {
      expect(await verifyTotp(SECRET, bad, NOW)).toBe(false);
    }
  });

  it('denies when the secret is missing or too short (never allows)', async () => {
    await expect(verifyTotp(undefined, '123456', NOW)).rejects.toThrow('not configured');
    await expect(verifyTotp('JBSWY3DP', '123456', NOW)).rejects.toThrow('not configured');
    await expect(verifyTotp('not base32!', '123456', NOW)).rejects.toThrow();
  });
});

describe('admin session cookie', () => {
  it('is valid for the same uid and environment until it expires', async () => {
    const cookie = await createAdminSession(SECRET, 'pol-uid', 'dev', NOW);
    expect(await verifyAdminSession(SECRET, cookie, 'pol-uid', 'dev', NOW)).toBe(true);
    expect(await verifyAdminSession(SECRET, cookie, 'pol-uid', 'dev', NOW + ADMIN_SESSION_MAX_AGE - 1)).toBe(true);
    expect(await verifyAdminSession(SECRET, cookie, 'pol-uid', 'dev', NOW + ADMIN_SESSION_MAX_AGE)).toBe(false);
  });

  it('is refused for another uid, another environment or another secret', async () => {
    const cookie = await createAdminSession(SECRET, 'pol-uid', 'dev', NOW);
    expect(await verifyAdminSession(SECRET, cookie, 'other-uid', 'dev', NOW)).toBe(false);
    expect(await verifyAdminSession(SECRET, cookie, 'pol-uid', 'prod', NOW)).toBe(false);
    expect(await verifyAdminSession(RFC_SECRET, cookie, 'pol-uid', 'dev', NOW)).toBe(false);
  });

  it('is refused when tampered with or malformed', async () => {
    const cookie = await createAdminSession(SECRET, 'pol-uid', 'dev', NOW);
    const [v, uid, expiry, signature] = cookie.split('.');
    const forged = [
      `${v}.${uid}.${Number(expiry) + 3600}.${signature}`,
      `v2.${uid}.${expiry}.${signature}`,
      `${v}.${uid}.${expiry}.${signature}x`,
      `${v}.${uid}.${expiry}.***`,
      `${v}.${uid}.${expiry}`,
      'x'.repeat(600),
      '',
    ];
    for (const value of forged) {
      expect(await verifyAdminSession(SECRET, value, 'pol-uid', 'dev', NOW)).toBe(false);
    }
    expect(await verifyAdminSession(SECRET, null, 'pol-uid', 'dev', NOW)).toBe(false);
  });

  it('refuses an expiry further away than 12 h (issued in the future)', async () => {
    const future = await createAdminSession(SECRET, 'pol-uid', 'dev', NOW + 3600);
    expect(await verifyAdminSession(SECRET, future, 'pol-uid', 'dev', NOW)).toBe(false);
  });

  it('denies when the secret is missing', async () => {
    await expect(createAdminSession(undefined, 'pol-uid', 'dev', NOW)).rejects.toThrow();
    await expect(verifyAdminSession(undefined, 'v1.a.1.b', 'pol-uid', 'dev', NOW)).rejects.toThrow();
  });
});

describe('readCookie', () => {
  const request = (cookie?: string) => new Request('https://x.test', cookie === undefined ? {} : { headers: { Cookie: cookie } });

  it('reads one cookie by exact name', () => {
    expect(readCookie(request('a=1; __Host-admin-2fa=v1.x; b=2'), '__Host-admin-2fa')).toBe('v1.x');
    expect(readCookie(request('x__Host-admin-2fa=1'), '__Host-admin-2fa')).toBeNull();
    expect(readCookie(request(), '__Host-admin-2fa')).toBeNull();
  });
});
