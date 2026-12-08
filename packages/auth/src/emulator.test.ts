import { describe, expect, it } from 'vitest';
import { decodeEmulatorIdToken } from './emulator.ts';
import { AuthError, base64UrlEncode } from './jwt.ts';

const NOW = 1_800_000_000;
const token = (payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'none', typ: 'JWT' }) =>
  `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(payload))}.`;
const claims = (change: Record<string, unknown> = {}) => ({
  iss: 'https://securetoken.google.com/demo-remembrew',
  aud: 'demo-remembrew',
  sub: 'emu-user',
  exp: NOW + 3600,
  auth_time: NOW - 10,
  email: 'a@example.com',
  email_verified: true,
  firebase: { sign_in_provider: 'password' },
  ...change,
});

describe('Auth emulator tokens (ENV=local only)', () => {
  it('reads the claims of an unsigned emulator token', () => {
    expect(decodeEmulatorIdToken(token(claims()), 'demo-remembrew', NOW)).toEqual({
      uid: 'emu-user',
      email: 'a@example.com',
      emailVerified: true,
      authTime: NOW - 10,
      signInProvider: 'password',
    });
  });

  it.each([
    ['a signed token', token(claims(), { alg: 'RS256' })],
    ['another project', token(claims({ aud: 'remembrew-prod', iss: 'https://securetoken.google.com/remembrew-prod' }))],
    ['an expired token', token(claims({ exp: NOW - 61 }))],
    ['no uid', token(claims({ sub: '' }))],
    ['garbage', 'a.b.c'],
    ['two parts', 'a.b'],
  ])('rejects %s', (_name, raw) => {
    expect(() => decodeEmulatorIdToken(raw, 'demo-remembrew', NOW)).toThrow(AuthError);
  });

  it('treats a missing email_verified as not verified', () => {
    expect(decodeEmulatorIdToken(token(claims({ email_verified: undefined })), 'demo-remembrew', NOW).emailVerified).toBe(false);
  });
});
