import { AuthError, base64UrlDecode, base64UrlEncode } from './jwt.ts';

/**
 * Signed one-click links (block 8): `/v1/unsubscribe?token=…` works without
 * signing in, so the link itself proves who it is for. HMAC-SHA-256 over the
 * purpose, the environment, the uid and the expiry: a link for `dev` never
 * works in `prod`, and one purpose can never be reused for another.
 *
 * Format: `v1.<base64url(uid)>.<expiry seconds>.<base64url(signature)>`.
 */

export type LinkPurpose = 'unsubscribe';

/** Emails keep working for a long time in the inbox. */
export const UNSUBSCRIBE_LINK_MAX_AGE = 180 * 24 * 3600;

const MIN_SECRET_LENGTH = 32;

async function linkKey(secret: string | undefined): Promise<CryptoKey> {
  if (secret === undefined || secret.length < MIN_SECRET_LENGTH) throw new AuthError('Link secret not configured');
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function message(purpose: LinkPurpose, env: string, uidPart: string, expiry: number): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${purpose}|${env}|v1.${uidPart}.${expiry}`) as Uint8Array<ArrayBuffer>;
}

export async function createSignedLinkToken(
  secret: string | undefined,
  purpose: LinkPurpose,
  uid: string,
  env: string,
  expiry: number,
): Promise<string> {
  if (uid.length === 0 || uid.length > 128) throw new AuthError('Bad uid');
  if (!Number.isSafeInteger(expiry) || expiry <= 0) throw new AuthError('Bad expiry');
  const uidPart = base64UrlEncode(uid);
  const signature = await crypto.subtle.sign('HMAC', await linkKey(secret), message(purpose, env, uidPart, expiry));
  return `v1.${uidPart}.${expiry}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/**
 * The uid the link is for, or null when it is malformed, tampered with,
 * expired or for another purpose or environment. A missing secret throws:
 * the caller answers "not configured", never "valid".
 */
export async function verifySignedLinkToken(
  secret: string | undefined,
  purpose: LinkPurpose,
  token: string | null | undefined,
  env: string,
  now: number,
): Promise<string | null> {
  const key = await linkKey(secret);
  if (typeof token !== 'string' || token.length > 512) return null;
  const match = /^v1\.([A-Za-z0-9_-]{1,200})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (match === null) return null;
  const [, uidPart, expiryText, signaturePart] = match as unknown as [string, string, string, string];
  const expiry = Number(expiryText);
  let valid: boolean;
  try {
    valid = await crypto.subtle.verify('HMAC', key, base64UrlDecode(signaturePart), message(purpose, env, uidPart, expiry));
  } catch {
    return null;
  }
  if (!valid || expiry <= now) return null;
  try {
    const uid = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(base64UrlDecode(uidPart));
    return uid.length > 0 && uid.length <= 128 ? uid : null;
  } catch {
    return null;
  }
}
