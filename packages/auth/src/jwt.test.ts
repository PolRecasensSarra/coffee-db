import { beforeAll, describe, expect, it } from 'vitest';
import {
  AuthError,
  base64UrlDecode,
  base64UrlEncode,
  bearerToken,
  parseList,
  verifyJwt,
} from './jwt.ts';
import { staticKeys } from './jwks.ts';
import { createTestSigner, nowSeconds, type TestSigner } from './testing.ts';

let signer: TestSigner;
let other: TestSigner;

beforeAll(async () => {
  signer = await createTestSigner('k1');
  other = await createTestSigner('k1');
});

const base = () => ({ iss: 'issuer', aud: 'audience', sub: 'someone', iat: nowSeconds(), exp: nowSeconds() + 600 });
const options = () => ({ keys: staticKeys({ k1: signer.publicKey }), issuer: 'issuer', audience: 'audience' });

describe('verifyJwt', () => {
  it('accepts a valid token and returns its payload', async () => {
    const payload = await verifyJwt(await signer.sign(base()), options());
    expect(payload.sub).toBe('someone');
  });

  it('accepts an audience array that contains the expected value', async () => {
    const token = await signer.sign({ ...base(), aud: ['x', 'audience'] });
    await expect(verifyJwt(token, options())).resolves.toBeTruthy();
  });

  it.each([
    ['expired', { exp: nowSeconds() - 120 }],
    ['without exp', { exp: undefined }],
    ['issued in the future', { iat: nowSeconds() + 600 }],
    ['not yet valid', { nbf: nowSeconds() + 600 }],
    ['from another issuer', { iss: 'evil' }],
    ['for another audience', { aud: 'other' }],
    ['for another audience list', { aud: ['other'] }],
  ])('rejects a token %s', async (_name, change) => {
    const token = await signer.sign({ ...base(), ...change });
    await expect(verifyJwt(token, options())).rejects.toBeInstanceOf(AuthError);
  });

  it('allows 60 s of clock skew', async () => {
    const token = await signer.sign({ ...base(), exp: nowSeconds() - 30 });
    await expect(verifyJwt(token, options())).resolves.toBeTruthy();
  });

  it('rejects a token signed by another key with the same kid', async () => {
    await expect(verifyJwt(await other.sign(base()), options())).rejects.toThrow('Bad signature');
  });

  it('rejects a tampered payload', async () => {
    const [head, , sig] = (await signer.sign(base())).split('.');
    const forged = base64UrlEncode(JSON.stringify({ ...base(), sub: 'admin' }));
    await expect(verifyJwt(`${head}.${forged}.${sig}`, options())).rejects.toThrow('Bad signature');
  });

  it.each([['none'], ['HS256'], ['RS512'], [undefined]])('rejects alg %s', async (alg) => {
    const token = await signer.sign(base(), { alg });
    await expect(verifyJwt(token, options())).rejects.toThrow('Unexpected algorithm');
  });

  it('rejects an unsigned alg=none token', async () => {
    const head = base64UrlEncode(JSON.stringify({ alg: 'none', kid: 'k1' }));
    const body = base64UrlEncode(JSON.stringify(base()));
    await expect(verifyJwt(`${head}.${body}.`, options())).rejects.toBeInstanceOf(AuthError);
  });

  it('rejects a missing kid and an unknown kid', async () => {
    await expect(verifyJwt(await signer.sign(base(), { kid: undefined }), options())).rejects.toThrow('Missing key id');
    await expect(verifyJwt(await signer.sign(base(), { kid: 'k2' }), options())).rejects.toThrow('Unknown key');
  });

  it.each([[''], ['abc'], ['a.b'], ['a.b.c.d'], ['!!.??.**'], ['x'.repeat(20000)]])(
    'rejects malformed input %#',
    async (token) => {
      await expect(verifyJwt(token, options())).rejects.toBeInstanceOf(AuthError);
    },
  );

  it('rejects a payload that is not an object', async () => {
    const head = base64UrlEncode(JSON.stringify({ alg: 'RS256', kid: 'k1' }));
    await expect(verifyJwt(`${head}.${base64UrlEncode('[1]')}.sig`, options())).rejects.toThrow('Malformed token');
  });
});

describe('helpers', () => {
  it('round-trips base64url', () => {
    const bytes = new Uint8Array([0, 251, 255, 62, 63]);
    expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes);
    expect(() => base64UrlDecode('a+b')).toThrow(AuthError);
  });

  it('reads bearer tokens', () => {
    const req = (value?: string) =>
      new Request('https://x', value === undefined ? {} : { headers: { Authorization: value } });
    expect(bearerToken(req('Bearer abc.def.ghi'))).toBe('abc.def.ghi');
    expect(bearerToken(req())).toBeNull();
    expect(bearerToken(req('Basic abc'))).toBeNull();
    expect(bearerToken(req('Bearer a b'))).toBeNull();
  });

  it('parses comma lists', () => {
    expect(parseList(' a, b ,,c ')).toEqual(['a', 'b', 'c']);
    expect(parseList(undefined)).toEqual([]);
  });
});
