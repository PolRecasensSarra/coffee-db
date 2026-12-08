import type { IdToken } from './idtoken.ts';
import { AuthError, base64UrlDecode } from './jwt.ts';

/**
 * Tokens from the Firebase Auth emulator (Principle 3.5) are not signed
 * (`alg: none`). Only the API with `ENV == "local"` may call this; a test
 * proves `dev` and `prod` reject them. Same claim checks as a real token.
 */
export function decodeEmulatorIdToken(token: string, projectId: string, now: number): IdToken {
  const parts = token.split('.');
  if (parts.length !== 3 || token.length > 16 * 1024) throw new AuthError('Malformed token');
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0] as string))) as Record<string, unknown>;
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1] as string))) as Record<string, unknown>;
  } catch {
    throw new AuthError('Malformed token');
  }
  if (header.alg !== 'none') throw new AuthError('Not an emulator token');
  if (payload.iss !== `https://securetoken.google.com/${projectId}` || payload.aud !== projectId) {
    throw new AuthError('Wrong project');
  }
  if (typeof payload.exp !== 'number' || payload.exp + 60 <= now) throw new AuthError('Expired token');
  const uid = payload.sub ?? payload.user_id;
  if (typeof uid !== 'string' || uid.length === 0 || uid.length > 128) throw new AuthError('Missing uid');
  const firebase = payload.firebase as { sign_in_provider?: unknown } | undefined;
  return {
    uid,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true,
    authTime: typeof payload.auth_time === 'number' ? payload.auth_time : now,
    signInProvider: typeof firebase?.sign_in_provider === 'string' ? firebase.sign_in_provider : null,
  };
}
