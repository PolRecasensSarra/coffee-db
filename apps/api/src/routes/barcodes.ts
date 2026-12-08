import { isCatalogBarcode } from '@coffee-db/core-ts';
import { CATALOG_QUERIES } from '@coffee-db/db';
import { invalid } from '../errors.ts';
import type { Ctx } from '../pipeline.ts';

/**
 * GET /v1/barcodes/{ean}: `{ exists, coffeeId, status }` and nothing more
 * (Principle 2, layer 3). A code that can never be in `barcodes` (bad check
 * digit, or a shop code starting with 2) answers without touching D1.
 */
export async function getBarcode(c: Ctx) {
  const ean = c.req.param('ean') ?? '';
  if (!/^\d{6,14}$/.test(ean)) throw invalid('A barcode has 6 to 14 digits.');
  if (!isCatalogBarcode(ean)) return c.json({ exists: false, coffeeId: null, status: null });
  const row = await c
    .get('db')
    .first<{ coffee_id: string; status: string }>({ sql: CATALOG_QUERIES.barcode, params: [ean] });
  return c.json(
    row === null
      ? { exists: false, coffeeId: null, status: null }
      : { exists: true, coffeeId: row.coffee_id, status: row.status },
  );
}
