import { beforeAll, describe, expect, it } from 'vitest';
import { coffeeFixture, harness, type Harness } from './helpers.ts';

let h: Harness;
let coffee: string;
const EAN = '4006381333931';

beforeAll(async () => {
  h = await harness();
  coffee = await coffeeFixture({ status: 'pending', barcode: EAN });
});

describe('GET /v1/barcodes/{ean}', () => {
  it('says the code exists, with the coffee id and status only (2 rows)', async () => {
    const res = await h.call('GET', `/v1/barcodes/${EAN}`, { as: 'user' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ exists: true, coffeeId: coffee, status: 'pending' });
    expect(h.lastLog()).toMatchObject({ queries: 1 });
    expect(h.lastLog().rowsRead).toBeLessThanOrEqual(2);
  });

  it('says a valid unknown code does not exist', async () => {
    const res = await h.call('GET', '/v1/barcodes/5901234123457', { as: 'user' });
    expect(await res.json()).toEqual({ exists: false, coffeeId: null, status: null });
  });

  it.each([['a bad check digit', '4006381333932'], ['a shop code starting with 2', '2000000000008'], ['a short code', '123456']])(
    'answers "does not exist" for %s without touching D1',
    async (_name, code) => {
      const res = await h.call('GET', `/v1/barcodes/${code}`, { as: 'user' });
      expect(await res.json()).toEqual({ exists: false, coffeeId: null, status: null });
      expect(h.lastLog().queries).toBe(0);
    },
  );

  it.each([['letters', 'abc'], ['too long', '123456789012345'], ['SQL', "1' OR '1'='1"]])('400 for %s', async (_name, code) => {
    expect((await h.call('GET', `/v1/barcodes/${encodeURIComponent(code)}`, { as: 'user' })).status).toBe(400);
  });

  it('401 without App Check', async () => {
    expect((await h.call('GET', `/v1/barcodes/${EAN}`, { as: 'noAppCheck' })).status).toBe(401);
  });
});
