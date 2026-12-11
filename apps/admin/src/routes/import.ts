/**
 * Import of a backup file (block 13): before uploading, the panel asks which
 * of its rows the catalog already has. Only reads: nothing is written. One
 * coffee is created with `importCoffee` (coffees.ts).
 */
import {
  LIMITS,
  coffeeNameKey,
  dedupeKey,
  findSimilar,
  isCatalogBarcode,
  roasterNameKey,
  uuidV7Schema,
  type SimilarCandidate,
} from '@coffee-db/core-ts';
import { ADMIN_QUERIES, CATALOG_QUERIES, type Query } from '@coffee-db/db';
import { z } from 'zod';
import { readJson, type AdminCtx } from '../http.ts';

const itemSchema = z.strictObject({
  /** The panel's own name for the row; it only comes back. */
  key: z.string().min(1).max(80),
  id: uuidV7Schema,
  name: z.string().trim().min(1).max(LIMITS.name),
  roaster: z.string().trim().min(1).max(LIMITS.roasterName),
  barcodes: z.array(z.string().regex(/^\d{6,14}$/)).max(10),
});
const checkSchema = z.strictObject({
  items: z
    .array(itemSchema)
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((item) => item.key)).size === items.length, 'Repeated keys'),
});

interface Brief {
  id: string;
  name: string;
  status: string;
}
type Result =
  | { key: string; state: 'new' }
  | { key: string; state: 'exists' | 'imported'; coffee: Brief }
  | { key: string; state: 'similar'; similar: Brief[] };

const brief = ({ id, name, status }: Brief): Brief => ({ id, name, status });

/** POST /v1/admin/import/check: for each row, `new`, `similar`, `exists` or `imported`. */
export async function checkImport(c: AdminCtx) {
  const { items } = await readJson(c, checkSchema);
  const db = c.get('db');
  const codes = items.map((item) => item.barcodes.filter(isCatalogBarcode));
  const roasterKeys = items.map((item) => roasterNameKey(item.roaster));

  const [known, owners, roasters] = (await db.batch([
    { sql: ADMIN_QUERIES.importIds, params: [JSON.stringify(items.map((item) => item.id))] },
    { sql: ADMIN_QUERIES.importBarcodes, params: [JSON.stringify(codes.flat())] },
    { sql: ADMIN_QUERIES.importRoasters, params: [JSON.stringify(roasterKeys.filter((key) => key !== ''))] },
  ])) as unknown as [
    (Brief & { created_via: string })[],
    { barcode: string; coffee_id: string; name: string; status: string }[],
    { id: string; name: string; name_key: string }[],
  ];

  const rows = items.map((item, i) => {
    const roaster = roasters.find((found) => found.name_key === roasterKeys[i]);
    const nameKey = coffeeNameKey(item.name, roaster?.name ?? item.roaster);
    return { item, roaster, nameKey, codes: codes[i] as string[] };
  });

  // The coffees of each roaster found, once: at most 20 reads.
  const ids = [...new Set(rows.flatMap((row) => (row.roaster === undefined ? [] : [row.roaster.id])))];
  const twinKeys = rows.flatMap((row) => (row.roaster === undefined || row.nameKey === '' ? [] : [dedupeKey(row.roaster.id, row.nameKey)]));
  const reads: Query[] = ids.map((id) => ({ sql: CATALOG_QUERIES.sameRoasterCandidates, params: [id] }));
  if (twinKeys.length > 0) reads.push({ sql: ADMIN_QUERIES.importTwins, params: [JSON.stringify(twinKeys)] });
  const found = reads.length === 0 ? [] : await db.batch(reads);
  const siblings = new Map(ids.map((id, i) => [id, found[i] as unknown as (SimilarCandidate & Brief)[]]));
  const twins = (twinKeys.length > 0 ? found[ids.length] : []) as unknown as (Brief & { dedupe_key: string })[];

  const results = rows.map(({ item, roaster, nameKey, codes: own }): Result => {
    const same = known.find((coffee) => coffee.id === item.id);
    if (same !== undefined) return { key: item.key, state: same.created_via === 'import' ? 'imported' : 'exists', coffee: brief(same) };
    const owner = owners.find((row) => own.includes(row.barcode));
    if (owner !== undefined) return { key: item.key, state: 'exists', coffee: { id: owner.coffee_id, name: owner.name, status: owner.status } };
    if (roaster === undefined) return { key: item.key, state: 'new' };
    const twin = twins.find((coffee) => coffee.dedupe_key === dedupeKey(roaster.id, nameKey));
    if (twin !== undefined) return { key: item.key, state: 'exists', coffee: brief(twin) };
    const candidates = siblings.get(roaster.id) ?? [];
    const similar = findSimilar(nameKey, '', candidates, new Set(), LIMITS.possibleDuplicates).flatMap((match) =>
      candidates.filter((candidate) => candidate.id === match.id).map(brief),
    );
    return similar.length === 0 ? { key: item.key, state: 'new' } : { key: item.key, state: 'similar', similar };
  });
  return c.json({ items: results });
}
