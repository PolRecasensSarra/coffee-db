/**
 * RS256 JWT verification with the Web Crypto API, no dependencies
 * (Principle 3.5). Anything unexpected throws an AuthError: callers answer
 * 401 and never touch D1.
 */

export class AuthError extends Error {
  override readonly name = 'AuthError';
}

export interface KeySource {
  /** Returns the verification key for `kid`, or throws. */
  getKey(kid: string): Promise<CryptoKey>;
}

export type JwtPayload = Record<string, unknown> & {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  nbf?: unknown;
};

export interface VerifyOptions {
  keys: KeySource;
  issuer: string;
  /** The token's `aud` (a string or an array) must contain this value. */
  audience: string;
  /** Seconds since the epoch. Defaults to the current time. */
  now?: number;
  /** Allowed clock difference in seconds. Defaults to 60. */
  clockSkew?: number;
}

const MAX_TOKEN_LENGTH = 16 * 1024;

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(input)) {
    throw new AuthError('Invalid base64url');
  }
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function base64UrlEncode(bytes: Uint8Array | string): string {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  let binary = '';
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseJson(part: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
  } catch {
    throw new AuthError('Malformed token');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AuthError('Malformed token');
  }
  return value as Record<string, unknown>;
}

function audienceMatches(aud: unknown, expected: string): boolean {
  if (typeof aud === 'string') return aud === expected;
  return Array.isArray(aud) && aud.includes(expected);
}

export async function verifyJwt(token: string, options: VerifyOptions): Promise<JwtPayload> {
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new AuthError('Missing or oversized token');
  }
  const parts = token.split('.');
  if (parts.length !== 3) throw new AuthError('Malformed token');
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = parseJson(headerPart);
  if (header.alg !== 'RS256') throw new AuthError('Unexpected algorithm');
  if (typeof header.kid !== 'string' || header.kid.length === 0) {
    throw new AuthError('Missing key id');
  }
  const payload = parseJson(payloadPart) as JwtPayload;

  const key = await options.keys.getKey(header.kid);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlDecode(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) throw new AuthError('Bad signature');

  const now = options.now ?? Math.floor(Date.now() / 1000);
  const skew = options.clockSkew ?? 60;
  if (typeof payload.exp !== 'number' || payload.exp + skew <= now) {
    throw new AuthError('Expired token');
  }
  if (typeof payload.iat === 'number' && payload.iat - skew > now) {
    throw new AuthError('Token issued in the future');
  }
  if (typeof payload.nbf === 'number' && payload.nbf - skew > now) {
    throw new AuthError('Token not yet valid');
  }
  if (payload.iss !== options.issuer) throw new AuthError('Wrong issuer');
  if (!audienceMatches(payload.aud, options.audience)) {
    throw new AuthError('Wrong audience');
  }
  return payload;
}

/** Reads `Authorization: Bearer <token>`; returns null when absent. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (header === null) return null;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match?.[1] ?? null;
}

/** Splits a comma-separated config value, dropping blanks. */
export function parseList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
