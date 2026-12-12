/** The published files through the admin Worker (block 13). */
import { describe, expect, it } from 'vitest';
import { harness } from './helpers.ts';

const COFFEE = '0199aaaa-0000-7000-8000-000000000001';

describe('GET /v1/admin/export/file', () => {
  const asked: string[] = [];
  const content = (status: number) => ({
    CONTENT: {
      fetch: (request: Request) => {
        asked.push(new URL(request.url).pathname);
        return Promise.resolve(new Response('bytes', { status }));
      },
    },
  });

  it.each(['data/version.json', 'data/coffees-3.json.gz', 'data/roasters-3.json.gz', `img/${COFFEE}-0123456789/front.webp`, `img/${COFFEE}-0123456789/thumb.webp`])('gives %s', async (path) => {
    const h = await harness(content(200));
    const res = await h.call('GET', `/v1/admin/export/file?path=${path}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(await res.text()).toBe('bytes');
    expect(asked.at(-1)).toBe(`/${path}`);
    expect(h.lastLog().queries).toBe(0);
  });

  it.each(['data/patches/1-2.json.gz', 'private/state.json', 'index.html', `img/${COFFEE}-0123456789/../x`, ''])('refuses "%s" without asking', async (path) => {
    const h = await harness(content(200));
    asked.length = 0;
    expect((await h.call('GET', `/v1/admin/export/file?path=${path}`)).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it('says what went wrong', async () => {
    const path = '/v1/admin/export/file?path=data/version.json';
    expect((await (await harness(content(404))).call('GET', path)).status).toBe(404);
    expect((await (await harness(content(500))).call('GET', path)).status).toBe(503);
    expect((await (await harness({ CONTENT: undefined })).call('GET', path)).status).toBe(503);
  });
});
