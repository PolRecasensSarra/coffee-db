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
  coffeeNameKey,
  coffeeSubmissionSchema,
  componentsKey,
  dedupeKey,
  findSimilar,
  isCatalogBarcode,
  newUuidV7,
  normalizeText,
  readWebpInfo,
  roasterNameKey,
  uuidV7Schema,
  type CoffeeSubmission,
} from '@coffee-db/core-ts';
import { ADMIN_QUERIES, ADMIN_WRITES, CATALOG_QUERIES, CATALOG_WRITES, STAT_KEYS, type Query } from '@coffee-db/db';
import { z } from 'zod';
import type { AdminDeps } from '../handler.ts';
import { AdminError, badRequest, conflict, idParam, ifMatch, notFound, readBytes, readJson, readQuery, type AdminCtx } from '../http.ts';
import { guarded, tail, view, write, type AuditEntry, type EventType } from './common.ts';

const STATUSES = ['pending', 'approved', 'rejected', 'merged', 'deleted'] as const;
type Status = (typeof STATUSES)[number];
type Side = 'front' | 'back';

interface CoffeeRow extends Record<string, unknown> {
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
  roaster_status: string;
}
interface RoasterRow {
  id: string;
  name: string;
  status: string;
  merged_into: string | null;
}
interface TakenRow {
  barcode: string;
  coffee_id: string;
  name: string;
  status: string;
}

// ---------------------------------------------------------------- reads

const queueSchema = z.strictObject({ cursor: z.string().max(80).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

/** GET /v1/admin/queue: pending coffees, oldest first, with the counters of the panel. */
export async function getQueue(c: AdminCtx, deps: AdminDeps) {
  const query = readQuery(c, queueSchema);
  let after: [number, string] = [-1, ''];
  if (query.cursor !== undefined && query.cursor !== '') {
    const match = /^(\d{1,15})_([0-9a-f-]{36})$/.exec(query.cursor);
    if (match === null) throw badRequest(['cursor']);
    after = [Number(match[1]), match[2] as string];
  }
  const limit = query.limit ?? 20;
  const [items, coffees, roasters, reports] = (await c.get('db').batch([
    { sql: ADMIN_QUERIES.pendingPage, params: [after[0], after[1], limit] },
    { sql: ADMIN_QUERIES.statsRange, params: ['coffees.', 'coffees/'] },
    { sql: CATALOG_QUERIES.stat, params: [STAT_KEYS.roastersPending] },
    { sql: CATALOG_QUERIES.stat, params: [STAT_KEYS.reportsOpen] },
  ])) as unknown as [Record<string, unknown>[], { key: string; value: number }[], { value: number }[], { value: number }[]];
  const last = items.at(-1);
  return c.json({
    items: items.map((r) => view(r)),
    cursor: last === undefined ? null : `${String(last.created_at)}_${String(last.id)}`,
    more: items.length === limit,
    counts: {
      ...Object.fromEntries(coffees.map((row) => [row.key.slice('coffees.'.length), row.value])),
      roastersPending: roasters[0]?.value ?? 0,
      reportsOpen: reports[0]?.value ?? 0,
    },
    now: deps.nowMs(),
  });
}

const listSchema = z.strictObject({
  status: z.enum(STATUSES),
  q: z.string().max(120).optional(),
  /** Only this roaster's coffees, A to Z by name (its page in the panel). */
  roaster: uuidV7Schema.optional(),
  cursor: z.string().max(200).optional(),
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

/** "key|id" after the last row of a page sorted by name. */
function nameCursor(raw: string | undefined): [string, string] {
  if (raw === undefined || raw === '') return ['', ''];
  const cut = raw.lastIndexOf('|');
  if (cut < 0) throw badRequest(['cursor']);
  return [raw.slice(0, cut), raw.slice(cut + 1)];
}

/** The number a count query gives (only asked for on the first page of a list). */
async function countOf(db: { all: <T>(query: Query) => Promise<T[]> }, sql: string, params: readonly (string | number)[]): Promise<number> {
  const rows = await db.all<{ n: number }>({ sql, params });
  return Number(rows[0]?.n ?? 0);
}

/**
 * GET /v1/admin/coffees?status=&q=&roaster=&cursor=: any state, by text anywhere
 * in the name (and roaster), every coffee of one roaster A to Z, or newest change first.
 */
export async function listCoffees(c: AdminCtx) {
  const query = readQuery(c, listSchema);
  const limit = query.limit ?? 50;
  const db = c.get('db');
  if (query.roaster !== undefined) {
    const text = query.q === undefined ? '' : searchKey(normalizeText(query.q));
    const after = nameCursor(query.cursor);
    const rows = await db.all<{ id: string; name_key: string } & Record<string, unknown>>({
      sql: ADMIN_QUERIES.coffeesOfRoasterByNameText,
      params: [query.roaster, query.status, text, after[0], after[1], limit],
    });
    const last = rows.at(-1);
    const total = after[1] === '' ? await countOf(db, ADMIN_QUERIES.countOfRoasterByNameText, [query.roaster, query.status, text]) : undefined;
    return c.json({ items: rows.map((r) => view(r)), cursor: last === undefined ? null : `${last.name_key}|${last.id}`, more: rows.length === limit, ...(total === undefined ? {} : { total }) });
  }
  if (query.q !== undefined && query.q.trim() !== '') {
    const typed = normalizeText(query.q);
    if (typed === '') throw badRequest(['q']);
    // The cursor says which way of searching found the first page: "key|id" (the
    // name as typed), "1:key|id" (with "café de", weights and forms dropped) or
    // "2:key|id" (inside the roaster named at the start or end). Keys never hold ':'.
    let mode: number | undefined;
    let after: [string, string] = ['', ''];
    if (query.cursor !== undefined && query.cursor !== '') {
      const tagged = /^([12]):/.exec(query.cursor);
      mode = tagged === null ? 0 : Number(tagged[1]);
      const raw = tagged === null ? query.cursor : query.cursor.slice(2);
      const cut = raw.lastIndexOf('|');
      if (cut < 0) throw badRequest(['cursor']);
      after = [raw.slice(0, cut), raw.slice(cut + 1)];
    }
    const own = searchKey(typed);
    const byName = (text: string) =>
      db.all<{ id: string; name_key: string } & Record<string, unknown>>({
        sql: ADMIN_QUERIES.coffeesByNameText,
        params: [query.status, text, text, after[0], after[1], limit],
      });
    /** Block 22: what was found before is found the same way; the other ways only run when it finds nothing. */
    let inRoaster: { roaster: string; text: string } | undefined;
    const stages: (() => Promise<({ id: string; name_key: string } & Record<string, unknown>)[]>)[] = [
      () => byName(typed),
      () => (own === '' || own === typed ? Promise.resolve([]) : byName(own)),
      async () => {
        const candidates = roasterCandidates(typed.split(' '));
        const roasters = await db.all<{ id: string; name_key: string }>({
          sql: ADMIN_QUERIES.importRoasters,
          params: [JSON.stringify([...new Set(candidates.map((c) => c.key))])],
        });
        const hit = candidates.flatMap((c) => {
          const roaster = roasters.find((r) => r.name_key === c.key);
          return roaster === undefined ? [] : [{ roaster: roaster.id, text: searchKey(c.rest) }];
        })[0];
        if (hit === undefined) return [];
        inRoaster = hit;
        return db.all<{ id: string; name_key: string } & Record<string, unknown>>({
          sql: ADMIN_QUERIES.coffeesOfRoasterByNameText,
          params: [hit.roaster, query.status, hit.text, after[0], after[1], limit],
        });
      },
    ];
    let rows: ({ id: string; name_key: string } & Record<string, unknown>)[] = [];
    let used = mode ?? 0;
    if (mode === undefined) {
      for (const [index, stage] of stages.entries()) {
        used = index;
        rows = await stage();
        if (rows.length > 0) break;
      }
    } else rows = await (stages[mode] as () => Promise<typeof rows>)();
    const last = rows.at(-1);
    const tag = used === 0 ? '' : `${String(used)}:`;
    let total: number | undefined;
    if (after[1] === '') {
      if (used === 0) total = await countOf(db, ADMIN_QUERIES.countByNameText, [query.status, typed, typed]);
      else if (used === 1) total = await countOf(db, ADMIN_QUERIES.countByNameText, [query.status, own, own]);
      else if (inRoaster !== undefined) total = await countOf(db, ADMIN_QUERIES.countOfRoasterByNameText, [inRoaster.roaster, query.status, inRoaster.text]);
      else total = 0;
    }
    return c.json({ items: rows.map((r) => view(r)), cursor: last === undefined ? null : `${tag}${last.name_key}|${last.id}`, more: rows.length === limit, ...(total === undefined ? {} : { total }) });
  }
  let before: [number, string] = [Number.MAX_SAFE_INTEGER, ''];
  if (query.cursor !== undefined && query.cursor !== '') {
    const match = /^(\d{1,15})_([0-9a-f-]{36})$/.exec(query.cursor);
    if (match === null) throw badRequest(['cursor']);
    before = [Number(match[1]), match[2] as string];
  }
  const rows = await db.all<{ id: string; updated_at: number } & Record<string, unknown>>({
    sql: ADMIN_QUERIES.coffeesByStatus,
    params: [query.status, before[0], before[1], limit],
  });
  const last = rows.at(-1);
  const total = query.cursor === undefined || query.cursor === '' ? await countOf(db, ADMIN_QUERIES.countByStatus, [query.status]) : undefined;
  return c.json({ items: rows.map((r) => view(r)), cursor: last === undefined ? null : `${last.updated_at}_${last.id}`, more: rows.length === limit, ...(total === undefined ? {} : { total }) });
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

/** GET /v1/admin/coffees/{id}: the whole card and its similar coffees, recomputed now. */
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
  const [roasters, candidates] = (await db.batch([
    { sql: CATALOG_QUERIES.roasterById, params: [coffee.roaster_id] },
    { sql: CATALOG_QUERIES.sameRoasterCandidates, params: [coffee.roaster_id] },
  ])) as unknown as [Record<string, unknown>[], { id: string; name: string; name_key: string; status: string; components: string | null }[]];
  const components = componentsKey(origins.map((o) => ({ countryCode: String(o.country_code), process: (o.process as string | null) ?? null })));
  const others = candidates.filter((row) => row.id !== id);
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

/** name … dedupe_key, in the order of insertApprovedCoffee and updateCoffee. */
function fieldParams(coffee: CoffeeSubmission, roasterId: string, nameKey: string) {
  return [
    coffee.name,
    roasterId,
    coffee.description ?? null,
    coffee.productUrl ?? null,
    coffee.edition ?? null,
    bool(coffee.limitedEdition),
    bool(coffee.discontinued),
    coffee.composition,
    coffee.importer ?? null,
    coffee.roastLevel ?? null,
    JSON.stringify(coffee.bestFor),
    coffee.species ?? null,
    coffee.arabicaPercent ?? null,
    bool(coffee.isDecaf),
    coffee.decafMethod ?? null,
    bool(coffee.isSpecialty),
    coffee.scaScore ?? null,
    JSON.stringify(coffee.roasterNotes),
    JSON.stringify(coffee.certifications),
    nameKey,
    dedupeKey(roasterId, nameKey),
  ];
}

interface Resolved {
  roaster: { id: string; name: string; isNew: boolean };
  nameKey: string;
  barcodes: string[];
}

/** The roaster lookup and the barcodes check every create/edit needs, as reads for one batch. */
function lookups(coffee: CoffeeSubmission): Query[] {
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

function resolve(coffee: CoffeeSubmission, roasters: RoasterRow[], taken: TakenRow[], own: readonly string[], newId: () => string): Resolved {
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
    { sql: ADMIN_WRITES.insertApprovedCoffee, params: [coffee.id, ...fieldParams(coffee, resolved.roaster.id, resolved.nameKey), c.get('token').uid, now, via] },
    ...partsOf(coffee.id, coffee, resolved.barcodes),
    ...tail(c, now, {
      audits: [{ action, coffee: coffee.id, roaster: resolved.roaster.id, after: coffee }],
      events: [{ type: 'coffee_created', coffee: coffee.id }],
      stats: { [STAT_KEYS.coffees('approved')]: 1 },
      catalogChanged: true,
    }),
  ]);
  return c.json({ id: coffee.id, status: 'approved', updatedAt: now }, 201);
}

const EDITABLE: readonly Status[] = ['pending', 'approved', 'rejected', 'deleted'];
/** States that keep their codes in `barcodes` (rejecting frees them; merging moves them). */
const KEEPS_BARCODES: readonly Status[] = ['pending', 'approved', 'deleted'];

/** The writes that replace a coffee's fields and parts (edit, and the target of a merge). */
function replaceWrites(id: string, coffee: CoffeeSubmission, resolved: Resolved, current: { roaster_id: string; status: Status }, expected: number, now: number, freeBarcodesOf: string[]): Query[] {
  const writes: Query[] = [
    ...newRoasterWrites(resolved, now),
    ...guarded({ sql: ADMIN_WRITES.updateCoffee, params: [id, ...fieldParams(coffee, resolved.roaster.id, resolved.nameKey), now, expected] }),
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
  }
  return writes;
}

/** PUT /v1/admin/coffees/{id}: every field at once, If-Match. */
export async function editCoffee(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const coffee = await readJson(c, coffeeSubmissionSchema);
  if (coffee.id !== id) throw badRequest(['id']);
  const now = deps.nowMs();
  const [rows, roasters, taken] = (await c.get('db').batch([{ sql: CATALOG_QUERIES.coffeeById, params: [id] }, ...lookups(coffee)])) as unknown as [
    CoffeeRow[],
    RoasterRow[],
    TakenRow[],
  ];
  const current = rows[0];
  if (current === undefined) throw notFound();
  if (!EDITABLE.includes(current.status)) throw new AdminError(409, 'wrong_status', { status: current.status });
  if (current.updated_at !== expected) throw conflict({ updatedAt: current.updated_at });
  const resolved = resolve(coffee, roasters, taken, [id], () => newUuidV7(now));
  await write(c, [
    ...replaceWrites(id, coffee, resolved, current, expected, now, [id]),
    ...tail(c, now, {
      audits: [{ action: 'coffee_edit', coffee: id, roaster: resolved.roaster.id, before: current, after: coffee }],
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

async function changeStatus(c: AdminCtx, deps: AdminDeps, change: Change, ids: string[], expected: number | null) {
  const rule = CHANGES[change];
  const now = deps.nowMs();
  const db = c.get('db');
  const reads: Query[] = [{ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify(ids)] }];
  if (change === 'restore') reads.push({ sql: CATALOG_QUERIES.coffeePackages, params: [ids[0] as string] });
  const [rows, packages] = (await db.batch(reads)) as unknown as [BriefRow[], { barcode: string | null }[] | undefined];

  const missing = ids.filter((id) => !rows.some((row) => row.id === id));
  if (missing.length > 0) {
    if (expected !== null) throw notFound();
    throw new AdminError(409, 'wrong_status', { missing });
  }
  const wrong = rows.filter((row) => !rule.from.includes(row.status));
  if (wrong.length > 0) throw new AdminError(409, 'wrong_status', { coffees: wrong.map((row) => ({ id: row.id, status: row.status })) });
  if (expected !== null && rows[0]?.updated_at !== expected) throw conflict({ updatedAt: rows[0]?.updated_at });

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
    const roasters = new Set(rows.filter((row) => row.roaster_status === 'pending').map((row) => row.roaster_id));
    stats[STAT_KEYS.roastersPending] = -roasters.size;
    writes.push({ sql: ADMIN_WRITES.approveRoastersOf, params: [json, now] });
  }
  if (change === 'reject') writes.push({ sql: ADMIN_WRITES.deleteBarcodesOf, params: [json] });
  // Codes another coffee took meanwhile stay with it, and the panel is told.
  let barcodesTaken: string[] | undefined;
  if (change === 'restore') {
    const id = ids[0] as string;
    const codes = [...new Set((packages ?? []).flatMap((p) => (p.barcode !== null && isCatalogBarcode(p.barcode) ? [p.barcode] : [])))];
    barcodesTaken = [];
    if (codes.length > 0) {
      const owners = await db.all<{ barcode: string; coffee_id: string }>({ sql: ADMIN_QUERIES.barcodeOwners, params: [JSON.stringify(codes)] });
      barcodesTaken = owners.filter((owner) => owner.coffee_id !== id).map((owner) => owner.barcode);
      writes.push({ sql: ADMIN_WRITES.insertBarcodesIgnore, params: [id, JSON.stringify(codes)] });
    }
  }
  writes.push(
    ...tail(c, now, {
      audits: rows.map((row) => ({ action: `coffee_${change}`, coffee: row.id, roaster: row.roaster_id, before: { status: row.status }, after: { status: rule.to } })),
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
  return (c: AdminCtx, deps: AdminDeps) => changeStatus(c, deps, change, [idParam(c)], ifMatch(c));
}

const batchSchema = z.strictObject({ ids: z.array(uuidV7Schema).min(1).max(50) });

/** POST /v1/admin/coffees/approve-batch: a lot of "Upload several" (block 13); all still pending, or none. */
export async function approveBatch(c: AdminCtx, deps: AdminDeps) {
  const { ids } = await readJson(c, batchSchema);
  if (new Set(ids).size !== ids.length) throw badRequest(['ids']);
  return changeStatus(c, deps, 'approve', ids, null);
}

// ---------------------------------------------------------------- merge (block 6.4)

const mergeSchema = z.strictObject({
  into: uuidV7Schema,
  intoUpdatedAt: z.int().min(0),
  // The coffee that stays, field by field as the admin chose; without it, it stays as it is.
  coffee: coffeeSubmissionSchema.optional(),
});

/**
 * POST /v1/admin/coffees/{id}/merge: this coffee (If-Match) becomes
 * `merged` into another (`intoUpdatedAt`), which may get the fields the
 * admin picked. Codes move to the one that stays; coffees merged into this
 * one follow it (plan 4.9). One batch: both versions are checked in it.
 */
export async function mergeCoffee(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const body = await readJson(c, mergeSchema);
  if (body.into === id) throw badRequest(['into']);
  if (body.coffee !== undefined && body.coffee.id !== body.into) throw badRequest(['coffee.id']);
  const now = deps.nowMs();
  const reads: Query[] = [{ sql: ADMIN_QUERIES.coffeesByIds, params: [JSON.stringify([id, body.into])] }];
  if (body.coffee !== undefined) reads.push(...lookups(body.coffee));
  const [rows, roasters, taken] = (await c.get('db').batch(reads)) as unknown as [BriefRow[], RoasterRow[] | undefined, TakenRow[] | undefined];
  const source = rows.find((row) => row.id === id);
  const target = rows.find((row) => row.id === body.into);
  if (source === undefined) throw notFound();
  if (target === undefined) throw badRequest(['into']);
  for (const row of [source, target]) {
    if (row.status !== 'pending' && row.status !== 'approved') throw new AdminError(409, 'wrong_status', { id: row.id, status: row.status });
  }
  if (source.updated_at !== expected) throw conflict({ updatedAt: source.updated_at });
  if (target.updated_at !== body.intoUpdatedAt) throw conflict({ into: true, updatedAt: target.updated_at });

  const admin = c.get('token').uid;
  const writes: Query[] = [...guarded({ sql: ADMIN_WRITES.mergeCoffee, params: [id, body.into, admin, now, expected] })];
  const audits: AuditEntry[] = [{ action: 'coffee_merge', coffee: id, roaster: source.roaster_id, before: { status: source.status }, after: { into: body.into } }];
  if (body.coffee !== undefined) {
    const resolved = resolve(body.coffee, roasters ?? [], taken ?? [], [id, body.into], () => newUuidV7(now));
    writes.push(...replaceWrites(body.into, body.coffee, resolved, target, body.intoUpdatedAt, now, [id, body.into]));
    audits.push({ action: 'coffee_edit', coffee: body.into, roaster: resolved.roaster.id, before: target, after: body.coffee });
  } else {
    writes.push(
      ...guarded({ sql: ADMIN_WRITES.touchCoffee, params: [body.into, now, body.intoUpdatedAt] }),
      { sql: ADMIN_WRITES.moveBarcodes, params: [id, body.into] },
    );
  }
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
