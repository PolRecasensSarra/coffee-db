import { AuthError, type KeySource } from './jwt.ts';

/**
 * Public keys fetched from a JWKS URL and kept in memory until the
 * `Cache-Control: max-age` of the response runs out (Principle 3.5). If the
 * keys cannot be fetched, verification is denied, never waved through.
 */

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

interface JsonWebKeyWithId extends JsonWebKey {
  kid?: string;
}

export interface JwksSourceOptions {
  fetcher?: Fetcher;
  /** Milliseconds since the epoch. */
  now?: () => number;
  /** Used when the response has no max-age. Seconds. */
  defaultMaxAge?: number;
  /** Upper bound for any max-age. Seconds. */
  maxMaxAge?: number;
  /** A missing kid triggers at most one refetch per this many seconds. */
  minRefetchInterval?: number;
}

const DEFAULT_MAX_AGE = 3600;
const MAX_MAX_AGE = 24 * 3600;
const MIN_REFETCH_INTERVAL = 60;

export function maxAgeOf(cacheControl: string | null): number | null {
  if (cacheControl === null) return null;
  const match = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl);
  return match?.[1] === undefined ? null : Number(match[1]);
}

export function createJwksSource(url: string, options: JwksSourceOptions = {}): KeySource {
  const fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const defaultMaxAge = options.defaultMaxAge ?? DEFAULT_MAX_AGE;
  const maxMaxAge = options.maxMaxAge ?? MAX_MAX_AGE;
  const minRefetch = (options.minRefetchInterval ?? MIN_REFETCH_INTERVAL) * 1000;

  let keys = new Map<string, CryptoKey>();
  let expiresAt = 0;
  let fetchedAt = -Infinity;

  async function refresh(): Promise<void> {
    let response: Response;
    try {
      response = await fetcher(url);
    } catch {
      throw new AuthError('Keys unavailable');
    }
    if (!response.ok) throw new AuthError('Keys unavailable');
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new AuthError('Keys unavailable');
    }
    const list = (body as { keys?: unknown }).keys;
    if (!Array.isArray(list)) throw new AuthError('Keys unavailable');

    const next = new Map<string, CryptoKey>();
    for (const jwk of list as JsonWebKeyWithId[]) {
      if (jwk.kty !== 'RSA' || typeof jwk.kid !== 'string') continue;
      if (jwk.alg !== undefined && jwk.alg !== 'RS256') continue;
      const { kid, n, e } = jwk;
      if (n === undefined || e === undefined) continue;
      const key = await crypto.subtle.importKey(
        'jwk',
        { kty: 'RSA', n, e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      next.set(kid, key);
    }
    const maxAge = Math.min(maxAgeOf(response.headers.get('Cache-Control')) ?? defaultMaxAge, maxMaxAge);
    keys = next;
    fetchedAt = now();
    expiresAt = fetchedAt + maxAge * 1000;
  }

  return {
    async getKey(kid: string): Promise<CryptoKey> {
      if (now() >= expiresAt) {
        await refresh();
      } else if (!keys.has(kid) && now() - fetchedAt >= minRefetch) {
        // Keys rotate: an unknown kid may be a new key.
        await refresh();
      }
      const key = keys.get(kid);
      if (key === undefined) throw new AuthError('Unknown key');
      return key;
    },
  };
}

/** A fixed set of keys, for tests and local tools. */
export function staticKeys(entries: Record<string, CryptoKey>): KeySource {
  return {
    getKey(kid: string): Promise<CryptoKey> {
      const key = entries[kid];
      return key === undefined ? Promise.reject(new AuthError('Unknown key')) : Promise.resolve(key);
    },
  };
}
