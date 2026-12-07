import { beforeAll, describe, expect, it } from 'vitest';
import { staticKeys } from './jwks.ts';
import { isLocal } from './env.ts';
import { accessJwksUrl, verifyAccess, verifyAppCheck, verifyGithubOidc } from './providers.ts';
import { createTestSigner, nowSeconds, type TestSigner } from './testing.ts';

let signer: TestSigner;
let keys: ReturnType<typeof staticKeys>;

beforeAll(async () => {
  signer = await createTestSigner('k');
  keys = staticKeys({ k: signer.publicKey });
});

const times = () => ({ iat: nowSeconds(), exp: nowSeconds() + 600 });

describe('verifyAppCheck', () => {
  const config = () => ({ keys, projectNumber: '123', allowedApps: ['1:123:android:abc', '1:123:web:def'] });
  const claims = () => ({
    ...times(),
    iss: 'https://firebaseappcheck.googleapis.com/123',
    aud: ['projects/123', 'projects/remembrew-dev'],
    sub: '1:123:android:abc',
  });

  it('accepts a token for an allowed app', async () => {
    await expect(verifyAppCheck(await signer.sign(claims()), config())).resolves.toMatchObject({ sub: '1:123:android:abc' });
  });

  it.each([
    ['another app', { sub: '1:123:android:evil' }],
    ['no sub', { sub: undefined }],
    ['another project (issuer)', { iss: 'https://firebaseappcheck.googleapis.com/999' }],
    ['another project (audience)', { aud: ['projects/999'] }],
    ['an expired token', { exp: nowSeconds() - 3600 }],
  ])('rejects %s', async (_name, change) => {
    await expect(verifyAppCheck(await signer.sign({ ...claims(), ...change }), config())).rejects.toThrow();
  });

  it('rejects a dev token in prod (different project number)', async () => {
    const devToken = await signer.sign(claims());
    await expect(verifyAppCheck(devToken, { ...config(), projectNumber: '456' })).rejects.toThrow();
  });

  it('refuses a misconfigured project number', async () => {
    await expect(verifyAppCheck(await signer.sign(claims()), { ...config(), projectNumber: '' })).rejects.toThrow(
      'Misconfigured project',
    );
  });
});

describe('verifyGithubOidc', () => {
  const repo = 'PolRecasensSarra/coffee-db';
  const config = () => ({ keys, audience: 'coffee-db-api-dev', repository: repo, workflows: ['internal-ping.yml'] });
  const claims = () => ({
    ...times(),
    iss: 'https://token.actions.githubusercontent.com',
    aud: 'coffee-db-api-dev',
    repository: repo,
    ref: 'refs/heads/main',
    job_workflow_ref: `${repo}/.github/workflows/internal-ping.yml@refs/heads/main`,
  });

  it('accepts the allowed workflow on main', async () => {
    await expect(verifyGithubOidc(await signer.sign(claims()), config())).resolves.toBeTruthy();
  });

  it.each([
    ['another workflow', { job_workflow_ref: `${repo}/.github/workflows/ci.yml@refs/heads/main` }],
    ['the workflow from another branch', { job_workflow_ref: `${repo}/.github/workflows/internal-ping.yml@refs/heads/x` }],
    ['another ref', { ref: 'refs/heads/feature' }],
    ['a pull request ref', { ref: 'refs/pull/1/merge' }],
    ['a fork', { repository: 'evil/coffee-db' }],
    ['the prod audience', { aud: 'coffee-db-api-prod' }],
    ['another issuer', { iss: 'https://evil.example' }],
    ['no job_workflow_ref', { job_workflow_ref: undefined }],
  ])('rejects %s', async (_name, change) => {
    await expect(verifyGithubOidc(await signer.sign({ ...claims(), ...change }), config())).rejects.toThrow();
  });
});

describe('verifyAccess', () => {
  const config = () => ({ keys, teamDomain: 'remembrew.cloudflareaccess.com', audience: 'aud-tag' });
  const claims = () => ({ ...times(), iss: 'https://remembrew.cloudflareaccess.com', aud: ['aud-tag'], email: 'x' });

  it('accepts a token for the panel application', async () => {
    await expect(verifyAccess(await signer.sign(claims()), config())).resolves.toBeTruthy();
  });

  it.each([
    ['another application', { aud: ['other'] }],
    ['another team', { iss: 'https://evil.cloudflareaccess.com' }],
  ])('rejects %s', async (_name, change) => {
    await expect(verifyAccess(await signer.sign({ ...claims(), ...change }), config())).rejects.toThrow();
  });

  it.each([
    [{ teamDomain: 'evil.example.com' }],
    [{ teamDomain: '' }],
    [{ audience: '' }],
  ])('refuses misconfiguration %#', async (change) => {
    await expect(verifyAccess(await signer.sign(claims()), { ...config(), ...change })).rejects.toThrow('Misconfigured');
  });

  it('builds the certs URL', () => {
    expect(accessJwksUrl('t.cloudflareaccess.com')).toBe('https://t.cloudflareaccess.com/cdn-cgi/access/certs');
  });
});

describe('isLocal', () => {
  it('is true only for exactly "local"', () => {
    expect(isLocal('local')).toBe(true);
    for (const value of ['dev', 'prod', 'Local', 'local ', '', undefined]) expect(isLocal(value)).toBe(false);
  });
});
