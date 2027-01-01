/**
 * `/v1/internal/*` (block 5.7): only the GitHub Actions of this repository,
 * each route for its own workflow (GitHub OIDC, never a stored key).
 * Every one is repeatable: a workflow that fails halfway runs again.
 */
import { uuidV7Schema, newUuidV7 } from '@coffee-db/core-ts';
import {
  ADMIN_WRITES,
  ALERT_CODES,
  CATALOG_WRITES,
  EXPORT_TABLES,
  INTERNAL_QUERIES,
  INTERNAL_WRITES,
  JOBS_QUERIES,
  JOBS_WRITES,
  LIBRARY_DELETE_MANY,
  PHOTOS_DELETE_MANY,
  PHOTO_DELETE_CHUNK,
  PHOTO_DELETE_ROUNDS,
  LIBRARY_SQL,
  POPULAR_MAX,
  POPULAR_MIN_USERS,
  createDb,
  readMeta,
  utcDayKey,
  type Query,
} from '@coffee-db/db';
import { z } from 'zod';
import type { ApiDeps } from '../app.ts';
import { ApiError, invalid } from '../errors.ts';
import { readJson, readQuery, type Ctx } from '../pipeline.ts';

/**
 * GET /v1/internal/ping: proves the whole circuit (OIDC token, Worker, both
 * D1 bindings and their migrations). Two primary-key reads, 2 rows.
 */
export async function ping(c: Ctx) {
  const [catalog, library] = await Promise.all([
    readMeta(c.get('db'), 'database'),
    readMeta(createDb(c.env.LIBRARY, { maxQueries: 1 }), 'database'),
  ]);
  return c.json({ ok: true, env: c.env.ENV, catalog: catalog?.value ?? null, library: library?.value ?? null });
}

/** `<updated_at>_<id>`; empty = from the start. */
const POSITION = /^(\d{1,15})_([0-9a-f-]{36})$/;

function position(raw: string | undefined): [number, string] {
  if (raw === undefined || raw === '') return [-1, ''];
  const match = POSITION.exec(raw);
  if (match === null) throw invalid('Check these fields: cursor.');
  return [Number(match[1]), match[2] as string];
}

const changesSchema = z.strictObject({
  kind: z.enum(['coffees', 'roasters']),
  cursor: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  /** Only changes before this moment (`updated_at < until`). */
  until: z.coerce.number().int().min(0).optional(),
});

type Row = Record<string, unknown> & { id: string; updated_at: number };

/**
 * GET /v1/internal/changes?kind=coffees|roasters&cursor=&until=: what changed
 * after the cursor (any state: the workflow drops what is not published),
 * oldest first; coffees come with their origins, packages and barcodes.
 */
export async function changes(c: Ctx) {
  const query = readQuery(c, changesSchema);
  const after = position(query.cursor);
  const limit = query.limit ?? 200;
  const db = c.get('db');
  const sql = query.kind === 'coffees' ? INTERNAL_QUERIES.changedCoffees : INTERNAL_QUERIES.changedRoasters;
  const rows = await db.all<Row>({ sql, params: [after[0], after[1], query.until ?? Number.MAX_SAFE_INTEGER, limit] });
  const last = rows.at(-1);
  const page = { cursor: last === undefined ? (query.cursor ?? '') : `${last.updated_at}_${last.id}`, more: rows.length === limit };
  if (query.kind === 'roasters' || rows.length === 0) return c.json({ items: rows, ...page });

  const ids = JSON.stringify(rows.map((row) => row.id));
  const [origins, packages, barcodes] = (await db.batch([
    { sql: INTERNAL_QUERIES.originsOf, params: [ids] },
    { sql: INTERNAL_QUERIES.packagesOf, params: [ids] },
    { sql: INTERNAL_QUERIES.barcodesOf, params: [ids] },
  ])) as unknown as [{ coffee_id: string }[], { coffee_id: string }[], { coffee_id: string; barcode: string }[]];
  const of = <T extends { coffee_id: string }>(list: T[], id: string) => list.filter((item) => item.coffee_id === id);
  return c.json({
    items: rows.map((row) => ({
      ...row,
      origins: of(origins, row.id),
      packages: of(packages, row.id),
      barcodes: of(barcodes, row.id).map((b) => b.barcode),
    })),
    ...page,
  });
}

const photosSchema = z.strictObject({ ids: z.string().max(400) });

function base64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = '';
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(text);
}

/** GET /v1/internal/photos?ids=a,b: pending photos of up to 10 coffees, as base64, to re-encode. */
export async function photos(c: Ctx) {
  const { ids } = readQuery(c, photosSchema);
  const list = ids.split(',');
  if (list.length > 10 || list.some((id) => !uuidV7Schema.safeParse(id).success)) throw invalid('Check these fields: ids.');
  const rows = await c.get('db').all<{ coffee_id: string; side: string; webp: ArrayBuffer }>({
    sql: INTERNAL_QUERIES.pendingPhotosOf,
    params: [JSON.stringify(list)],
  });
  return c.json({ items: rows.map((row) => ({ id: row.coffee_id, side: row.side, webp: base64(row.webp) })) });
}

const positionSchema = z.union([z.literal(''), z.string().regex(POSITION)]);
const completeSchema = z.strictObject({
  /** The catalog version just deployed (block 4.6); always growing. */
  version: z.int().min(1),
  /** When the workflow started: a "Publish now" asked before it is done. */
  startedAt: z.int().min(0),
  /** Changes before this moment are published: it becomes `last_publish_at`. */
  until: z.int().min(0),
  cursor: z.strictObject({ coffees: positionSchema, roasters: positionSchema }),
  slugs: z.array(z.strictObject({ id: uuidV7Schema, slug: z.string().regex(/^[a-z0-9-]{1,200}$/) })).max(2000),
  photos: z.array(z.strictObject({ id: uuidV7Schema, side: z.enum(['front', 'back']) })).max(2000),
});

/**
 * POST /v1/internal/publish/complete: only after the deploy went well
 * (block 7.2). One batch: slugs, published photos out, cursor, version and
 * time forward, all repeatable. The same version again is accepted (a run
 * that changes nothing published still moves the cursor); an older one is not.
 */
export async function publishComplete(c: Ctx, deps: ApiDeps) {
  const body = await readJson(c, completeSchema);
  const db = c.get('db');
  const current = Number((await db.first<{ value: string }>({ sql: INTERNAL_QUERIES.metaByKey, params: ['catalog_version'] }))?.value ?? '0');
  if (body.version < current) throw new ApiError(409, 'conflict', 'That version is older than the published one.', { version: current });
  const now = deps.now();
  const writes: Query[] = [];
  if (body.slugs.length > 0) writes.push({ sql: INTERNAL_WRITES.setSlugs, params: [JSON.stringify(body.slugs)] });
  if (body.photos.length > 0) writes.push({ sql: INTERNAL_WRITES.deletePublishedPhotos, params: [JSON.stringify(body.photos)] });
  writes.push(
    { sql: INTERNAL_WRITES.putMeta, params: ['publish_cursor', JSON.stringify(body.cursor), now] },
    { sql: INTERNAL_WRITES.putMeta, params: ['catalog_version', String(body.version), now] },
    // "Published until", not the time it ended: a change made during the run
    // is still newer, and starts the next publication.
    { sql: INTERNAL_WRITES.putMeta, params: ['last_publish_at', String(body.until), now] },
    { sql: INTERNAL_WRITES.putMeta, params: ['last_publish_run_at', String(now), now] },
    { sql: INTERNAL_WRITES.clearPublishRequest, params: [body.startedAt] },
  );
  await db.batch(writes, { idempotent: true });
  return c.json({ version: body.version, repeated: body.version === current });
}

const STATE_KEYS = ['catalog_version', 'publish_cursor', 'last_change_at', 'last_publish_at', 'backups', 'schema_version'];

/** GET /v1/internal/state: where the publication and the backups are. */
export async function state(c: Ctx) {
  const [rows, deleted, erased] = (await c.get('db').batch([
    { sql: JOBS_QUERIES.stateKeys, params: [JSON.stringify(STATE_KEYS)] },
    { sql: INTERNAL_QUERIES.deletedRoasters },
    { sql: INTERNAL_QUERIES.erasedCoffees },
  ])) as unknown as [{ key: string; value: string }[], { roaster_id: string }[], { coffee_id: string }[]];
  const meta = new Map(rows.map((row) => [row.key, row.value]));
  const number = (key: string) => (meta.has(key) ? Number(meta.get(key)) : null);
  const cursor = meta.get('publish_cursor');
  const backups = meta.get('backups');
  return c.json({
    catalogVersion: number('catalog_version') ?? 0,
    publishCursor: cursor === undefined ? { coffees: '', roasters: '' } : (JSON.parse(cursor) as unknown),
    lastChangeAt: number('last_change_at'),
    lastPublishAt: number('last_publish_at'),
    deletedRoasters: deleted.map((row) => row.roaster_id),
    deletedCoffees: erased.map((row) => row.coffee_id),
    backups: backups === undefined ? [] : (JSON.parse(backups) as unknown),
    schemaVersion: number('schema_version'),
  });
}

const reportSchema = z.strictObject({
  job: z.enum(['publish', 'rebuild', 'daily']),
  startedAt: z.int().min(0),
  ok: z.boolean(),
  alerts: z.array(z.enum(ALERT_CODES)).max(ALERT_CODES.length).optional(),
  files: z.int().min(0).optional(),
  fullBytes: z.int().min(0).optional(),
  /** The backups stored after the daily run: `<env>-<date>-<time>`. */
  backups: z.array(z.string().regex(/^(dev|prod)-\d{4}-\d{2}-\d{2}-\d{6}$/)).max(500).optional(),
  counts: z.record(z.string().regex(/^[A-Za-z0-9_.]{1,60}$/), z.int().min(0)).optional(),
});

/**
 * POST /v1/internal/jobs/report: how a workflow ended, shown in the panel, and
 * its alerts (each code once a day). A failed backup is an alert by itself;
 * the other jobs are tried again by the cron. One batch, repeatable.
 */
export async function jobReport(c: Ctx, deps: ApiDeps) {
  const { job, startedAt, ok, alerts, files, fullBytes, backups, counts } = await readJson(c, reportSchema);
  const now = deps.now();
  const report = { startedAt, finishedAt: now, ok, files, fullBytes, counts };
  const writes: Query[] = [{ sql: INTERNAL_WRITES.putMeta, params: [`job.${job}`, JSON.stringify(report), now] }];
  if (backups !== undefined && job === 'daily') writes.push({ sql: INTERNAL_WRITES.putMeta, params: ['backups', JSON.stringify(backups), now] });
  const codes = [...new Set([...(alerts ?? []), ...(job === 'daily' && !ok ? (['backup_failed'] as const) : [])])];
  if (codes.length > 0) {
    const day = utcDayKey(now);
    writes.push(
      { sql: JOBS_WRITES.insertAlerts, params: [JSON.stringify(codes.map((code) => ({ id: newUuidV7(now), code }))), now, day] },
      { sql: JOBS_WRITES.markAlerts, params: [JSON.stringify(Object.fromEntries(codes.map((code) => [code, day]))), now] },
    );
  }
  await c.get('db').batch(writes);
  return c.json({ ok: true });
}

const eventsSchema = z.strictObject({ cursor: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(500).optional() });

interface NoticeRow {
  id: string;
  created_at: number;
  notify: number | null;
  duplicates: number | null;
}

/**
 * GET /v1/internal/events: notices not sent yet (block 8), oldest first, each
 * with the current state of its coffee and what the email needs.
 */
export async function events(c: Ctx) {
  const query = readQuery(c, eventsSchema);
  const after = position(query.cursor);
  const limit = query.limit ?? 200;
  const rows = await c.get('db').all<NoticeRow>({ sql: INTERNAL_QUERIES.pendingNotices, params: [after[0], after[1], limit] });
  const last = rows.at(-1);
  const items = rows.map((row) => ({ ...row, notify: row.notify === null ? null : row.notify === 1, duplicates: (row.duplicates ?? 0) > 0 }));
  return c.json({ items, cursor: last === undefined ? (query.cursor ?? '') : `${last.created_at}_${last.id}`, more: rows.length === limit });
}

const ackSchema = z.strictObject({ ids: z.array(uuidV7Schema).min(1).max(500) });

/** POST /v1/internal/events/ack: these notices were sent. Repeating it changes nothing. */
export async function ackEvents(c: Ctx, deps: ApiDeps) {
  const { ids } = await readJson(c, ackSchema);
  await c.get('db').batch([{ sql: INTERNAL_WRITES.ackEvents, params: [JSON.stringify(ids), deps.now()] }], { idempotent: true });
  return c.json({ acked: ids.length });
}

const exportSchema = z.strictObject({
  db: z.enum(['catalog', 'library']),
  table: z.string().regex(/^[a-z_]{1,40}$/),
  cursor: z.string().max(400).optional(),
});

/**
 * GET /v1/internal/export?db=&table=&cursor=: one page of a table for the
 * encrypted daily backup (block 7.3), by primary key. The cursor is the key
 * of the last row (base64url JSON), so a page never repeats or skips rows.
 */
export async function exportTable(c: Ctx) {
  const query = readQuery(c, exportSchema);
  const table = EXPORT_TABLES[`${query.db}.${query.table}`];
  if (table === undefined) throw invalid('No such table.');
  let after: unknown[] = [...table.start];
  if (query.cursor !== undefined && query.cursor !== '') {
    try {
      after = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(query.cursor.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0)))) as unknown[];
    } catch {
      throw invalid('Check these fields: cursor.');
    }
    if (!Array.isArray(after) || after.length !== table.keys.length || !after.every((v) => typeof v === 'string' || typeof v === 'number')) {
      throw invalid('Check these fields: cursor.');
    }
  }
  const d1 = table.db === 'catalog' ? c.get('db') : c.get('library');
  const rows = await d1.all<Record<string, unknown>>({ sql: table.sql, params: [...(after as (string | number)[]), table.page] });
  const last = rows.at(-1);
  const cursor =
    last === undefined
      ? null
      : btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(table.keys.map((key) => last[key])))))
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');
  const items = table.blob === undefined ? rows : rows.map((row) => ({ ...row, [table.blob as string]: base64(row[table.blob as string] as ArrayBuffer) }));
  return c.json({ items, cursor, more: rows.length === table.page });
}

/**
 * GET /v1/internal/popular: ids of the catalog coffees in the most libraries
 * (at least POPULAR_MIN_USERS), most first. Reads only popular_counts: no count, no user.
 */
export async function popular(c: Ctx) {
  const rows = await c.get('library').all<{ id: string }>({ sql: LIBRARY_SQL.popular, params: [POPULAR_MIN_USERS, POPULAR_MAX] });
  return c.json({ ids: rows.map((row) => row.id) });
}

const reconcileSchema = z.strictObject({ uids: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)).min(1).max(50) });

/**
 * POST /v1/internal/accounts/reconcile (block 7.3): accounts that no longer
 * exist in Auth (deleted from the console, or a DELETE /v1/me cut halfway).
 * The daily workflow compares Auth with D1 and sends the difference here:
 * the same as DELETE /v1/me in D1. `done: false` = call again. Photos go
 * first: the workflow finds gone accounts by their user row and library, so
 * those stay until no photo is left.
 */
export async function reconcileAccounts(c: Ctx) {
  const { uids } = await readJson(c, reconcileSchema);
  const json = JSON.stringify([...new Set(uids)]);
  const photos = c.get('photos');
  for (let round = 0; ; round++) {
    if (round === PHOTO_DELETE_ROUNDS) return c.json({ done: false });
    const removed = await photos.run({ sql: PHOTOS_DELETE_MANY, params: [json] }, { idempotent: true });
    if (removed < PHOTO_DELETE_CHUNK) break;
  }
  await c.get('db').batch([{ sql: INTERNAL_WRITES.deleteUsers, params: [json] }], { idempotent: true });
  const library = c.get('library');
  for (let round = 0; round < 8; round++) {
    const removed = await library.run({ sql: LIBRARY_DELETE_MANY, params: [json] }, { idempotent: true });
    if (removed < 1000) return c.json({ done: true });
  }
  return c.json({ done: false });
}

const lockdownSchema = z.strictObject({ enabled: z.boolean() });

/** POST /v1/internal/lockdown: the `lockdown` / `unlock` workflows (Principle 2), same as the panel's button. */
export async function lockdown(c: Ctx, deps: ApiDeps) {
  const { enabled } = await readJson(c, lockdownSchema);
  const now = deps.now();
  const audit = [{ id: newUuidV7(now), action: enabled ? 'lockdown_on' : 'lockdown_off', coffee: null, roaster: null, before: null, after: { enabled } }];
  await c.get('db').batch([
    { sql: CATALOG_WRITES.putSetting, params: ['lockdown', JSON.stringify({ enabled }), now] },
    { sql: ADMIN_WRITES.insertAudits, params: [JSON.stringify(audit), 'github:lockdown.yml', now] },
  ]);
  return c.json({ lockdown: enabled });
}
