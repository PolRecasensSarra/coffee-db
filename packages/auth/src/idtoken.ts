import { AuthError, verifyJwt, type KeySource } from './jwt.ts';

/**
 * Firebase Auth ID tokens (Principle 3.5, block 3). Signed by Google with the
 * `securetoken` keys; `iss` and `aud` tie the token to one Firebase project,
 * so a `dev` token never works in `prod`.
 */

export const FIREBASE_ID_TOKEN_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export interface IdTokenConfig {
  keys: KeySource;
  /** Firebase project id, e.g. `remembrew-dev`. */
  projectId: string;
  /** Seconds since the epoch. Defaults to the current time. */
  now?: number;
}

export interface IdToken {
  uid: string;
  email: string | null;
  /** Only `true` counts as verified: a missing claim is not. */
  emailVerified: boolean;
  /** When the user last signed in (seconds). Refreshing the token keeps it. */
  authTime: number;
  /** e.g. `google.com` or `password`. */
  signInProvider: string | null;
}

const CLOCK_SKEW = 60;

export async function verifyIdToken(token: string, config: IdTokenConfig): Promise<IdToken> {
  if (!/^[a-z0-9-]{6,30}$/.test(config.projectId)) throw new AuthError('Misconfigured project');
  const now = config.now ?? Math.floor(Date.now() / 1000);
  const payload = await verifyJwt(token, {
    keys: config.keys,
    issuer: `https://securetoken.google.com/${config.projectId}`,
    audience: config.projectId,
    now,
    clockSkew: CLOCK_SKEW,
  });
  // Firebase's own rules: `aud` is exactly the project, `sub` is the uid.
  if (payload.aud !== config.projectId) throw new AuthError('Wrong audience');
  const uid = payload.sub;
  if (typeof uid !== 'string' || uid.length === 0 || uid.length > 128) throw new AuthError('Missing uid');
  const authTime = payload.auth_time;
  if (typeof authTime !== 'number' || !Number.isFinite(authTime) || authTime - CLOCK_SKEW > now) {
    throw new AuthError('Bad auth_time');
  }
  const firebase = payload.firebase;
  const provider =
    typeof firebase === 'object' && firebase !== null && typeof (firebase as { sign_in_provider?: unknown }).sign_in_provider === 'string'
      ? (firebase as { sign_in_provider: string }).sign_in_provider
      : null;
  return {
    uid,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true,
    authTime,
    signInProvider: provider,
  };
}
