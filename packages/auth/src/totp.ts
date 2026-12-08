import { AuthError, base64UrlDecode, base64UrlEncode } from './jwt.ts';

/**
 * The admin panel's second factor (block 3; replaces Cloudflare Access, whose
 * free plan asks for a card). A 6-digit TOTP code (RFC 6238: SHA-1, 30 s),
 * the standard every authenticator app speaks, unlocks a signed cookie for
 * 12 h. Nothing is stored in D1: the secret is a Worker secret and the cookie
 * carries its own signed expiry.
 */

const STEP = 30;
const DIGITS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.toUpperCase().replace(/[\s=-]/g, '');
  if (clean.length === 0 || !/^[A-Z2-7]+$/.test(clean)) throw new AuthError('Invalid base32');
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function base32Encode(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** At least 128 bits, as RFC 4226 asks; we generate 160. */
function secretBytes(secret: string | undefined): Uint8Array<ArrayBuffer> {
  if (secret === undefined) throw new AuthError('Second factor not configured');
  const bytes = base32Decode(secret);
  if (bytes.length < 16) throw new AuthError('Second factor not configured');
  return bytes;
}

async function hotp(key: Uint8Array<ArrayBuffer>, counter: number): Promise<string> {
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));
  const hmacKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, message));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    ((mac[offset + 1] ?? 0) << 16) |
    ((mac[offset + 2] ?? 0) << 8) |
    (mac[offset + 3] ?? 0);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
}

/** The code for a moment in time (seconds). Used by tests and the setup script. */
export async function totpCode(secret: string, now: number): Promise<string> {
  return hotp(secretBytes(secret), Math.floor(now / STEP));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Accepts the current code and the one before or after (clock drift between
 * the phone and Cloudflare). Throws when the secret is missing or too short:
 * misconfiguration denies, never allows.
 */
export async function verifyTotp(secret: string | undefined, code: string, now: number): Promise<boolean> {
  const key = secretBytes(secret);
  if (!/^\d{6}$/.test(code)) return false;
  const step = Math.floor(now / STEP);
  let ok = false;
  for (const counter of [step - 1, step, step + 1]) {
    // No early exit: every candidate costs the same.
    if (constantTimeEqual(await hotp(key, counter), code)) ok = true;
  }
  return ok;
}

// --- The 12 h admin session cookie ---------------------------------------

export const ADMIN_SESSION_COOKIE = '__Host-admin-2fa';
export const ADMIN_SESSION_MAX_AGE = 12 * 3600;

/** The cookie's HMAC key comes from the TOTP secret: rotating it ends every session. */
async function sessionKey(secret: string | undefined): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secretBytes(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode('coffee-db admin session v1') },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify'],
  );
}

/** `v1.<uid>.<expiry>.<signature>`, bound to one uid and one environment. */
export async function createAdminSession(secret: string | undefined, uid: string, env: string, now: number): Promise<string> {
  const body = `v1.${base64UrlEncode(uid)}.${now + ADMIN_SESSION_MAX_AGE}`;
  const signature = await crypto.subtle.sign('HMAC', await sessionKey(secret), new TextEncoder().encode(`${env}|${body}`));
  return `${body}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/** True only for an unexpired cookie signed with this secret for this uid and environment. */
export async function verifyAdminSession(
  secret: string | undefined,
  value: string | null,
  uid: string,
  env: string,
  now: number,
): Promise<boolean> {
  const key = await sessionKey(secret);
  if (value === null || value.length > 512) return false;
  const parts = value.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const [, uidPart, expiryPart, signaturePart] = parts as [string, string, string, string];
  let signature: Uint8Array<ArrayBuffer>;
  try {
    signature = base64UrlDecode(signaturePart);
  } catch {
    return false;
  }
  const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(`${env}|v1.${uidPart}.${expiryPart}`));
  if (!valid) return false;
  if (uidPart !== base64UrlEncode(uid)) return false;
  const expiry = Number(expiryPart);
  return /^\d+$/.test(expiryPart) && expiry > now && expiry <= now + ADMIN_SESSION_MAX_AGE;
}

/** Reads one cookie from a `Cookie` header. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie');
  if (header === null) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}
