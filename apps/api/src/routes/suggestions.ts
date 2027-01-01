import { isAdminUid } from '@coffee-db/auth';
import {
  SUGGESTION_KEYS,
  applyChanges,
  changedFields,
  changesKey,
  coffeeColumns,
  coffeeNameKey,
  findOffensive,
  isCatalogBarcode,
  newUuidV7,
  offensiveTextsOf,
  submissionOfStored,
  uuidV7Schema,
  type CoffeeSubmission,
} from '@coffee-db/core-ts';
import { ADMIN_WRITES, CATALOG_QUERIES, CATALOG_WRITES, STAT_KEYS, constraintOf, isAbortedByAssert, utcDayKey, view, type Query } from '@coffee-db/db';
import { z } from 'zod';
import { ApiError, forbidden, invalid, notFound } from '../errors.ts';
import { describeIssues, readJson, tokenOf, type Ctx } from '../pipeline.ts';

const suggestionSchema = z.strictObject({ changes: z.partialRecord(z.enum(SUGGESTION_KEYS), z.unknown()) });

interface Check {
  coffee_status: string;
  created_by: string | null;
  banned: number | null;
}
type Row = Record<string, unknown>;
interface Sent {
  id: string;
  changes: string;
  status: 'open' | 'rejected';
}

const nothingNew = (c: Ctx) => c.json({}, 200);

/** Writes the changes, or says why not: 429 past the day's maximum, 409 for a twin or a race. */
async function write(c: Ctx, statements: readonly Query[]) {
  try {
    await c.get('db').batch(statements);
  } catch (error) {
    if (isAbortedByAssert(error)) throw new ApiError(409, 'conflict', 'This coffee just changed. Try again.');
    const rule = constraintOf(error);
    if (rule?.kind === 'check' && /suggestion_count/.test(rule.detail)) {
      throw new ApiError(429, 'rateLimited', 'You sent the most changes for today.');
    }
    if (rule?.kind === 'unique') throw new ApiError(409, 'duplicate', 'This clashes with something already there.');
    throw error;
  }
}

/**
 * The user's own coffee, not reviewed yet: it takes the change at once, as
 * the admin will look at all of it anyway. The automatic filter runs again
 * on the whole coffee, so the mark goes away when the word is taken out.
 */
function ownCoffeeWrites(coffee: CoffeeSubmission, current: Row, roasterName: string, now: number, offensive: readonly string[]): Query[] {
  const roasterId = current.roaster_id as string;
  const nameKey = coffeeNameKey(coffee.name, roasterName);
  if (nameKey === '') throw invalid('The coffee name needs letters or digits.');
  const id = coffee.id;
  const barcodes = [...new Set(coffee.packages.flatMap((p) => (p.barcode !== undefined && isCatalogBarcode(p.barcode) ? [p.barcode] : [])))];
  return [
    { sql: ADMIN_WRITES.updateCoffee, params: [id, ...coffeeColumns(coffee, roasterId, nameKey), now, current.updated_at as number] },
    { sql: ADMIN_WRITES.assertChanges, params: [1] },
    { sql: ADMIN_WRITES.deleteOrigins, params: [id] },
    { sql: ADMIN_WRITES.deletePackages, params: [id] },
    { sql: ADMIN_WRITES.deleteBarcodesOf, params: [JSON.stringify([id])] },
    ...(coffee.origins.length > 0 ? [{ sql: CATALOG_WRITES.insertOrigins, params: [id, JSON.stringify(coffee.origins)] }] : []),
    ...(coffee.packages.length > 0 ? [{ sql: CATALOG_WRITES.insertPackages, params: [id, JSON.stringify(coffee.packages)] }] : []),
    ...(barcodes.length > 0 ? [{ sql: CATALOG_WRITES.insertBarcodes, params: [id, JSON.stringify(barcodes)] }] : []),
    { sql: CATALOG_WRITES.setOffensiveWords, params: [id, offensive.length > 0 ? JSON.stringify(offensive) : null] },
    { sql: CATALOG_WRITES.touchLastChange, params: [String(now), now] },
  ];
}

/**
 * POST /v1/coffees/:id/suggestions: the fields the user changed in a coffee
 * of the catalog, for the admin to apply or not. One open change per user
 * and coffee: a new one takes its place, and `{}` (the coffee is as the
 * catalog has it again) takes it back. 201 when there is something new to
 * review, 200 when there is not (nothing changed, or already rejected).
 */
export async function postSuggestion(c: Ctx, now: number) {
  const { uid } = tokenOf(c);
  const id = uuidV7Schema.safeParse(c.req.param('id'));
  if (!id.success) throw notFound('This coffee does not exist.');
  const body = await readJson(c, suggestionSchema);
  const db = c.get('db');

  const check = await db.first<Check>({ sql: CATALOG_QUERIES.suggestionCheck, params: [uid, id.data] });
  if (check === null) throw notFound('This coffee does not exist.');
  if (check.banned === 1) throw forbidden('Your account cannot send changes.');
  if (check.coffee_status !== 'pending' && check.coffee_status !== 'approved') throw notFound('This coffee does not exist.');

  const [coffees, origins, packages, sent] = (await db.batch(
    [
      { sql: CATALOG_QUERIES.coffeeById, params: [id.data] },
      { sql: CATALOG_QUERIES.coffeeOrigins, params: [id.data] },
      { sql: CATALOG_QUERIES.coffeePackages, params: [id.data] },
      { sql: CATALOG_QUERIES.suggestionsOfUser, params: [id.data, uid] },
    ],
    { idempotent: true },
  )) as unknown as [Row[], Row[], Row[], Sent[]];
  const row = coffees[0];
  if (row === undefined) throw notFound('This coffee does not exist.');
  const current = submissionOfStored({ coffee: view(row), origins: origins.map((o) => view(o)), packages: packages.map((p) => view(p)) });

  const result = applyChanges(current, body.changes);
  if (!result.success) throw invalid(describeIssues(result.error));
  const changes = changedFields(current, result.data);
  const empty = Object.keys(changes).length === 0;
  // Automatic filter: it only marks; the admin's own changes are not filtered.
  const filtered = (texts: string[]) => (isAdminUid(uid, c.env.ADMIN_UIDS) ? [] : findOffensive(texts));
  const open = sent.find((s) => s.status === 'open');
  const ensureUser: Query = { sql: CATALOG_WRITES.ensureUser, params: [uid, now] };
  const count: Query = { sql: CATALOG_WRITES.countSuggestion, params: [utcDayKey(now), uid, now] };
  const takeBack: Query[] = open === undefined ? [] : [{ sql: CATALOG_WRITES.deleteOpenSuggestion, params: [open.id] }];
  const counted = (delta: number): Query => ({ sql: CATALOG_WRITES.bumpStat, params: [STAT_KEYS.suggestionsOpen, delta, now] });

  if (check.coffee_status === 'pending' && check.created_by === uid) {
    if (empty) return nothingNew(c);
    const roaster = await db.first<{ name: string }>({ sql: CATALOG_QUERIES.roasterById, params: [row.roaster_id as string] });
    await write(c, [
      ensureUser,
      count,
      ...ownCoffeeWrites(result.data, row, roaster?.name ?? '', now, filtered(offensiveTextsOf({ ...result.data, roaster: { name: roaster?.name ?? '' } }))),
      ...takeBack,
      ...(open === undefined ? [] : [counted(-1)]),
    ]);
    return nothingNew(c);
  }

  const key = changesKey(changes);
  if (open !== undefined && !empty && changesKey(JSON.parse(open.changes) as object) === key) return nothingNew(c);
  // Taken back, or a change the admin already said no to: nothing stays open.
  if (empty || sent.some((s) => s.status === 'rejected' && changesKey(JSON.parse(s.changes) as object) === key)) {
    if (open !== undefined) await write(c, [...takeBack, counted(-1)]);
    return nothingNew(c);
  }

  const suggestionId = newUuidV7(now);
  const offensive = filtered(offensiveTextsOf(changes as Partial<CoffeeSubmission>));
  const before = Object.fromEntries(Object.keys(changes).map((name) => [name, current[name as keyof CoffeeSubmission]]));
  await write(c, [
    ensureUser,
    count,
    ...takeBack,
    {
      sql: CATALOG_WRITES.insertSuggestion,
      params: [suggestionId, id.data, uid, JSON.stringify(changes), JSON.stringify(before), now, offensive.length > 0 ? JSON.stringify(offensive) : null],
    },
    ...(open === undefined ? [counted(1)] : []),
  ]);
  return c.json({ id: suggestionId }, 201);
}
