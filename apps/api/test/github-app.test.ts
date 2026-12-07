import { env } from 'cloudflare:workers';
import { base64UrlDecode, base64UrlEncode } from '@coffee-db/auth';
import { beforeAll, describe, expect, it } from 'vitest';
import { runCron } from '../src/cron.ts';
import { GithubAppError, createAppJwt, dispatchWorkflow, privateKeyToPkcs8 } from '../src/github-app.ts';

let pkcs8Pem: string;
let pkcs1Pem: string;
let pkcs8Der: Uint8Array;
let publicKey: CryptoKey;

function pem(label: string, der: Uint8Array): string {
  const b64 = base64UrlEncode(der).replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const lines = padded.match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}

/** Pulls the PKCS#1 key out of a PKCS#8 one, as GitHub would hand it out. */
function pkcs1Of(der: Uint8Array): Uint8Array {
  let i = 0;
  const readLength = () => {
    const first = der[i++] as number;
    if (first < 0x80) return first;
    let length = 0;
    for (let k = 0; k < (first & 0x7f); k++) length = (length << 8) | (der[i++] as number);
    return length;
  };
  i++; // SEQUENCE
  readLength();
  i += 3; // INTEGER 0
  i++; // AlgorithmIdentifier SEQUENCE
  const algorithmLength = readLength();
  i += algorithmLength;
  i++; // OCTET STRING
  const length = readLength();
  return der.slice(i, i + length);
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  publicKey = pair.publicKey;
  pkcs8Der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  pkcs8Pem = pem('PRIVATE KEY', pkcs8Der);
  pkcs1Pem = pem('RSA PRIVATE KEY', pkcs1Of(pkcs8Der));
});

describe('privateKeyToPkcs8', () => {
  it('wraps a GitHub PKCS#1 key into the same PKCS#8 key', () => {
    expect(privateKeyToPkcs8(pkcs1Pem)).toEqual(pkcs8Der);
  });

  it('passes PKCS#8 through', () => {
    expect(privateKeyToPkcs8(pkcs8Pem)).toEqual(pkcs8Der);
  });

  it.each([['not a key'], ['-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----'], ['-----BEGIN PRIVATE KEY-----\n%%%\n-----END PRIVATE KEY-----']])(
    'rejects %#',
    (value) => {
      expect(() => privateKeyToPkcs8(value)).toThrow(GithubAppError);
    },
  );
});

describe('createAppJwt', () => {
  it('signs a 10-minute JWT for the App that verifies with its public key', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await createAppJwt('12345', pkcs1Pem, now);
    const [head] = token.split('.');
    const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(head as string))) as Record<string, unknown>;
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    const [h, p, s] = token.split('.') as [string, string, string];
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, base64UrlDecode(s), new TextEncoder().encode(`${h}.${p}`));
    expect(ok).toBe(true);
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(p))) as Record<string, number | string>;
    expect(payload).toEqual({ iat: now - 60, exp: now + 540, iss: '12345' });
  });

  it('rejects a bad app id or key', async () => {
    await expect(createAppJwt('abc', pkcs1Pem, 0)).rejects.toThrow('Invalid app id');
    await expect(createAppJwt('1', 'nope', 0)).rejects.toThrow(GithubAppError);
    const truncated = pem('PRIVATE KEY', pkcs8Der.slice(0, 40));
    await expect(createAppJwt('1', truncated, 0)).rejects.toThrow('Unrecognised private key');
  });
});

type Call = { url: string; init: RequestInit | undefined };

function fakeGithub(tokenStatus = 201, dispatchStatus = 204) {
  const calls: Call[] = [];
  const fetcher = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith('/access_tokens')) {
      return Promise.resolve(new Response(JSON.stringify({ token: 'ghs_install' }), { status: tokenStatus }));
    }
    return Promise.resolve(new Response(null, { status: dispatchStatus }));
  };
  return { calls, fetcher };
}

const config = () => ({
  appId: '12345',
  installationId: '678',
  privateKey: pkcs1Pem,
  repository: 'PolRecasensSarra/coffee-db',
  workflow: 'internal-ping.yml',
  inputs: { environment: 'dev' },
});

describe('dispatchWorkflow', () => {
  it('gets a token limited to actions:write on coffee-db and dispatches on main', async () => {
    const gh = fakeGithub();
    await dispatchWorkflow({ ...config(), fetcher: gh.fetcher });
    expect(gh.calls).toHaveLength(2);
    const [tokenCall, dispatchCall] = gh.calls as [Call, Call];
    expect(tokenCall.url).toBe('https://api.github.com/app/installations/678/access_tokens');
    expect(JSON.parse(tokenCall.init?.body as string)).toEqual({ repositories: ['coffee-db'], permissions: { actions: 'write' } });
    expect(dispatchCall.url).toBe(
      'https://api.github.com/repos/PolRecasensSarra/coffee-db/actions/workflows/internal-ping.yml/dispatches',
    );
    expect((dispatchCall.init?.headers as Record<string, string>).Authorization).toBe('Bearer ghs_install');
    expect(JSON.parse(dispatchCall.init?.body as string)).toEqual({ ref: 'main', inputs: { environment: 'dev' } });
  });

  it('fails when GitHub refuses the token or the dispatch', async () => {
    await expect(dispatchWorkflow({ ...config(), fetcher: fakeGithub(401).fetcher })).rejects.toThrow('HTTP 401');
    await expect(dispatchWorkflow({ ...config(), fetcher: fakeGithub(201, 404).fetcher })).rejects.toThrow('HTTP 404');
  });

  it.each([
    [{ workflow: '../ci.yml' }],
    [{ workflow: 'ci.sh' }],
    [{ repository: 'nope' }],
    [{ installationId: '1/../2' }],
  ])('validates its input %#', async (change) => {
    await expect(dispatchWorkflow({ ...config(), ...change, fetcher: fakeGithub().fetcher })).rejects.toThrow(GithubAppError);
  });
});

describe('runCron', () => {
  const cronEnv = (change: Record<string, string | undefined> = {}) =>
    ({
      ...env,
      GITHUB_APP_ID: '12345',
      GITHUB_APP_INSTALLATION_ID: '678',
      GITHUB_APP_PRIVATE_KEY: pkcs1Pem,
      CRON_DISPATCH_WORKFLOW: 'internal-ping.yml',
      ...change,
    }) as typeof env;

  it('does nothing when no workflow is configured (no requests)', async () => {
    const gh = fakeGithub();
    expect(await runCron(cronEnv({ CRON_DISPATCH_WORKFLOW: '' }), { fetcher: gh.fetcher })).toBe('idle');
    expect(await runCron(cronEnv({ CRON_DISPATCH_WORKFLOW: undefined }), { fetcher: gh.fetcher })).toBe('idle');
    expect(gh.calls).toHaveLength(0);
  });

  it('dispatches the configured workflow with its environment', async () => {
    const gh = fakeGithub();
    expect(await runCron(cronEnv(), { fetcher: gh.fetcher })).toBe('dispatched');
    expect(JSON.parse(gh.calls[1]?.init?.body as string)).toEqual({ ref: 'main', inputs: { environment: 'local' } });
  });

  it('reports a missing App configuration without calling GitHub', async () => {
    const gh = fakeGithub();
    expect(await runCron(cronEnv({ GITHUB_APP_PRIVATE_KEY: undefined }), { fetcher: gh.fetcher })).toBe('misconfigured');
    expect(gh.calls).toHaveLength(0);
  });

  it('never throws, even if the network does', async () => {
    const fetcher = () => Promise.reject(new Error('network down'));
    expect(await runCron(cronEnv(), { fetcher })).toBe('failed');
    expect(await runCron(cronEnv(), { fetcher: fakeGithub(500).fetcher })).toBe('failed');
  });
});
