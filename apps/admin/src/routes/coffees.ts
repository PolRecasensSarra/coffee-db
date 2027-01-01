/**
 * Coffees in the admin panel (block 5.6): the queue, search, the full card
 * with its similar coffees recomputed, creating, editing, changing state
 * (one or a batch), merging field by field (block 6.4) and photos.
 *
 * Every write is one batch that ends with its audit row and its event. A
 * single coffee is changed only if it is still the version the admin saw
 * (If-Match: updated_at), checked inside the batch.
 */
import {
  LIMITS,
  PHOTO_MAX_SIDE,
  REJECT_CODES,
  REJECT_NOTE_MAX,
  coffeeColumns,
  coffeeNameKey,
  coffeeSubmissionSchema,
  componentsKey,
  dedupeKey,
  enumOf,
  findSimilar,
  isCatalogBarcode,
  newUuidV7,
  normalizeText,
  readWebpInfo,
  roasterNameKey,
  suggestionUnits,
  uuidV7Schema,
  type CoffeeSubmission,
} from '@coffee-db/core-ts';
import { ADMIN_QUERIES, ADMIN_WRITES, CATALOG_QUERIES, CATALOG_WRITES, INTERNAL_QUERIES, STAT_KEYS, type Query } from '@coffee-db/db';
import { z } from 'zod';
import type { AdminDeps } from '../handler.ts';
import { AdminError, badRequest, conflict, idParam, ifMatch, notFound, readBytes, readJson, readOptionalJson, readQuery, type AdminCtx } from '../http.ts';
import { guarded, tail, view, write, type AuditEntry, type EventType } from './common.ts';

const STATUSES = ['pending', 'approved', 'rejected', 'merged', 'deleted'] as const;
type Status = (typeof STATUSES)[number];
type Side = 'front' | 'back';

export interface CoffeeRow extends Record<string, unknown> {
  id: string;
  name: string;
  status: Status;
  roaster_id: string;
  created_by: string | null;
  updated_at: number;
  merged_into: string | null;
  name_key: string;
}
interface BriefRow {
  id: string;
  name: string;
  status: Status;
  created_by: string | null;
  roaster_id: string;
  updated_at: number;
  merged_into: string | null;
  discontinued: number;
  has_front_photo: number;
  has_back_photo: number;
  dedupe_key: string;
  roaster_status: string;
}
export interface RoasterRow {
  id: string;
  name: string;
  status: string;
  merged_into: string | null;
}
export interface TakenRow {
  barcode: string;
  coffee_id: string;
  name: string;
  status: string;
}

// ---------------------------------------------------------------- reads

const queueSchema = z.strictObject({ cursor: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

/** GET /v1/admin/queue: pending coffees and proposed changes, oldest first, with the counters of the panel. */
export async function getQueue(c: AdminCtx, deps: AdminDeps) {
  const query = readQuery(c, queueSchema);
  let after: [number, string] = [-1, ''];
  if (query.cursor !== undefined && query.cursor !== '') {
    const match = /^(\d{1,15})_([0-9a-f-]{36})$/.exec(query.cursor);
    if (match === null) throw badRequest(['cursor']);
    after = [Number(match[1]), match[2] as string];
  }
  const limit = query.limit ?? 20;
  const [coffeesPage, changesPage, coffees, roasters, reports, suggestions] = (await c.get('db').batch([
    { sql: ADMIN_QUERIES.pendingPage, params: [after[0], after[1], limit] },
    { sql: ADMIN_QUERIES.suggestionsPage, params: [after[0], after[1], limit] },
    { sql: ADMIN_QUERIES.statsRange, params: ['coffees.', 'coffees/'] },
    { sql: ADMIN_QUERIES.newRoasters, params: [] },
    { sql: CATALOG_QUERIES.stat, params: [STAT_KEYS.reportsOpen] },
    { sql: CATALOG_QUERIES.stat, params: [STAT_KEYS.suggestionsOpen] },
  ])) as unknown as [
    Record<string, unknown>[],
    Record<string, unknown>[],
    { key: string; value: number }[],
    { value: number }[],
    { value: number }[],
    { value: number }[],
  ];
  const all = [
    ...coffeesPage.map((r) => ({ kind: 'coffee' as const, ...view(r) })),
    ...changesPage.map((r) => {
      const { changes, ...item } = view(r);
      return { kind: 'suggestion' as const, ...item, fields: suggestionUnits(changes as object).length };
    }),
  ] as ({ kind: 'coffee' | 'suggestion'; createdAt?: number; id?: string } & Record<string, unknown>)[];
  all.sort((a, b) => Number(a.createdAt) - Number(b.createdAt) || String(a.id).localeCompare(String(b.id)));
  const items = all.slice(0, limit);
  const last = items.at(-1);
  return c.json({
    items,
    cursor: last === undefined ? null : `${String(last.createdAt)}_${String(last.id)}`,
    more: all.length > limit || coffeesPage.length === limit || changesPage.length === limit,
    counts: {
      ...Object.fromEntries(coffees.map((row) => [row.key.slice('coffees.'.length), row.value])),
      roastersPending: roasters[0]?.value ?? 0,
      reportsOpen: reports[0]?.value ?? 0,
      suggestionsOpen: suggestions[0]?.value ?? 0,
    },
    now: deps.nowMs(),
  });
}

const SORTS = ['added_new', 'added_old', 'az', 'za'] as const;
type Sort = (typeof SORTS)[number];
const flag = z.enum(['0', '1']).optional();

const listSchema = z.strictObject({
  status: z.enum(STATUSES),
  q: z.string().max(120).optional(),
  /** Only this roaster's coffees. */
  roaster: uuidV7Schema.optional(),
  sort: z.enum(SORTS).optional(),
  /** Some origin of the coffee is from this country / uses this process (both: the same origin). */
  country: z.string().regex(/^[A-Z]{2}$/).optional(),
  process: enumOf('process').optional(),
  roast: enumOf('roastLevel').optional(),
  photo: flag,
  discontinued: flag,
  decaf: flag,
  /** Only what this user sent. */
  author: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  cursor: z.string().max(240).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/**
 * The stored name_key drops "café de", weights and forms (plan 6.1), so the
 * typed text goes through the same rules. A trailing sentinel word keeps
 * what was all dropped ("250g") from coming back whole; '' then means "any".
 */
function searchKey(text: string): string {
  const key = coffeeNameKey(`${text} zzsearchzz`);
  return key === 'zzsearchzz' ? '' : key.replace(/ ?zzsearchzz$/, '');
}

/** "Nomad Ethiopia", "Ethiopia Nomad Coffee": the roaster name keys the first or last 1 to 3 words could be. */
function roasterCandidates(words: readonly string[]): { key: string; rest: string }[] {
  const out: { key: string; rest: string }[] = [];
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    out.push({ key: roasterNameKey(words.slice(0, n).join(' ')), rest: words.slice(n).join(' ') });
    if (n < words.length) out.push({ key: roasterNameKey(words.slice(-n).join(' ')), rest: words.slice(0, -n).join(' ') });
  }
  return out.filter((c) => c.key !== '');
}

const LIST_SQL: Record<Sort, string> = {
  added_new: ADMIN_QUERIES.coffeeListAddedNew,
  added_old: ADMIN_QUERIES.coffeeListAddedOld,
  az: ADMIN_QUERIES.coffeeListAz,
  za: ADMIN_QUERIES.coffeeListZa,
};

/**
 * "sort:stage:key|id" after the last row of a page: the order, the way of
 * searching that found the first page, and the row's name_key or created_at.
 */
function listCursor(raw: string | undefined, sort: Sort, searching: boolean): { stage: number; after: [string | number, string] } | undefined {
  if (raw === undefined || raw === '') return undefined;
  const match = /^(added_new|added_old|az|za):([012]):(.*)\|([0-9a-f-]{36})$/s.exec(raw);
  if (match === null || match[1] !== sort) throw badRequest(['cursor']);
  const [, , stage, key, id] = match as unknown as [string, string, string, string, string];
  const byName = sort === 'az' || sort === 'za';
  if ((!byName && !/^\d{1,15}$/.test(key)) || (!searching && stage !== '0')) throw badRequest(['cursor']);
  return { stage: Number(stage), after: [byName ? key : Number(key), id] };
}

type ListRow = { id: string; name_key: string; created_at: number } & Record<string, unknown>;

/**
 * GET /v1/admin/coffees: any state, every filter at once, by text anywhere in
 * the name (and roaster), newest added first unless `sort` says otherwise.
 */
export async function listCoffees(c: AdminCtx) {
  const query = readQuery(c, listSchema);
  const limit = query.limit ?? 50;
  const sort = query.sort ?? 'added_new';
  const db = c.get('db');
  let typed = '';
  if (query.q !== undefined && query.q.trim() !== '') {
    typed = normalizeText(query.q);
    if (typed === '') throw badRequest(['q']);
  }
  const cursor = listCursor(query.cursor, sort, typed !== '');
  const bit = (value: '0' | '1' | undefined) => (value === undefined ? null : Number(value));
  /** ?1 to ?11 of the list queries, for one way of searching. */
  const filters = (either: string, roaster: string | null, name: string) => [
    query.status,
    either,
    roaster,
    name,
    query.country ?? null,
    query.process ?? null,
    query.roast ?? null,
    bit(query.photo),
    bit(query.discontinued),
    bit(query.decaf),
    query.author ?? null,
  ];
  const roaster = query.roaster ?? null;
  const own = typed === '' ? '' : searchKey(typed);

  /**
   * The ways of searching, in order; null = nothing to ask. Block 22: what was
   * found before is found the same way; the other ways only run when it finds nothing.
   */
  const stages: (() => Promise<ReturnType<typeof filters> | null>)[] = [
    () => Promise.resolve(filters(typed, roaster, '')),
    () => Promise.resolve(own === '' || own === typed ? null : filters(own, roaster, '')),
    async () => {
      const candidates = roasterCandidates(typed.split(' '));
      const roasters = await db.all<{ id: string; name_key: string }>({
        sql: ADMIN_QUERIES.importRoasters,
        params: [JSON.stringify([...new Set(candidates.map((c) => c.key))])],
      });
      const hit = candidates.flatMap((c) => {
        const found = roasters.find((r) => r.name_key === c.key);
        return found === undefined ? [] : [{ roaster: found.id, text: searchKey(c.rest) }];
      })[0];
      if (hit === undefined || (roaster !== null && roaster !== hit.roaster)) return null;
      return filters('', hit.roaster, hit.text);
    },
  ];

  let rows: ListRow[] = [];
  let used = 0;
  let found: ReturnType<typeof filters> | null = null;
  const first = cursor?.stage ?? 0;
  const last = cursor === undefined && typed !== '' ? stages.length - 1 : first;
  for (let stage = first; stage <= last; stage++) {
    const params = await (stages[stage] as (typeof stages)[number])();
    if (params === null) continue;
    used = stage;
    found = params;
    rows = await db.all<ListRow>({ sql: LIST_SQL[sort], params: [...params, ...(cursor?.after ?? [null, null]), limit] });
    if (rows.length > 0) break;
  }

  let total: number | undefined;
  if (cursor === undefined) {
    const counted = rows.length === 0 || found === null ? [] : await db.all<{ n: number }>({ sql: ADMIN_QUERIES.coffeeListCount, params: found });
    total = Number(counted[0]?.n ?? 0);
  }
  const end = rows.at(-1);
  const next = end === undefined ? null : `${sort}:${String(used)}:${String(sort === 'az' || sort === 'za' ? end.name_key : end.created_at)}|${end.id}`;
  return c.json({ items: rows.map((r) => view(r)), cursor: next, more: rows.length === limit, ...(total === undefined ? {} : { total }) });
}

/** GET /v1/admin/barcodes/{code}: which coffee holds this code (block 22). */
export async function getBarcode(c: AdminCtx) {
  const code = c.req.param('code') ?? '';
  if (!/^\d{8,14}$/.test(code)) throw notFound();
  const rows = await c.get('db').all<{ coffee_id: string }>({ sql: ADMIN_QUERIES.barcodeOwners, params: [JSON.stringify([code])] });
  const owner = rows[0];
  if (owner === undefined) throw notFound();
  return c.json({ barcode: code, coffeeId: owner.coffee_id });
}

/**
 * GET /v1/admin/not-duplicates: what the Duplicates screen leaves out of the
 * published catalog: the pairs that are different, and the coffees and
 * roasters that are gone but still published.
 */
export async function listNotDuplicates(c: AdminCtx) {
  const [pairs, gone, goneRoasters, erased] = (await c.get('db').batch([
    { sql: ADMIN_QUERIES.notDuplicates, params: [] },
    { sql: ADMIN_QUERIES.goneSincePublish, params: [] },
    { sql: INTERNAL_QUERIES.deletedRoasters, params: [] },
    { sql: INTERNAL_QUERIES.erasedCoffees, params: [] },
  ])) as unknown as [{ first_id: string; second_id: string }[], { id: string }[], { roaster_id: string }[], { coffee_id: string }[]];
  return c.json({
    pairs: pairs.map((row) => ({ first: row.first_id, second: row.second_id })),
    gone: [...gone.map((row) => row.id), ...erased.map((row) => row.coffee_id)],
    goneRoasters: goneRoasters.map((row) => row.roaster_id),
  });
}

const notDuplicateSchema = z.strictObject({ first: uuidV7Schema, second: uuidV7Schema });

/** POST /v1/admin/not-duplicates: these two are different coffees. Repeating it changes nothing. */
export async function addNotDuplicate(c: AdminCtx, deps: AdminDeps) {
  const body = await readJson(c, notDuplicateSchema);
  if (body.first === body.second) throw badRequest(['second']);
  const [first, second] = [body.first, body.second].sort() as [string, string];
  const found = await c.get('db').all({ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify([first, second])] });
  if (found.length !== 2) throw notFound();
  const now = deps.nowMs();
  await write(c, [
    { sql: ADMIN_WRITES.addNotDuplicate, params: [first, second, now] },
    ...tail(c, now, { audits: [{ action: 'coffee_not_duplicate', coffee: first, after: { other: second } }] }),
  ]);
  return c.json({ first, second });
}

/** DELETE /v1/admin/not-duplicates: takes that back. Repeating it changes nothing. */
export async function removeNotDuplicate(c: AdminCtx, deps: AdminDeps) {
  const body = await readJson(c, notDuplicateSchema);
  if (body.first === body.second) throw badRequest(['second']);
  const [first, second] = [body.first, body.second].sort() as [string, string];
  const now = deps.nowMs();
  await write(c, [
    { sql: ADMIN_WRITES.removeNotDuplicate, params: [first, second] },
    ...tail(c, now, { audits: [{ action: 'coffee_not_duplicate_undo', coffee: first, after: { other: second } }] }),
  ]);
  return c.json({ first, second });
}

/** GET /v1/admin/coffees/{id}: the whole card, its open reports and its similar coffees, recomputed now. */
export async function getCoffee(c: AdminCtx) {
  const id = idParam(c);
  const db = c.get('db');
  const [coffees, origins, packages, barcodes] = (await db.batch([
    { sql: CATALOG_QUERIES.coffeeById, params: [id] },
    { sql: CATALOG_QUERIES.coffeeOrigins, params: [id] },
    { sql: CATALOG_QUERIES.coffeePackages, params: [id] },
    { sql: ADMIN_QUERIES.barcodesOfCoffee, params: [id] },
  ])) as unknown as [CoffeeRow[], Record<string, unknown>[], Record<string, unknown>[], { barcode: string }[]];
  const coffee = coffees[0];
  if (coffee === undefined) throw notFound();
  const [roasters, candidates, different, reports] = (await db.batch([
    { sql: CATALOG_QUERIES.roasterById, params: [coffee.roaster_id] },
    { sql: CATALOG_QUERIES.sameRoasterCandidates, params: [coffee.roaster_id] },
    { sql: ADMIN_QUERIES.notDuplicatesOf, params: [id] },
    { sql: ADMIN_QUERIES.openReportsOfCoffee, params: [id] },
  ])) as unknown as [
    Record<string, unknown>[],
    { id: string; name: string; name_key: string; status: string; components: string | null }[],
    { first_id: string; second_id: string }[],
    Record<string, unknown>[],
  ];
  const components = componentsKey(origins.map((o) => ({ countryCode: String(o.country_code), process: (o.process as string | null) ?? null })));
  // Those the admin said are different (Duplicates) are not similar any more.
  const apart = new Set(different.map((pair) => (pair.first_id === id ? pair.second_id : pair.first_id)));
  const others = candidates.filter((row) => row.id !== id && !apart.has(row.id));
  const stored = (JSON.parse(String(coffee.possible_duplicates)) as { id: string; dismissed?: boolean }[]).filter((d) => d.dismissed === true);
  const similar = findSimilar(coffee.name_key, components, others, new Set(stored.map((d) => d.id)), LIMITS.possibleDuplicates).map(
    (found) => ({ ...found, name: others.find((row) => row.id === found.id)?.name, status: others.find((row) => row.id === found.id)?.status }),
  );
  return c.json({
    coffee: view(coffee),
    origins: origins.map((o) => view(o, ['coffee_id'])),
    packages: packages.map((p) => view(p, ['coffee_id'])),
    barcodes: barcodes.map((row) => row.barcode),
    roaster: roasters[0] === undefined ? null : view(roasters[0]),
    similar,
    reports: reports.map((r) => view(r)),
  });
}

function sideParam(c: AdminCtx): Side {
  const side = c.req.param('side');
  if (side !== 'front' && side !== 'back') throw notFound();
  return side;
}

/** GET /v1/admin/coffees/{id}/photos/{side}: a photo not published yet (Principle 3.2: only the admin sees it). */
export async function getPhoto(c: AdminCtx) {
  const id = idParam(c);
  const side = sideParam(c);
  const row = await c.get('db').first<{ webp: ArrayBuffer | Uint8Array }>({ sql: CATALOG_QUERIES.pendingPhoto, params: [id, side] });
  if (row === null) throw notFound();
  const bytes = row.webp instanceof Uint8Array ? row.webp : new Uint8Array(row.webp);
  return new Response(bytes, {
    headers: { 'Content-Type': 'image/webp', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' },
  });
}

// ---------------------------------------------------------------- create and edit

const bool = (value: boolean) => (value ? 1 : 0);

function catalogBarcodes(coffee: Pick<CoffeeSubmission, 'packages'>): string[] {
  return [...new Set(coffee.packages.flatMap((p) => (p.barcode !== undefined && isCatalogBarcode(p.barcode) ? [p.barcode] : [])))];
}

interface Resolved {
  roaster: { id: string; name: string; isNew: boolean };
  nameKey: string;
  barcodes: string[];
}

/** The roaster lookup and the barcodes check every create/edit needs, as reads for one batch. */
export function lookups(coffee: CoffeeSubmission): Query[] {
  const typed = 'name' in coffee.roaster ? roasterNameKey(coffee.roaster.name) : null;
  if (typed === '') throw badRequest(['roaster.name']);
  const slots = Array.from({ length: 10 }, (_, i) => catalogBarcodes(coffee)[i] ?? null);
  return [
    typed === null
      ? { sql: CATALOG_QUERIES.roasterById, params: [(coffee.roaster as { id: string }).id] }
      : { sql: CATALOG_QUERIES.roasterByNameKey, params: [typed] },
    { sql: CATALOG_QUERIES.barcodesTaken, params: slots },
  ];
}

export function resolve(coffee: CoffeeSubmission, roasters: RoasterRow[], taken: TakenRow[], own: readonly string[], newId: () => string): Resolved {
  const found = roasters[0];
  let roaster: Resolved['roaster'];
  if ('id' in coffee.roaster) {
    if (found === undefined) throw badRequest(['roaster']);
    roaster = { id: found.merged_into ?? found.id, name: found.name, isNew: false };
  } else if (found !== undefined) {
    roaster = { id: found.id, name: found.name, isNew: false };
  } else {
    roaster = { id: newId(), name: coffee.roaster.name, isNew: true };
  }
  const nameKey = coffeeNameKey(coffee.name, roaster.name);
  if (nameKey === '') throw badRequest(['name']);
  const clash = taken.find((row) => !own.includes(row.coffee_id));
  if (clash !== undefined) {
    throw new AdminError(409, 'duplicate', { existing: { id: clash.coffee_id, name: clash.name, status: clash.status }, barcode: clash.barcode });
  }
  return { roaster, nameKey, barcodes: catalogBarcodes(coffee) };
}

function partsOf(id: string, coffee: CoffeeSubmission, barcodes: string[] | null): Query[] {
  const out: Query[] = [];
  if (coffee.origins.length > 0) out.push({ sql: CATALOG_WRITES.insertOrigins, params: [id, JSON.stringify(coffee.origins)] });
  if (coffee.packages.length > 0) out.push({ sql: CATALOG_WRITES.insertPackages, params: [id, JSON.stringify(coffee.packages)] });
  if (barcodes !== null && barcodes.length > 0) out.push({ sql: CATALOG_WRITES.insertBarcodes, params: [id, JSON.stringify(barcodes)] });
  return out;
}

function newRoasterWrites(resolved: Resolved, now: number): Query[] {
  if (!resolved.roaster.isNew) return [];
  return [{ sql: ADMIN_WRITES.insertApprovedRoaster, params: [resolved.roaster.id, resolved.roaster.name, roasterNameKey(resolved.roaster.name), now] }];
}

/** POST /v1/admin/coffees: a coffee made by the admin, approved at once. Idempotent by its id. */
export function createCoffee(c: AdminCtx, deps: AdminDeps) {
  return addApproved(c, deps, 'admin', 'coffee_create');
}

/** POST /v1/admin/import: the same, for one coffee of a backup file the admin reviewed (block 13). */
export function importCoffee(c: AdminCtx, deps: AdminDeps) {
  return addApproved(c, deps, 'import', 'coffee_import');
}

async function addApproved(c: AdminCtx, deps: AdminDeps, via: 'admin' | 'import', action: string) {
  const coffee = await readJson(c, coffeeSubmissionSchema);
  const now = deps.nowMs();
  const db = c.get('db');
  const [existing, roasters, taken] = (await db.batch([{ sql: CATALOG_QUERIES.coffeeById, params: [coffee.id] }, ...lookups(coffee)])) as unknown as [
    CoffeeRow[],
    RoasterRow[],
    TakenRow[],
  ];
  const already = existing[0];
  if (already !== undefined) {
    if (already.created_via === via) {
      const saved = { id: already.id, status: already.status, updatedAt: already.updated_at };
      // The import screen tells "created" from "already imported" by this.
      return c.json(via === 'import' ? { ...saved, already: true } : saved, 200);
    }
    throw new AdminError(409, 'id_taken');
  }
  const resolved = resolve(coffee, roasters, taken, [], () => newUuidV7(now));
  await write(c, [
    ...newRoasterWrites(resolved, now),
    { sql: ADMIN_WRITES.roasterCoffeeDelta, params: [resolved.roaster.id, 1, now] },
    { sql: ADMIN_WRITES.insertApprovedCoffee, params: [coffee.id, ...coffeeColumns(coffee, resolved.roaster.id, resolved.nameKey), c.get('token').uid, now, via] },
    ...partsOf(coffee.id, coffee, resolved.barcodes),
    { sql: ADMIN_WRITES.approveRoastersOf, params: [JSON.stringify([coffee.id]), now] },
    ...tail(c, now, {
      audits: [{ action, coffee: coffee.id, roaster: resolved.roaster.id, after: coffee }],
      events: [{ type: 'coffee_created', coffee: coffee.id }],
      stats: { [STAT_KEYS.coffees('approved')]: 1 },
      catalogChanged: true,
    }),
  ]);
  return c.json({ id: coffee.id, status: 'approved', updatedAt: now }, 201);
}

export const EDITABLE: readonly Status[] = ['pending', 'approved', 'rejected', 'deleted'];
/** States that keep their codes in `barcodes` (rejecting and deleting free them; merging moves them). */
const KEEPS_BARCODES: readonly Status[] = ['pending', 'approved'];

/** The writes that replace a coffee's fields and parts (edit, and the target of a merge). */
export function replaceWrites(id: string, coffee: CoffeeSubmission, resolved: Resolved, current: { roaster_id: string; status: Status }, expected: number, now: number, freeBarcodesOf: string[]): Query[] {
  const writes: Query[] = [
    ...newRoasterWrites(resolved, now),
    ...guarded({ sql: ADMIN_WRITES.updateCoffee, params: [id, ...coffeeColumns(coffee, resolved.roaster.id, resolved.nameKey), now, expected] }),
    { sql: ADMIN_WRITES.clearOffensiveWords, params: [id] },
    { sql: ADMIN_WRITES.deleteOrigins, params: [id] },
    { sql: ADMIN_WRITES.deletePackages, params: [id] },
    { sql: ADMIN_WRITES.deleteBarcodesOf, params: [JSON.stringify(freeBarcodesOf)] },
    ...partsOf(id, coffee, KEEPS_BARCODES.includes(current.status) ? resolved.barcodes : null),
  ];
  if (resolved.roaster.id !== current.roaster_id) {
    writes.push(
      { sql: ADMIN_WRITES.roasterCoffeeDelta, params: [current.roaster_id, -1, now] },
      { sql: ADMIN_WRITES.roasterCoffeeDelta, params: [resolved.roaster.id, 1, now] },
    );
    if (current.status === 'approved') writes.push({ sql: ADMIN_WRITES.approveRoastersOf, params: [JSON.stringify([id]), now] });
  }
  return writes;
}

const SUBMISSION_KEYS = [
  'id', 'name', 'description', 'productUrl', 'edition', 'limitedEdition', 'discontinued', 'composition', 'importer',
  'roastLevel', 'bestFor', 'species', 'arabicaPercent', 'isDecaf', 'decafMethod', 'isSpecialty', 'scaScore', 'roasterNotes', 'certifications',
];

/** The reads that `before` of an edit needs besides the coffee row. */
function partReads(id: string): Query[] {
  return [
    { sql: CATALOG_QUERIES.coffeeOrigins, params: [id] },
    { sql: CATALOG_QUERIES.coffeePackages, params: [id] },
  ];
}

/**
 * The coffee as it was, in the shape of the submission that replaces it, so the
 * audit screen can compare them field by field. The roaster also gets its name.
 */
function asSubmission(
  current: Record<string, unknown>,
  origins: Record<string, unknown>[],
  packages: Record<string, unknown>[],
  roaster: RoasterRow | undefined,
): Record<string, unknown> {
  const filled = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
  const coffee = view(current);
  const part = (row: Record<string, unknown>) => filled(view(row, ['coffee_id', 'position']));
  return {
    ...filled(Object.fromEntries(SUBMISSION_KEYS.map((key) => [key, coffee[key] ?? null]))),
    roaster: { id: String(current.roaster_id), ...(roaster === undefined ? {} : { name: roaster.name }) },
    origins: origins.map(part),
    packages: packages.map(part),
  };
}

/** PUT /v1/admin/coffees/{id}: every field at once, If-Match. */
export async function editCoffee(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const coffee = await readJson(c, coffeeSubmissionSchema);
  if (coffee.id !== id) throw badRequest(['id']);
  const now = deps.nowMs();
  const db = c.get('db');
  const [rows, origins, packages, roasters, taken] = (await db.batch([
    { sql: CATALOG_QUERIES.coffeeById, params: [id] },
    ...partReads(id),
    ...lookups(coffee),
  ])) as unknown as [CoffeeRow[], Record<string, unknown>[], Record<string, unknown>[], RoasterRow[], TakenRow[]];
  const current = rows[0];
  if (current === undefined) throw notFound();
  if (!EDITABLE.includes(current.status)) throw new AdminError(409, 'wrong_status', { status: current.status });
  if (current.updated_at !== expected) throw conflict({ updatedAt: current.updated_at });
  const resolved = resolve(coffee, roasters, taken, [id], () => newUuidV7(now));
  const old = await db.first<RoasterRow & Record<string, unknown>>({ sql: CATALOG_QUERIES.roasterById, params: [current.roaster_id] });
  const before = asSubmission(current, origins, packages, old ?? undefined);
  await write(c, [
    ...replaceWrites(id, coffee, resolved, current, expected, now, [id]),
    ...tail(c, now, {
      audits: [{ action: 'coffee_edit', coffee: id, roaster: resolved.roaster.id, before, after: coffee }],
      events: [{ type: 'coffee_edited', coffee: id }],
      catalogChanged: true,
    }),
  ]);
  return c.json({ id, status: current.status, updatedAt: now });
}

// ---------------------------------------------------------------- state changes

type Change = 'approve' | 'reject' | 'delete' | 'restore';

const CHANGES: Record<Change, { from: readonly Status[]; to: Status; event: EventType }> = {
  approve: { from: ['pending'], to: 'approved', event: 'coffee_approved' },
  reject: { from: ['pending'], to: 'rejected', event: 'coffee_rejected' },
  delete: { from: ['pending', 'approved', 'rejected'], to: 'deleted', event: 'coffee_deleted' },
  // Back into the catalog; its codes come back if nobody took them meanwhile.
  restore: { from: ['deleted', 'rejected'], to: 'approved', event: 'coffee_restored' },
};

/** {uid: how many of these coffees they sent}; coffees with no author count for nobody. */
function authorsOf(rows: readonly Pick<BriefRow, 'created_by'>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) if (row.created_by !== null) counts[row.created_by] = (counts[row.created_by] ?? 0) + 1;
  return counts;
}

const rejectSchema = z
  .strictObject({ reason: z.enum(REJECT_CODES), note: z.string().trim().min(1).max(REJECT_NOTE_MAX).optional() })
  .refine((body) => body.reason !== 'other' || body.note !== undefined, { path: ['note'] });

type Rejection = z.output<typeof rejectSchema>;

async function changeStatus(c: AdminCtx, deps: AdminDeps, change: Change, ids: string[], expected: number | null, rejection?: Rejection) {
  const rule = CHANGES[change];
  const now = deps.nowMs();
  const db = c.get('db');
  const reads: Query[] = [{ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify(ids)] }];
  if (change === 'restore') reads.push({ sql: INTERNAL_QUERIES.packagesOf, params: [JSON.stringify(ids)] });
  const [rows, packages] = (await db.batch(reads)) as unknown as [BriefRow[], { coffee_id: string; barcode: string | null }[] | undefined];

  const missing = ids.filter((id) => !rows.some((row) => row.id === id));
  if (missing.length > 0) {
    if (expected !== null) throw notFound();
    throw new AdminError(409, 'wrong_status', { missing });
  }
  const wrong = rows.filter((row) => !rule.from.includes(row.status));
  if (wrong.length > 0) throw new AdminError(409, 'wrong_status', { coffees: wrong.map((row) => ({ id: row.id, status: row.status })) });
  if (expected !== null && rows[0]?.updated_at !== expected) throw conflict({ updatedAt: rows[0]?.updated_at });

  if (change === 'restore') await refuseTwins(c, rows.map((row) => ({ id: row.id, name: row.name, dedupeKey: row.dedupe_key })));

  const admin = c.get('token').uid;
  const json = JSON.stringify(ids);
  const pending = authorsOf(rows.filter((row) => row.status === 'pending'));
  const stats: Record<string, number> = { [STAT_KEYS.coffees(rule.to)]: rows.length };
  for (const row of rows) stats[STAT_KEYS.coffees(row.status)] = (stats[STAT_KEYS.coffees(row.status)] ?? 0) - 1;

  const writes: Query[] = [
    ...guarded({ sql: ADMIN_WRITES.setStatus, params: [json, rule.to, admin, now, JSON.stringify(rule.from), expected] }, ids.length),
  ];
  if (Object.keys(pending).length > 0) writes.push({ sql: ADMIN_WRITES.releasePending, params: [JSON.stringify(pending), change === 'approve' ? 1 : 0] });
  if (rule.to === 'approved') {
    writes.push({ sql: ADMIN_WRITES.approveRoastersOf, params: [json, now] });
  }
  if (change === 'reject' || change === 'delete') writes.push({ sql: ADMIN_WRITES.deleteBarcodesOf, params: [json] });
  // Only one coffee is rejected at a time, and it may come without a reason.
  if (rejection !== undefined) writes.push({ sql: ADMIN_WRITES.setRejectReason, params: [ids[0] as string, rejection.reason, rejection.note ?? null] });
  if (change === 'restore') writes.push({ sql: ADMIN_WRITES.clearRejectReason, params: [json] });
  // Codes another coffee took meanwhile stay with it, and the panel is told.
  let barcodesTaken: string[] | undefined;
  if (change === 'restore') {
    /** Of two restored together with the same code, the first one gets it. */
    const holders = new Map<string, string>();
    const taken = new Set<string>();
    for (const id of ids) {
      for (const { coffee_id, barcode } of packages ?? []) {
        if (coffee_id !== id || barcode === null || !isCatalogBarcode(barcode)) continue;
        if (!holders.has(barcode)) holders.set(barcode, id);
        else if (holders.get(barcode) !== id) taken.add(barcode);
      }
    }
    if (holders.size > 0) {
      const owners = await db.all<{ barcode: string; coffee_id: string }>({ sql: ADMIN_QUERIES.barcodeOwners, params: [JSON.stringify([...holders.keys()])] });
      for (const owner of owners) if (owner.coffee_id !== holders.get(owner.barcode)) taken.add(owner.barcode);
      writes.push({ sql: ADMIN_WRITES.insertBarcodesIgnore, params: [JSON.stringify(Object.fromEntries(holders))] });
    }
    barcodesTaken = [...taken];
  }
  writes.push(
    ...tail(c, now, {
      audits: rows.map((row) => ({ action: `coffee_${change}`, coffee: row.id, roaster: row.roaster_id, before: { status: row.status }, after: { status: rule.to, ...rejection } })),
      events: rows.map((row) => ({ type: rule.event, coffee: row.id })),
      stats,
      catalogChanged: true,
    }),
  );
  await write(c, writes);
  return c.json({ ids, status: rule.to, updatedAt: now, ...(barcodesTaken === undefined ? {} : { barcodesTaken }) });
}

/** POST /v1/admin/coffees/{id}/approve · reject · delete · restore (If-Match). */
export function changeOne(change: Change) {
  return async (c: AdminCtx, deps: AdminDeps) => {
    const id = idParam(c);
    const expected = ifMatch(c);
    const rejection = change === 'reject' ? await readOptionalJson(c, rejectSchema) : undefined;
    return changeStatus(c, deps, change, [id], expected, rejection);
  };
}

const batchSchema = z.strictObject({ ids: z.array(uuidV7Schema).min(1).max(50) });

async function batchIds(c: AdminCtx): Promise<string[]> {
  const { ids } = await readJson(c, batchSchema);
  if (new Set(ids).size !== ids.length) throw badRequest(['ids']);
  return ids;
}

/** POST /v1/admin/coffees/approve-batch: a lot of "Upload several" (block 13); all still pending, or none. */
export async function approveBatch(c: AdminCtx, deps: AdminDeps) {
  return changeStatus(c, deps, 'approve', await batchIds(c), null);
}

/** POST /v1/admin/coffees/delete-batch: several coffees of Catalog at once (block A5); all, or none. */
export async function deleteBatch(c: AdminCtx, deps: AdminDeps) {
  return changeStatus(c, deps, 'delete', await batchIds(c), null);
}

/** POST /v1/admin/coffees/restore-batch: several deleted or rejected coffees back into the catalog; all, or none. */
export async function restoreBatch(c: AdminCtx, deps: AdminDeps) {
  return changeStatus(c, deps, 'restore', await batchIds(c), null);
}

/**
 * POST /v1/admin/coffees/{id}/erase (If-Match): a deleted coffee, for good.
 * As with a roaster, publication learns it from the audit row.
 */
export async function eraseCoffee(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const coffee = await c.get('db').first<BriefRow>({ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify([id])] });
  if (coffee === null) throw notFound();
  if (coffee.status !== 'deleted') throw new AdminError(409, 'wrong_status', { status: coffee.status });
  if (coffee.updated_at !== expected) throw conflict({ updatedAt: coffee.updated_at });
  const now = deps.nowMs();
  await write(c, [
    { sql: ADMIN_WRITES.uncountCoffeeReports, params: [id, now] },
    { sql: ADMIN_WRITES.uncountCoffeeSuggestions, params: [id, now] },
    { sql: ADMIN_WRITES.countMergedInto, params: [id, now] },
    { sql: ADMIN_WRITES.uncountMergedInto, params: [id, now] },
    { sql: ADMIN_WRITES.orphanMergedInto, params: [id, now] },
    { sql: ADMIN_WRITES.roasterCoffeeDelta, params: [coffee.roaster_id, -1, now] },
    ...guarded({ sql: ADMIN_WRITES.eraseCoffee, params: [id, expected] }),
    ...tail(c, now, {
      audits: [{ action: 'coffee_erase', coffee: id, roaster: coffee.roaster_id, before: { name: coffee.name } }],
      stats: { [STAT_KEYS.coffees('deleted')]: -1 },
      catalogChanged: true,
    }),
  ]);
  return c.json({ id, erased: true });
}

const batchEditSchema = batchSchema
  .extend({ discontinued: z.boolean().optional(), roaster: uuidV7Schema.optional() })
  .refine((body) => (body.discontinued === undefined) !== (body.roaster === undefined), { path: ['discontinued'] });

interface TwinRow {
  id: string;
  name: string;
  dedupe_key: string;
}

/**
 * 409 when one of these, in the catalog with this dedupe key, would be the
 * same coffee as another one that is there, or as another of them.
 */
async function refuseTwins(c: AdminCtx, coffees: readonly { id: string; name: string; dedupeKey: string }[]): Promise<void> {
  if (coffees.length === 0) return;
  const twins = await c.get('db').all<TwinRow>({ sql: ADMIN_QUERIES.importTwins, params: [JSON.stringify(coffees.map((coffee) => coffee.dedupeKey))] });
  const clash: { id: string; name: string } | undefined =
    twins.find((twin) => !coffees.some((coffee) => coffee.id === twin.id)) ??
    coffees.find((coffee, i) => coffees.findIndex((other) => other.dedupeKey === coffee.dedupeKey) !== i);
  if (clash !== undefined) throw new AdminError(409, 'duplicate', { existing: { id: clash.id, name: clash.name } });
}

/**
 * The writes that move coffees to another roaster, each with its name key and
 * dedupe key recomputed, and both roasters' counts. A coffee that would become
 * the same as another one stops everything, naming it.
 */
async function moveWrites(c: AdminCtx, rows: readonly BriefRow[], target: RoasterRow, now: number): Promise<Query[]> {
  const moved = rows.map((row) => {
    const nameKey = coffeeNameKey(row.name, target.name);
    if (nameKey === '') throw badRequest(['name']);
    return { id: row.id, nameKey, dedupeKey: dedupeKey(target.id, nameKey) };
  });
  // Only pending and approved coffees are kept unique.
  const live = new Set(rows.filter((row) => row.status === 'pending' || row.status === 'approved').map((row) => row.id));
  const name = new Map(rows.map((row) => [row.id, row.name]));
  await refuseTwins(c, moved.filter((m) => live.has(m.id)).map((m) => ({ ...m, name: name.get(m.id) as string })));
  const deltas: Record<string, number> = { [target.id]: rows.length };
  for (const row of rows) deltas[row.roaster_id] = (deltas[row.roaster_id] ?? 0) - 1;
  const approved = rows.filter((row) => row.status === 'approved').map((row) => row.id);
  return [
    ...guarded({ sql: ADMIN_WRITES.moveCoffeesToRoaster, params: [JSON.stringify(moved), target.id, now] }, rows.length),
    { sql: ADMIN_WRITES.roasterCoffeeDeltas, params: [JSON.stringify(deltas), now] },
    ...(approved.length === 0 ? [] : [{ sql: ADMIN_WRITES.approveRoastersOf, params: [JSON.stringify(approved), now] }]),
  ];
}

/** POST /v1/admin/coffees/batch-edit: discontinued or not, or another roaster, for several coffees (block A5). */
export async function batchEdit(c: AdminCtx, deps: AdminDeps) {
  const { ids, discontinued, roaster } = await readJson(c, batchEditSchema);
  if (new Set(ids).size !== ids.length) throw badRequest(['ids']);
  const now = deps.nowMs();
  const reads: Query[] = [{ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify(ids)] }];
  if (roaster !== undefined) reads.push({ sql: CATALOG_QUERIES.roasterById, params: [roaster] });
  const [rows, roasters] = (await c.get('db').batch(reads)) as unknown as [BriefRow[], RoasterRow[] | undefined];

  const missing = ids.filter((id) => !rows.some((row) => row.id === id));
  if (missing.length > 0) throw new AdminError(409, 'wrong_status', { missing });
  const merged = rows.filter((row) => row.status === 'merged');
  if (merged.length > 0) throw new AdminError(409, 'wrong_status', { coffees: merged.map((row) => ({ id: row.id, status: row.status })) });

  let changed: readonly BriefRow[] = rows;
  let writes: Query[];
  if (roaster !== undefined) {
    const target = roasters?.[0];
    if (target === undefined || target.status === 'merged') throw badRequest(['roaster']);
    changed = rows.filter((row) => row.roaster_id !== target.id);
    if (changed.length === 0) return c.json({ ids, updatedAt: now });
    writes = await moveWrites(c, changed, target, now);
  } else {
    writes = guarded({ sql: ADMIN_WRITES.setDiscontinued, params: [JSON.stringify(ids), bool(discontinued === true), now] }, ids.length);
  }
  await write(c, [
    ...writes,
    ...tail(c, now, {
      audits: changed.map((row) => ({
        action: 'coffee_batch_edit',
        coffee: row.id,
        roaster: roaster ?? row.roaster_id,
        before: roaster === undefined ? { discontinued: row.discontinued === 1 } : { roaster: row.roaster_id },
        after: roaster === undefined ? { discontinued } : { roaster },
      })),
      events: changed.map((row) => ({ type: 'coffee_edited' as const, coffee: row.id })),
      catalogChanged: true,
    }),
  ]);
  return c.json({ ids, updatedAt: now });
}

// ---------------------------------------------------------------- merge (block 6.4)

const mergeSchema = z.strictObject({
  into: uuidV7Schema,
  intoUpdatedAt: z.int().min(0),
  // The coffee that stays, field by field as the admin chose; without it, it stays as it is.
  coffee: coffeeSubmissionSchema.optional(),
  // Whose front photo stays when both have one; without it, the one of the coffee that stays.
  frontPhoto: z.enum(['into', 'from']).optional(),
});

/** The coffee that stays (`to`) takes a photo of the one that goes, in this order. */
function inheritPhotoWrites(from: string, to: string, side: Side): Query[] {
  return [
    { sql: side === 'front' ? ADMIN_WRITES.inheritFrontPhoto : ADMIN_WRITES.inheritBackPhoto, params: [from, to] },
    { sql: ADMIN_WRITES.deletePendingPhoto, params: [to, side] },
    { sql: ADMIN_WRITES.movePendingPhoto, params: [from, to, side] },
  ];
}

/**
 * POST /v1/admin/coffees/{id}/merge: this coffee (If-Match) becomes
 * `merged` into another (`intoUpdatedAt`), which may get the fields the
 * admin picked. Codes move to the one that stays, and so does a photo it
 * lacks or the admin picked; coffees merged into this one follow it (plan 4.9). One batch: both versions are checked in it.
 */
export async function mergeCoffee(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const body = await readJson(c, mergeSchema);
  if (body.into === id) throw badRequest(['into']);
  if (body.coffee !== undefined && body.coffee.id !== body.into) throw badRequest(['coffee.id']);
  const now = deps.nowMs();
  const reads: Query[] = [{ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify([id, body.into])] }];
  if (body.coffee !== undefined) {
    reads.push(...lookups(body.coffee), { sql: CATALOG_QUERIES.coffeeById, params: [body.into] }, ...partReads(body.into));
  }
  const [rows, roasters, taken, full, origins, packages] = (await c.get('db').batch(reads)) as unknown as [
    BriefRow[],
    RoasterRow[] | undefined,
    TakenRow[] | undefined,
    CoffeeRow[] | undefined,
    Record<string, unknown>[] | undefined,
    Record<string, unknown>[] | undefined,
  ];
  const source = rows.find((row) => row.id === id);
  const target = rows.find((row) => row.id === body.into);
  if (source === undefined) throw notFound();
  if (target === undefined) throw badRequest(['into']);
  for (const row of [source, target]) {
    if (row.status !== 'pending' && row.status !== 'approved') throw new AdminError(409, 'wrong_status', { id: row.id, status: row.status });
  }
  if (source.updated_at !== expected) throw conflict({ updatedAt: source.updated_at });
  if (target.updated_at !== body.intoUpdatedAt) throw conflict({ into: true, updatedAt: target.updated_at });

  if (body.frontPhoto === 'from' && source.has_front_photo !== 1) throw badRequest(['frontPhoto']);

  const admin = c.get('token').uid;
  const writes: Query[] = [...guarded({ sql: ADMIN_WRITES.mergeCoffee, params: [id, body.into, admin, now, expected] })];
  const audits: AuditEntry[] = [{ action: 'coffee_merge', coffee: id, roaster: source.roaster_id, before: { status: source.status }, after: { into: body.into } }];
  if (body.coffee !== undefined) {
    const resolved = resolve(body.coffee, roasters ?? [], taken ?? [], [id, body.into], () => newUuidV7(now));
    writes.push(...replaceWrites(body.into, body.coffee, resolved, target, body.intoUpdatedAt, now, [id, body.into]));
    const old = await c.get('db').first<RoasterRow & Record<string, unknown>>({ sql: CATALOG_QUERIES.roasterById, params: [target.roaster_id] });
    const before = asSubmission(full?.[0] ?? {}, origins ?? [], packages ?? [], old ?? undefined);
    audits.push({ action: 'coffee_edit', coffee: body.into, roaster: resolved.roaster.id, before, after: body.coffee });
  } else {
    writes.push(
      ...guarded({ sql: ADMIN_WRITES.touchCoffee, params: [body.into, now, body.intoUpdatedAt] }),
      { sql: ADMIN_WRITES.moveBarcodes, params: [id, body.into] },
    );
  }
  // The back photo is only for the admins: nobody is asked, the one that stays keeps its own.
  if (source.has_front_photo === 1 && (target.has_front_photo !== 1 || body.frontPhoto === 'from')) writes.push(...inheritPhotoWrites(id, body.into, 'front'));
  if (source.has_back_photo === 1 && target.has_back_photo !== 1) writes.push(...inheritPhotoWrites(id, body.into, 'back'));
  writes.push(
    { sql: ADMIN_WRITES.repointMergedCoffees, params: [id, body.into, now] },
    { sql: ADMIN_WRITES.roasterCoffeeDelta, params: [source.roaster_id, -1, now] },
  );
  const released = authorsOf(source.status === 'pending' ? [source] : []);
  if (Object.keys(released).length > 0) writes.push({ sql: ADMIN_WRITES.releasePending, params: [JSON.stringify(released), 0] });
  writes.push(
    ...tail(c, now, {
      audits,
      events: [{ type: 'coffee_merged', coffee: id }],
      stats: { [STAT_KEYS.coffees(source.status)]: -1, [STAT_KEYS.coffees('merged')]: 1 },
      catalogChanged: true,
    }),
  );
  await write(c, writes);
  return c.json({ id, status: 'merged', mergedInto: body.into, updatedAt: now });
}

// ---------------------------------------------------------------- photos

/** PUT /v1/admin/coffees/{id}/photos/{side}: replace a photo (a WebP ≤ 120 KB and ≤ 1200 px), If-Match. */
export async function putPhoto(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const side = sideParam(c);
  const expected = ifMatch(c);
  if (!/^image\/webp\b/i.test(c.req.header('Content-Type') ?? '')) throw new AdminError(415, 'send_webp');
  const bytes = await readBytes(c);
  const info = readWebpInfo(bytes);
  if (info === null) throw badRequest(['photo']);
  if (info.width > PHOTO_MAX_SIDE || info.height > PHOTO_MAX_SIDE) throw badRequest(['photo']);
  const now = deps.nowMs();
  await write(c, [
    ...guarded({ sql: ADMIN_WRITES.markPhoto, params: [id, side, now, expected] }),
    { sql: ADMIN_WRITES.putPendingPhoto, params: [id, side, bytes] },
    ...tail(c, now, { audits: [{ action: 'coffee_photo', coffee: id, after: { side, bytes: bytes.byteLength } }], catalogChanged: true }),
  ]);
  return c.json({ id, side, updatedAt: now });
}

/**
 * DELETE /v1/admin/coffees/{id}/photos/{side}: remove a photo of a pending or
 * approved coffee, If-Match. The published one goes with the next publication.
 */
export async function deletePhoto(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const side = sideParam(c);
  const expected = ifMatch(c);
  const now = deps.nowMs();
  await write(c, [
    ...guarded({ sql: ADMIN_WRITES.unmarkPhoto, params: [id, side, now, expected] }),
    { sql: ADMIN_WRITES.deletePendingPhoto, params: [id, side] },
    ...tail(c, now, { audits: [{ action: 'coffee_photo_delete', coffee: id, after: { side } }], catalogChanged: true }),
  ]);
  return c.json({ id, side, updatedAt: now });
}
