import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminApiError, createAdminClient, type AdminClient } from '../src/index.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup(...answers: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(json({})));
  for (const answer of answers) fetch.mockResolvedValueOnce(answer);
  const getToken = vi.fn((force?: boolean) => Promise.resolve(force === true ? 'fresh' : 'token'));
  const client = createAdminClient({ getToken, fetch });
  const request = (at = 0) => {
    const [url, init] = fetch.mock.calls[at] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    return { url, method: init.method, headers: init.headers, body: init.body, credentials: init.credentials };
  };
  return { client, fetch, getToken, request };
}

afterEach(() => vi.unstubAllGlobals());

const coffee = { id: 'c1', name: 'Kenya', roaster: { name: 'R' }, composition: 'singleOrigin' as const };

type Case = [string, (c: AdminClient) => Promise<unknown>, string, string, { body?: unknown; ifMatch?: string }];

const ROUTES: Case[] = [
  ['whoami', (c) => c.whoami(), 'GET', '/v1/admin/whoami', {}],
  ['startSession', (c) => c.startSession('123456'), 'POST', '/v1/admin/session', { body: { code: '123456' } }],
  ['endSession', (c) => c.endSession(), 'DELETE', '/v1/admin/session', {}],
  ['queue', (c) => c.queue(), 'GET', '/v1/admin/queue', {}],
  ['queue page', (c) => c.queue({ cursor: '5_a', limit: 10 }), 'GET', '/v1/admin/queue?cursor=5_a&limit=10', {}],
  ['searchCoffees', (c) => c.searchCoffees({ status: 'approved', q: 'a b', cursor: '' }), 'GET', '/v1/admin/coffees?status=approved&q=a+b', {}],
  [
    'searchCoffees filtered',
    (c) => c.searchCoffees({ status: 'approved', sort: 'za', country: 'ET', process: 'washed', roast: 'dark', photo: false, discontinued: true, decaf: false }),
    'GET',
    '/v1/admin/coffees?status=approved&sort=za&country=ET&process=washed&roast=dark&photo=0&discontinued=1&decaf=0',
    {},
  ],
  ['searchCoffees of a user', (c) => c.searchCoffees({ status: 'approved', author: 'u1' }), 'GET', '/v1/admin/coffees?status=approved&author=u1', {}],
  ['sentBy', (c) => c.sentBy('u 1'), 'GET', '/v1/admin/users/u%201/sent', {}],
  ['searchCoffees of a roaster', (c) => c.searchCoffees({ status: 'approved', roaster: 'r1' }), 'GET', '/v1/admin/coffees?status=approved&roaster=r1&sort=az', {}],
  ['getCoffee', (c) => c.getCoffee('a/b'), 'GET', '/v1/admin/coffees/a%2Fb', {}],
  ['createCoffee', (c) => c.createCoffee(coffee), 'POST', '/v1/admin/coffees', { body: coffee }],
  ['updateCoffee', (c) => c.updateCoffee('c1', coffee, 7), 'PUT', '/v1/admin/coffees/c1', { body: coffee, ifMatch: '7' }],
  ['approve', (c) => c.approve('c1', 1), 'POST', '/v1/admin/coffees/c1/approve', { ifMatch: '1' }],
  ['reject', (c) => c.reject('c1', 2), 'POST', '/v1/admin/coffees/c1/reject', { ifMatch: '2' }],
  ['remove', (c) => c.remove('c1', 3), 'POST', '/v1/admin/coffees/c1/delete', { ifMatch: '3' }],
  ['restore', (c) => c.restore('c1', 4), 'POST', '/v1/admin/coffees/c1/restore', { ifMatch: '4' }],
  ['approveBatch', (c) => c.approveBatch(['a', 'b']), 'POST', '/v1/admin/coffees/approve-batch', { body: { ids: ['a', 'b'] } }],
  ['restoreCoffees', (c) => c.restoreCoffees(['a', 'b']), 'POST', '/v1/admin/coffees/restore-batch', { body: { ids: ['a', 'b'] } }],
  ['eraseCoffee', (c) => c.eraseCoffee('c1', 5), 'POST', '/v1/admin/coffees/c1/erase', { ifMatch: '5' }],
  [
    'mergeCoffee',
    (c) => c.mergeCoffee('c1', 5, { into: 'c2', intoUpdatedAt: 6 }),
    'POST',
    '/v1/admin/coffees/c1/merge',
    { body: { into: 'c2', intoUpdatedAt: 6 }, ifMatch: '5' },
  ],
  ['checkImport', (c) => c.checkImport([]), 'POST', '/v1/admin/import/check', { body: { items: [] } }],
  ['importCoffee', (c) => c.importCoffee(coffee), 'POST', '/v1/admin/import', { body: coffee }],
  ['publishedFile', (c) => c.publishedFile('data/version.json'), 'GET', '/v1/admin/export/file?path=data%2Fversion.json', {}],
  ['notDuplicates', (c) => c.notDuplicates(), 'GET', '/v1/admin/not-duplicates', {}],
  ['addNotDuplicate', (c) => c.addNotDuplicate('a', 'b'), 'POST', '/v1/admin/not-duplicates', { body: { first: 'a', second: 'b' } }],
  ['searchRoasters', (c) => c.searchRoasters('ro'), 'GET', '/v1/admin/roasters?q=ro', {}],
  ['listRoasters', (c) => c.listRoasters(), 'GET', '/v1/admin/roasters', {}],
  ['coffeeByBarcode', (c) => c.coffeeByBarcode('8412345678905'), 'GET', '/v1/admin/barcodes/8412345678905', {}],
  ['listRoasters, the new ones', (c) => c.listRoasters({ isNew: true, cursor: 'abc' }), 'GET', '/v1/admin/roasters?new=1&cursor=abc', {}],
  ['removeNotDuplicate', (c) => c.removeNotDuplicate('a', 'b'), 'DELETE', '/v1/admin/not-duplicates', { body: { first: 'a', second: 'b' } }],
  ['listRoasters with a cursor', (c) => c.listRoasters({ cursor: 'abc' }), 'GET', '/v1/admin/roasters?cursor=abc', {}],
  ['getRoaster', (c) => c.getRoaster('r1'), 'GET', '/v1/admin/roasters/r1', {}],
  ['updateRoaster', (c) => c.updateRoaster('r1', { name: 'N' }, 8), 'PUT', '/v1/admin/roasters/r1', { body: { name: 'N' }, ifMatch: '8' }],
  ['mergeRoaster', (c) => c.mergeRoaster('r1', 'r2', 9), 'POST', '/v1/admin/roasters/r1/merge', { body: { into: 'r2' }, ifMatch: '9' }],
  ['deleteRoaster', (c) => c.deleteRoaster('r1', 9), 'POST', '/v1/admin/roasters/r1/delete', { ifMatch: '9' }],
  ['deletePhoto', (c) => c.deletePhoto('c1', 'front', 9), 'DELETE', '/v1/admin/coffees/c1/photos/front', { ifMatch: '9' }],
  ['getUser', (c) => c.getUser('u1'), 'GET', '/v1/admin/users/u1', {}],
  ['banUser', (c) => c.banUser('u1'), 'POST', '/v1/admin/users/u1/ban', {}],
  ['unbanUser', (c) => c.unbanUser('u1'), 'POST', '/v1/admin/users/u1/unban', {}],
  ['reports', (c) => c.reports(), 'GET', '/v1/admin/reports', {}],
  ['resolveReport', (c) => c.resolveReport('p1'), 'POST', '/v1/admin/reports/p1/resolve', {}],
  ['stats', (c) => c.stats(), 'GET', '/v1/admin/stats', {}],
  ['addedPerWeek', (c) => c.addedPerWeek(), 'GET', '/v1/admin/stats/added', {}],
  ['health', (c) => c.health(), 'GET', '/v1/admin/health', {}],
  ['setLockdown', (c) => c.setLockdown(true), 'POST', '/v1/admin/lockdown', { body: { enabled: true } }],
  ['publish', (c) => c.publish(), 'POST', '/v1/admin/publish', {}],
  ['audit', (c) => c.audit({ cursor: '3_x' }), 'GET', '/v1/admin/audit?cursor=3_x', {}],
  ['audit of a coffee', (c) => c.audit({ coffee: 'c1' }), 'GET', '/v1/admin/audit?coffee=c1', {}],
];

describe('admin client', () => {
  it.each(ROUTES)('%s: one request with the right headers and body', async (_name, call, method, url, expected) => {
    const { client, fetch, request } = setup();
    await call(client);
    expect(fetch).toHaveBeenCalledTimes(1);
    const sent = request();
    expect(sent).toMatchObject({ method, url, credentials: 'same-origin' });
    expect(sent.headers.Authorization).toBe('Bearer token');
    expect(sent.headers['If-Match']).toBe(expected.ifMatch);
    expect(sent.headers['Content-Type']).toBe(expected.body === undefined ? undefined : 'application/json');
    expect(sent.body).toBe(expected.body === undefined ? undefined : JSON.stringify(expected.body));
  });

  it('downloads and uploads photos as bytes', async () => {
    const photo = new Blob(['webp'], { type: 'image/webp' });
    const { client, request } = setup(new Response('webp'), json({ updatedAt: 2 }));
    expect(await (await client.getPhoto('c1', 'front')).text()).toBe('webp');
    await client.putPhoto('c1', 'back', photo, 1);
    expect(request(1)).toMatchObject({ method: 'PUT', url: '/v1/admin/coffees/c1/photos/back', body: photo });
    expect(request(1).headers).toMatchObject({ 'Content-Type': 'image/webp', 'If-Match': '1' });
  });

  it.each([
    [401, 'second_factor_required'],
    [401, 'recent_login_required'],
    [401, 'wrong_code'],
    [403, 'forbidden'],
    [409, 'wrong_status'],
    [409, 'duplicate'],
    [429, 'too_many_attempts'],
    [500, 'internal'],
  ])('%i %s becomes an AdminApiError, without a retry', async (status, code) => {
    const { client, fetch } = setup(json({ error: code, detail: 1 }, status));
    const error = await client.whoami().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdminApiError);
    expect(error).toMatchObject({ status, code, extra: { detail: 1 } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([new Response('<html>', { status: 502 }), json({ message: 'no code' }, 502), json(null, 502)])(
    'uses the status when the body has no code',
    async (answer) => {
      const { client } = setup(answer);
      await expect(client.whoami()).rejects.toMatchObject({ code: 'http_502', status: 502 });
    },
  );

  it('retries once with a fresh token when the token expired', async () => {
    const { client, fetch, getToken, request } = setup(json({ error: 'unauthorized' }, 401), json({ uid: 'a' }));
    expect(await client.whoami()).toEqual({ uid: 'a' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenLastCalledWith(true);
    expect(request(1).headers.Authorization).toBe('Bearer fresh');
  });

  it('gives up after that retry', async () => {
    const { client, fetch } = setup(json({ error: 'unauthorized' }, 401), json({ error: 'unauthorized' }, 401));
    await expect(client.whoami()).rejects.toMatchObject({ code: 'unauthorized' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reports no answer as a network error', async () => {
    const client = createAdminClient({ getToken: () => Promise.resolve('t'), fetch: () => Promise.reject(new TypeError('offline')) });
    await expect(client.whoami()).rejects.toMatchObject({ status: 0, code: 'network' });
  });

  it('uses the global fetch by default', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(json({ uid: 'g' }))));
    const client = createAdminClient({ getToken: () => Promise.resolve('t') });
    expect(await client.whoami()).toEqual({ uid: 'g' });
  });
});
