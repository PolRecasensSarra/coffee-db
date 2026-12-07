import { base64UrlEncode } from './jwt.ts';

/** Test helpers: a real RSA key pair and a signer, so tests use real crypto. */

export interface TestSigner {
  kid: string;
  publicKey: CryptoKey;
  jwk: JsonWebKey & { kid: string };
  sign(payload: Record<string, unknown>, header?: Record<string, unknown>): Promise<string>;
}

export async function createTestSigner(kid = 'test-key'): Promise<TestSigner> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const exported = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return {
    kid,
    publicKey: pair.publicKey,
    jwk: { kty: 'RSA', n: exported.n, e: exported.e, alg: 'RS256', kid } as JsonWebKey & { kid: string },
    async sign(payload, header = {}) {
      const head = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid, ...header }));
      const body = base64UrlEncode(JSON.stringify(payload));
      const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        pair.privateKey,
        new TextEncoder().encode(`${head}.${body}`),
      );
      return `${head}.${body}.${base64UrlEncode(new Uint8Array(signature))}`;
    },
  };
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
