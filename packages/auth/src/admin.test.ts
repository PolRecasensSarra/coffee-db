import { beforeAll, describe, expect, it } from 'vitest';
import { RECENT_LOGIN_MAX_AGE, adminDenial, isAdminUid, isRecentLogin } from './admin.ts';
import { verifyIdToken, type IdToken } from './idtoken.ts';
import { staticKeys } from './jwks.ts';
import { createTestSigner, nowSeconds, type TestSigner } from './testing.ts';

let signer: TestSigner;
let keys: ReturnType<typeof staticKeys>;

beforeAll(async () => {
  signer = await createTestSigner('k');
  keys = staticKeys({ k: signer.publicKey });
});

const claims = (change: Record<string, unknown> = {}) => ({
  iss: 'https://securetoken.google.com/remembrew-dev',
  aud: 'remembrew-dev',
  sub: 'pol-uid',
  iat: nowSeconds(),
  exp: nowSeconds() + 3600,
  auth_time: nowSeconds() - 60,
  email: 'pol@example.com',
  email_verified: true,
  firebase: { sign_in_provider: 'google.com' },
  ...change,
});

describe('verifyIdToken', () => {
  const config = () => ({ keys, projectId: 'remembrew-dev' });

  it('accepts a Firebase ID token for this project', async () => {
    const token = await verifyIdToken(await signer.sign(claims()), config());
    expect(token).toEqual({
      uid: 'pol-uid',
      email: 'pol@example.com',
      emailVerified: true,
      authTime: expect.any(Number),
      signInProvider: 'google.com',
    });
  });

  it.each([
    ['a token from prod (issuer)', { iss: 'https://securetoken.google.com/remembrew-prod' }],
    ['a token from prod (audience)', { aud: 'remembrew-prod' }],
    ['an audience list', { aud: ['remembrew-dev', 'other'] }],
    ['an App Check issuer', { iss: 'https://firebaseappcheck.googleapis.com/888389064916' }],
    ['no uid', { sub: undefined }],
    ['an empty uid', { sub: '' }],
    ['a uid over 128 characters', { sub: 'a'.repeat(129) }],
    ['no auth_time', { auth_time: undefined }],
    ['auth_time as text', { auth_time: '123' }],
    ['auth_time in the future', { auth_time: nowSeconds() + 3600 }],
    ['an expired token', { exp: nowSeconds() - 3600 }],
  ])('rejects %s', async (_name, change) => {
    await expect(verifyIdToken(await signer.sign(claims(change)), config())).rejects.toThrow();
  });

  it('rejects a token signed by another key', async () => {
    const stranger = await createTestSigner('k');
    await expect(verifyIdToken(await stranger.sign(claims()), config())).rejects.toThrow();
  });

  it('rejects unsigned (emulator-style) tokens', async () => {
    const token = await signer.sign(claims(), { alg: 'none' });
    await expect(verifyIdToken(token, config())).rejects.toThrow();
  });

  it('refuses to run with a malformed project id', async () => {
    await expect(verifyIdToken(await signer.sign(claims()), { keys, projectId: '' })).rejects.toThrow('Misconfigured');
  });

  it('only counts email_verified when it is exactly true', async () => {
    for (const value of [false, 'true', 1, undefined]) {
      const token = await verifyIdToken(await signer.sign(claims({ email_verified: value })), config());
      expect(token.emailVerified).toBe(false);
    }
  });

  it('copes with a missing email and provider', async () => {
    const token = await verifyIdToken(await signer.sign(claims({ email: undefined, firebase: undefined })), config());
    expect(token).toMatchObject({ email: null, signInProvider: null });
  });
});

describe('admin rules', () => {
  const token = (change: Partial<IdToken> = {}): IdToken => ({
    uid: 'pol-uid',
    email: 'pol@example.com',
    emailVerified: true,
    authTime: nowSeconds(),
    signInProvider: 'google.com',
    ...change,
  });

  it('isAdminUid matches exact uids in the list only', () => {
    expect(isAdminUid('pol-uid', 'pol-uid')).toBe(true);
    expect(isAdminUid('pol-uid', ' other , pol-uid ')).toBe(true);
    expect(isAdminUid('pol', 'pol-uid')).toBe(false);
    expect(isAdminUid('POL-UID', 'pol-uid')).toBe(false);
    expect(isAdminUid('pol-uid', '')).toBe(false);
    expect(isAdminUid('pol-uid', undefined)).toBe(false);
    expect(isAdminUid('', ',')).toBe(false);
  });

  it('allows only a listed uid with a verified email', () => {
    expect(adminDenial(token(), 'pol-uid')).toBeNull();
    expect(adminDenial(token({ uid: 'someone' }), 'pol-uid')).toBe('not_admin');
    expect(adminDenial(token({ emailVerified: false }), 'pol-uid')).toBe('email_not_verified');
    expect(adminDenial(token(), undefined)).toBe('not_admin');
  });

  it('isRecentLogin: under 12 h yes, 12 h or more no', () => {
    const now = 1_800_000_000;
    expect(RECENT_LOGIN_MAX_AGE).toBe(43_200);
    expect(isRecentLogin(now - 60, now)).toBe(true);
    expect(isRecentLogin(now - RECENT_LOGIN_MAX_AGE + 1, now)).toBe(true);
    expect(isRecentLogin(now - RECENT_LOGIN_MAX_AGE, now)).toBe(false);
    expect(isRecentLogin(now - 13 * 3600, now)).toBe(false);
  });
});
