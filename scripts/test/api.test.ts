import { describe, expect, it } from 'vitest';
import { apiFromEnv, createApi, type ApiOptions } from '../lib/api.ts';

function setup(answers: Array<number | 'network'>, change: Partial<ApiOptions> = {}) {
  const calls: Array<{ url: string; method: string; auth: string; body: unknown }> = [];
  const lines: string[] = [];
  const clock = { now: 0 };
  const api = createApi({
    baseUrl: 'https://api.test',
    env: 'dev',
    tokenUrl: 'https://gh.test/token?a=1',
    tokenSecret: 'request-secret',
    now: () => clock.now,
    sleep: async () => {},
    log: (line) => lines.push(line),
    fetcher: async (url, init) => {
      if (url.startsWith('https://gh.test/')) {
        calls.push({ url, method: 'GET', auth: '', body: undefined });
        return Response.json({ value: 'oidc' });
      }
      const headers = init?.headers as Record<string, string>;
      calls.push({ url, method: init?.method ?? 'GET', auth: headers.Authorization ?? '', body: init?.body });
      const answer = answers.shift() ?? 200;
      if (answer === 'network') throw new Error('down');
      return Response.json({ ok: true }, { status: answer });
    },
    ...change,
  });
  return { api, calls, lines, clock };
}

describe('createApi', () => {
  it('signs in once with the audience of the environment and masks the token', async () => {
    const { api, calls, lines, clock } = setup([]);
    await api.get('/v1/internal/state');
    await api.post('/v1/internal/jobs/report', { a: 1 });
    expect(calls.map((c) => c.url)).toEqual([
      'https://gh.test/token?a=1&audience=coffee-db-api-dev',
      'https://api.test/v1/internal/state',
      'https://api.test/v1/internal/jobs/report',
    ]);
    expect(calls[2]).toMatchObject({ method: 'POST', auth: 'Bearer oidc', body: '{"a":1}' });
    expect(lines).toEqual(['::add-mask::oidc']);
    clock.now = 5 * 60_000;
    await api.get('/v1/internal/state');
    expect(calls.filter((c) => c.url.startsWith('https://gh.test/'))).toHaveLength(2);
  });

  it('tries once more after a server or network failure', async () => {
    for (const first of [503, 'network'] as const) {
      const { api } = setup([first]);
      await expect(api.get('/x')).resolves.toEqual({ ok: true });
    }
    await expect(setup(['network', 'network']).api.get('/x?secret=1')).rejects.toThrow('/x answered nothing (network)');
    await expect(setup([500, 500]).api.get('/x')).rejects.toThrow('HTTP 500');
  });

  it('never repeats a 4xx', async () => {
    const { api, calls } = setup([403]);
    await expect(api.get('/x')).rejects.toThrow('HTTP 403');
    expect(calls).toHaveLength(2);
  });

  it('says when the token cannot be had', async () => {
    const { api } = setup([], { fetcher: async () => new Response(null, { status: 401 }) });
    await expect(api.get('/x')).rejects.toThrow('OIDC token');
  });

  it('needs its variables', () => {
    const all = { API_URL: 'https://a/', ACTIONS_ID_TOKEN_REQUEST_URL: 'u', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 't' };
    expect(() => apiFromEnv('dev', all)).not.toThrow();
    expect(() => apiFromEnv('dev', { ...all, API_URL: '' })).toThrow('Missing API_URL');
  });
});
