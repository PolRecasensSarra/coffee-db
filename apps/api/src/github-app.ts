import { base64UrlDecode, base64UrlEncode } from '@coffee-db/auth';

/**
 * The cron starts workflows through the GitHub App "Remembrew Coffee DB cron"
 * (plan 2.4): sign a JWT with the App's private key, swap it for a 1-hour
 * installation token limited to `actions: write` on coffee-db, then call
 * `workflow_dispatch`. Nothing here expires the way a personal token does.
 */

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export class GithubAppError extends Error {
  override readonly name = 'GithubAppError';
}

const API = 'https://api.github.com';
const USER_AGENT = 'remembrew-coffee-db-cron';
// AlgorithmIdentifier for rsaEncryption with NULL parameters.
const RSA_ALGORITHM_ID = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let n = length; n > 0; n >>= 8) bytes.unshift(n & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function derTag(tag: number, content: number[] | Uint8Array): number[] {
  return [tag, ...derLength(content.length), ...content];
}

/**
 * GitHub hands out PKCS#1 keys (`BEGIN RSA PRIVATE KEY`); Web Crypto only
 * imports PKCS#8. Wraps the former into the latter; PKCS#8 passes through.
 */
export function privateKeyToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const match = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/.exec(pem.trim());
  if (match === null || match[1] !== match[3]) throw new GithubAppError('Unrecognised private key');
  const body = (match[2] ?? '').replace(/\s+/g, '');
  let der: Uint8Array<ArrayBuffer>;
  try {
    der = base64UrlDecode(body.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  } catch {
    throw new GithubAppError('Unrecognised private key');
  }
  if (match[1] === undefined) return der;
  const version = [0x02, 0x01, 0x00];
  const wrapped = derTag(0x30, [...version, ...RSA_ALGORITHM_ID, ...derTag(0x04, der)]);
  return new Uint8Array(wrapped);
}

export async function createAppJwt(appId: string, privateKeyPem: string, now: number): Promise<string> {
  if (!/^\d+$/.test(appId)) throw new GithubAppError('Invalid app id');
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      privateKeyToPkcs8(privateKeyPem),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch (error) {
    if (error instanceof GithubAppError) throw error;
    throw new GithubAppError('Unrecognised private key');
  }
  // GitHub allows at most 10 minutes; iat is backdated for clock drift.
  const head = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export interface DispatchConfig {
  appId: string;
  installationId: string;
  privateKey: string;
  /** `owner/name`. */
  repository: string;
  workflow: string;
  ref?: string;
  inputs?: Record<string, string>;
  fetcher?: Fetcher;
  /** Seconds since the epoch. */
  now?: number;
}

function headers(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export async function dispatchWorkflow(config: DispatchConfig): Promise<void> {
  const fetcher = config.fetcher ?? ((input, init) => fetch(input, init));
  if (!/^\d+$/.test(config.installationId)) throw new GithubAppError('Invalid installation id');
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(config.repository)) throw new GithubAppError('Invalid repository');
  if (!/^[a-z0-9-]+\.ya?ml$/.test(config.workflow)) throw new GithubAppError('Invalid workflow');
  const repoName = config.repository.split('/')[1] as string;

  const jwt = await createAppJwt(config.appId, config.privateKey, config.now ?? Math.floor(Date.now() / 1000));
  const tokenResponse = await fetcher(`${API}/app/installations/${config.installationId}/access_tokens`, {
    method: 'POST',
    headers: headers(jwt),
    body: JSON.stringify({ repositories: [repoName], permissions: { actions: 'write' } }),
  });
  if (tokenResponse.status !== 201) {
    throw new GithubAppError(`Installation token: HTTP ${tokenResponse.status}`);
  }
  const { token } = (await tokenResponse.json()) as { token?: unknown };
  if (typeof token !== 'string' || token.length === 0) throw new GithubAppError('Installation token: empty');

  const dispatch = await fetcher(
    `${API}/repos/${config.repository}/actions/workflows/${config.workflow}/dispatches`,
    {
      method: 'POST',
      headers: headers(token),
      body: JSON.stringify({ ref: config.ref ?? 'main', inputs: config.inputs ?? {} }),
    },
  );
  if (dispatch.status !== 204 && dispatch.status !== 200) {
    throw new GithubAppError(`Dispatch: HTTP ${dispatch.status}`);
  }
}
