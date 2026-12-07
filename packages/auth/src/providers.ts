import { AuthError, verifyJwt, type JwtPayload, type KeySource } from './jwt.ts';

/**
 * The token types the Workers accept (Principle 2 and 3.5). Each function
 * checks issuer, audience and the claims that tie the token to this project;
 * the signature and expiry checks live in `verifyJwt`.
 */

export const APP_CHECK_JWKS_URL = 'https://firebaseappcheck.googleapis.com/v1/jwks';
export const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
export const GITHUB_OIDC_JWKS_URL = `${GITHUB_OIDC_ISSUER}/.well-known/jwks`;

export interface AppCheckConfig {
  keys: KeySource;
  /** Firebase project number (not the id). */
  projectNumber: string;
  /** Firebase app ids allowed to call (Android, web, admin). */
  allowedApps: readonly string[];
  now?: number;
}

/** `X-Firebase-AppCheck`: issued by Firebase for one of our apps. */
export async function verifyAppCheck(token: string, config: AppCheckConfig): Promise<JwtPayload> {
  if (!/^\d+$/.test(config.projectNumber)) throw new AuthError('Misconfigured project');
  const payload = await verifyJwt(token, {
    keys: config.keys,
    issuer: `https://firebaseappcheck.googleapis.com/${config.projectNumber}`,
    audience: `projects/${config.projectNumber}`,
    ...(config.now === undefined ? {} : { now: config.now }),
  });
  if (typeof payload.sub !== 'string' || !config.allowedApps.includes(payload.sub)) {
    throw new AuthError('App not allowed');
  }
  return payload;
}

export interface GithubOidcConfig {
  keys: KeySource;
  /** e.g. `coffee-db-api-dev`: a token for one environment never works in another. */
  audience: string;
  /** `owner/name`. */
  repository: string;
  /** Workflow files allowed to call, e.g. `internal-ping.yml`. */
  workflows: readonly string[];
  /** Defaults to `refs/heads/main`. */
  ref?: string;
  now?: number;
}

/** GitHub Actions OIDC token for `/v1/internal/*` (Principle 3.5). */
export async function verifyGithubOidc(token: string, config: GithubOidcConfig): Promise<JwtPayload> {
  const ref = config.ref ?? 'refs/heads/main';
  const payload = await verifyJwt(token, {
    keys: config.keys,
    issuer: GITHUB_OIDC_ISSUER,
    audience: config.audience,
    ...(config.now === undefined ? {} : { now: config.now }),
  });
  if (payload.repository !== config.repository) throw new AuthError('Wrong repository');
  if (payload.ref !== ref) throw new AuthError('Wrong ref');
  const allowed = config.workflows.map(
    (file) => `${config.repository}/.github/workflows/${file}@${ref}`,
  );
  if (typeof payload.job_workflow_ref !== 'string' || !allowed.includes(payload.job_workflow_ref)) {
    throw new AuthError('Workflow not allowed');
  }
  return payload;
}

export interface AccessConfig {
  keys: KeySource;
  /** e.g. `remembrew.cloudflareaccess.com`. */
  teamDomain: string;
  /** The Access application's AUD tag. */
  audience: string;
  now?: number;
}

export function accessJwksUrl(teamDomain: string): string {
  return `https://${teamDomain}/cdn-cgi/access/certs`;
}

/** `Cf-Access-Jwt-Assertion`, set by Cloudflare Access in front of the admin panel. */
export async function verifyAccess(token: string, config: AccessConfig): Promise<JwtPayload> {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(config.teamDomain)) {
    throw new AuthError('Misconfigured team domain');
  }
  if (config.audience.length === 0) throw new AuthError('Misconfigured audience');
  return verifyJwt(token, {
    keys: config.keys,
    issuer: `https://${config.teamDomain}`,
    audience: config.audience,
    ...(config.now === undefined ? {} : { now: config.now }),
  });
}
