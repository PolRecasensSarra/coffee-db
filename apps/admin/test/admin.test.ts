import { readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';
import { adminWorker, handleAdmin, type AdminEnv } from '../src/handler.ts';

const served: string[] = [];
const env = (fail = false): AdminEnv => ({
  ENV: 'dev',
  DB: {} as D1Database,
  ASSETS: {
    fetch(request) {
      if (fail) return Promise.reject(new Error('secret detail'));
      served.push(new URL(request.url).pathname);
      return Promise.resolve(new Response('<h1>panel</h1>', { headers: { 'Cache-Control': 'public, max-age=3600' } }));
    },
  },
});
const req = (path: string, method = 'GET') => new Request(`https://admin.test${path}`, { method });

describe('coffee-db-admin', () => {
  it('serves the panel with strict security headers', async () => {
    const res = await handleAdmin(req('/'), env());
    expect(res.status).toBe(200);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  it.each([['/v1/admin/queue'], ['/v1/internal/ping'], ['/v1/me']])('has no %s yet (404, no file served)', async (path) => {
    served.length = 0;
    const res = await handleAdmin(req(path), env());
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Security-Policy')).toBeTruthy();
    expect(served).toEqual([]);
  });

  it('only allows GET and HEAD on the panel', async () => {
    expect((await handleAdmin(req('/', 'POST'), env())).status).toBe(405);
    expect((await handleAdmin(req('/', 'HEAD'), env())).status).toBe(200);
  });

  it('answers 500 without details on unexpected errors', async () => {
    const res = await adminWorker.fetch(req('/'), env(true));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('wrangler.jsonc', () => {
  type Section = { vars: Record<string, string>; d1_databases: Array<{ binding: string; database_name: string }> };
  const config = parse(readFileSync(`${import.meta.dirname}/../wrangler.jsonc`, 'utf8')) as Section & {
    name: string;
    assets: { run_worker_first: unknown };
    env: Record<'dev' | 'prod', Section>;
  };

  it('runs the Worker before every file, so every response gets the headers', () => {
    expect(config.name).toBe('coffee-db-admin');
    expect(config.assets.run_worker_first).toBe(true);
  });

  it.each(['dev', 'prod'] as const)('%s binds only the catalog DB, never LIBRARY', (name) => {
    expect(config.env[name].d1_databases).toEqual([expect.objectContaining({ binding: 'DB', database_name: `coffee-db-${name}` })]);
    expect(config.env[name].vars.ENV).toBe(name);
  });
});
