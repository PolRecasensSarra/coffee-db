import { beforeAll, describe, expect, it } from 'vitest';
import { AuthError } from './jwt.ts';
import { createJwksSource, maxAgeOf, staticKeys } from './jwks.ts';
import { createTestSigner, type TestSigner } from './testing.ts';

let a: TestSigner;
let b: TestSigner;

beforeAll(async () => {
  a = await createTestSigner('a');
  b = await createTestSigner('b');
});

function server(responses: Array<() => Response>) {
  let calls = 0;
  const fetcher = () => {
    const make = responses[Math.min(calls, responses.length - 1)];
    calls++;
    if (make === undefined) throw new Error('no response');
    return Promise.resolve(make());
  };
  return { fetcher, calls: () => calls };
}

const jwks = (keys: unknown[], maxAge?: number) => () =>
  new Response(JSON.stringify({ keys }), {
    headers: maxAge === undefined ? {} : { 'Cache-Control': `public, max-age=${maxAge}` },
  });

describe('createJwksSource', () => {
  it('fetches once and caches until max-age', async () => {
    let time = 0;
    const s = server([jwks([a.jwk], 100)]);
    const source = createJwksSource('https://keys', { fetcher: s.fetcher, now: () => time });
    await source.getKey('a');
    await source.getKey('a');
    expect(s.calls()).toBe(1);
    time = 101_000;
    await source.getKey('a');
    expect(s.calls()).toBe(2);
  });

  it('refetches on an unknown kid, at most once per interval', async () => {
    let time = 0;
    const s = server([jwks([a.jwk]), jwks([a.jwk, b.jwk])]);
    const source = createJwksSource('https://keys', { fetcher: s.fetcher, now: () => time });
    await source.getKey('a');
    await expect(source.getKey('b')).rejects.toThrow('Unknown key');
    expect(s.calls()).toBe(1);
    time = 61_000;
    await expect(source.getKey('b')).resolves.toBeTruthy();
    expect(s.calls()).toBe(2);
  });

  it('skips keys that are not RS256 RSA keys', async () => {
    const s = server([jwks([{ ...a.jwk, alg: 'RS512' }, { kty: 'EC', kid: 'e' }, { kty: 'RSA', kid: 'n' }])]);
    const source = createJwksSource('https://keys', { fetcher: s.fetcher });
    await expect(source.getKey('a')).rejects.toThrow('Unknown key');
  });

  it.each([
    ['a network error', () => { throw new Error('down'); }],
    ['an HTTP error', () => new Response('no', { status: 500 })],
    ['invalid JSON', () => new Response('{')],
    ['no keys array', () => new Response('{"keys":1}')],
  ])('denies on %s', async (_name, make) => {
    const source = createJwksSource('https://keys', { fetcher: () => Promise.resolve().then(make) });
    await expect(source.getKey('a')).rejects.toBeInstanceOf(AuthError);
  });

  it('caps max-age', async () => {
    let time = 0;
    const s = server([jwks([a.jwk], 10_000_000)]);
    const source = createJwksSource('https://keys', { fetcher: s.fetcher, now: () => time, maxMaxAge: 10 });
    await source.getKey('a');
    time = 11_000;
    await source.getKey('a');
    expect(s.calls()).toBe(2);
  });
});

describe('maxAgeOf', () => {
  it('reads max-age', () => {
    expect(maxAgeOf('public, max-age=123, must-revalidate')).toBe(123);
    expect(maxAgeOf('no-cache')).toBeNull();
    expect(maxAgeOf(null)).toBeNull();
    expect(maxAgeOf('s-max-age=5')).toBeNull();
  });
});

describe('staticKeys', () => {
  it('returns known keys only', async () => {
    const keys = staticKeys({ a: a.publicKey });
    await expect(keys.getKey('a')).resolves.toBe(a.publicKey);
    await expect(keys.getKey('z')).rejects.toBeInstanceOf(AuthError);
  });
});
