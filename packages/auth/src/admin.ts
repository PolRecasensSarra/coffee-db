import type { IdToken } from './idtoken.ts';
import { parseList } from './jwt.ts';

/**
 * Who is admin (block 3): a uid listed in `ADMIN_UIDS`, a Worker secret per
 * environment. No custom claim and no D1 lookup: removing an admin is
 * immediate (change the secret), not after the token expires.
 */

/** A destructive action needs a sign-in younger than this (block 3.3). */
export const RECENT_LOGIN_MAX_AGE = 12 * 3600;

export type AdminDenial = 'not_admin' | 'email_not_verified';

/** True when `uid` is listed. An empty or missing list means nobody. */
export function isAdminUid(uid: string, adminUids: string | undefined): boolean {
  return uid.length > 0 && parseList(adminUids).includes(uid);
}

/** Null when the token belongs to an admin; otherwise why not. */
export function adminDenial(token: IdToken, adminUids: string | undefined): AdminDenial | null {
  if (!isAdminUid(token.uid, adminUids)) return 'not_admin';
  if (!token.emailVerified) return 'email_not_verified';
  return null;
}

/** Signed in less than 12 h ago (`auth_time`). Seconds since the epoch. */
export function isRecentLogin(authTime: number, now: number, maxAge = RECENT_LOGIN_MAX_AGE): boolean {
  return now - authTime < maxAge;
}
