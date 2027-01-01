/** Roasters, users, reports and the panel's system routes (block 5.6). */
import { normalizeText, ROASTER_GENERIC_WORDS, roasterNameKey, uuidV7Schema } from '@coffee-db/core-ts';
import { ADMIN_QUERIES, ADMIN_WRITES, CATALOG_QUERIES, CATALOG_WRITES, STAT_KEYS, utcDayKey } from '@coffee-db/db';
import { z } from 'zod';
import type { AdminDeps } from '../handler.ts';
import { AdminError, badRequest, conflict, idParam, ifMatch, notFound, readJson, readQuery, type AdminCtx } from '../http.ts';
import { guarded, tail, timeCursor, view, write } from './common.ts';

interface RoasterRow extends Record<string, unknown> {
  id: string;
  name: string;
  status: string;
  name_key: string;
  merged_into: string | null;
  coffee_count: number;
  country_code: string | null;
  website: string | null;
  photo_permission: string | null;
  photo_permission_at: number | null;
  updated_at: number;
}

// ---------------------------------------------------------------- roasters

const roasterSearch = z.strictObject({
  q: z.string().min(1).max(120).optional(),
  /** Only the new ones: pending, with a coffee in the queue. Not with `q`. */
  new: z.enum(['1']).optional(),
  cursor: z.string().min(37).max(160).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/** The A-to-Z cursor: the last id (36 characters) followed by its name_key. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function roasterCursor(raw: string | undefined): [string, string] {
  if (raw === undefined) return ['', ''];
  const id = raw.slice(0, 36);
  if (!UUID.test(id)) throw badRequest(['cursor']);
  return [raw.slice(36), id];
}

/**
 * The stored name_key drops generic words ("coffee"), so one that is still half
 * typed ("Syra Cof") would match nothing. Returns the text without it, if any.
 */
function withoutHalfTyped(typed: string): string | null {
  const words = typed.split(' ');
  const last = words.pop() as string;
  const generic = [...ROASTER_GENERIC_WORDS];
  if (!generic.some((word) => word.startsWith(last)) || words.every((word) => ROASTER_GENERIC_WORDS.has(word))) return null;
  return words.join(' ');
}

/**
 * GET /v1/admin/roasters?q=: roasters with this text anywhere in their name
 * (block A8). Without `q` (block 22): every roaster A to Z, or only the
 * new ones (`new=1`), 20 at a time, paged by `cursor`.
 */
export async function listRoasters(c: AdminCtx) {
  const query = readQuery(c, roasterSearch);
  const limit = query.limit ?? 20;
  if (query.q === undefined) {
    const [afterKey, afterId] = roasterCursor(query.cursor);
    const rows = await c.get('db').all<{ id: string; name: string; name_key: string; status: string }>({
      sql: query.new === undefined ? ADMIN_QUERIES.roastersPage : ADMIN_QUERIES.newRoastersPage,
      params: [afterKey, afterId, limit + 1],
    });
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    const more = rows.length > limit && last !== undefined;
    return c.json({ items: items.map((r) => view(r, ['name_key'])), cursor: more ? `${last.id}${last.name_key}` : null, more });
  }
  if (query.cursor !== undefined) throw badRequest(['cursor']);
  if (query.new !== undefined) throw badRequest(['new']);
  const typed = normalizeText(query.q);
  const shorter = withoutHalfTyped(typed);
  // A name of generic words only ("coffee") has no name_key: look for what was typed.
  const text = roasterNameKey(shorter ?? query.q) || typed;
  if (text === '') throw badRequest(['q']);
  const rows = await c.get('db').all<{ name: string } & Record<string, unknown>>({
    sql: ADMIN_QUERIES.roastersWithText,
    // A shortened text matches more than was typed: read extra, then filter.
    params: [text, shorter === null ? limit : 50],
  });
  const found = shorter === null ? rows : rows.filter((r) => roasterNameKey(r.name) === text || normalizeText(r.name).includes(typed));
  return c.json({ items: found.slice(0, limit).map((r) => view(r, ['name_key'])) });
}

/** GET /v1/admin/roasters/{id}: the roaster, the numbers of its approved coffees and the states it has coffees in. */
export async function getRoaster(c: AdminCtx) {
  const id = idParam(c);
  const [roasters, stats, states] = (await c.get('db').batch([
    { sql: CATALOG_QUERIES.roasterById, params: [id] },
    { sql: ADMIN_QUERIES.roasterCoffeeStats, params: [id] },
    { sql: ADMIN_QUERIES.roasterCoffeeStates, params: [id] },
  ])) as unknown as [RoasterRow[], [{ total: number; with_photo: number; with_sca: number }], { status: string }[]];
  const row = roasters[0];
  if (row === undefined) throw notFound();
  const { total, with_photo, with_sca } = stats[0];
  const coffeeStates = states.map((state) => state.status);
  return c.json({
    ...view(row),
    isNew: row.status === 'pending' && coffeeStates.includes('pending'),
    coffeeStates,
    stats: { approved: total, withPhoto: with_photo, withSca: with_sca },
  });
}

const roasterSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  countryCode: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
  website: z.url({ protocol: /^https$/ }).max(500).nullable().optional(),
  photoPermission: z.enum(['yes', 'no', 'pending']).nullable().optional(),
  photoPermissionAt: z.int().min(0).nullable().optional(),
});

/**
 * PUT /v1/admin/roasters/{id}: name, country, website and photo permission
 * (If-Match). A new name that another roaster already has answers 409
 * `duplicate_name` with that one; a roaster that already had a twin can still
 * be edited while it keeps its name.
 */
export async function editRoaster(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const body = await readJson(c, roasterSchema);
  const nameKey = roasterNameKey(body.name);
  if (nameKey === '') throw badRequest(['name']);
  const permission = body.photoPermission ?? null;
  const fields = {
    name: body.name,
    countryCode: body.countryCode ?? null,
    website: body.website ?? null,
    photoPermission: permission,
    photoPermissionAt: permission === null ? null : (body.photoPermissionAt ?? null),
  };
  const db = c.get('db');
  const roaster = await db.first<RoasterRow>({ sql: CATALOG_QUERIES.roasterById, params: [id] });
  if (roaster === null) throw notFound();
  if (roaster.status === 'merged') throw new AdminError(409, 'wrong_status');
  if (roaster.updated_at !== expected) throw conflict({ updatedAt: roaster.updated_at });
  if (nameKey !== roaster.name_key) {
    const named = await db.all<{ id: string; name: string }>({ sql: ADMIN_QUERIES.importRoasters, params: [JSON.stringify([nameKey])] });
    const twin = named.find((other) => other.id !== id);
    if (twin !== undefined) throw new AdminError(409, 'duplicate_name', { existing: { id: twin.id, name: twin.name } });
  }
  const before = {
    name: roaster.name,
    countryCode: roaster.country_code,
    website: roaster.website,
    photoPermission: roaster.photo_permission,
    photoPermissionAt: roaster.photo_permission_at,
  };
  const now = deps.nowMs();
  await write(c, [
    ...guarded({
      sql: ADMIN_WRITES.updateRoaster,
      params: [id, fields.name, nameKey, fields.countryCode, fields.website, fields.photoPermission, fields.photoPermissionAt, now, expected],
    }),
    ...tail(c, now, { audits: [{ action: 'roaster_edit', roaster: id, before, after: fields }], catalogChanged: true }),
  ]);
  return c.json({ id, updatedAt: now });
}

const roasterMergeSchema = z.strictObject({ into: uuidV7Schema });

/**
 * POST /v1/admin/roasters/{id}/merge (If-Match): this roaster becomes
 * `merged` into another; all its coffees move there (their dedupe keys too:
 * a coffee that already exists there stops it with 409).
 */
export async function mergeRoaster(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const { into } = await readJson(c, roasterMergeSchema);
  if (into === id) throw badRequest(['into']);
  const [sources, targets] = (await c.get('db').batch([
    { sql: CATALOG_QUERIES.roasterById, params: [id] },
    { sql: CATALOG_QUERIES.roasterById, params: [into] },
  ])) as unknown as [RoasterRow[], RoasterRow[]];
  const source = sources[0];
  const target = targets[0];
  if (source === undefined) throw notFound();
  if (target === undefined) throw badRequest(['into']);
  if (source.status === 'merged' || target.status === 'merged') throw new AdminError(409, 'wrong_status');
  if (source.updated_at !== expected) throw conflict({ updatedAt: source.updated_at });
  const now = deps.nowMs();
  await write(c, [
    ...guarded({ sql: ADMIN_WRITES.mergeRoaster, params: [id, into, now, expected] }),
    { sql: ADMIN_WRITES.moveRoasterCoffees, params: [id, into, now] },
    { sql: ADMIN_WRITES.repointMergedRoasters, params: [id, into, now] },
    { sql: ADMIN_WRITES.roasterCoffeeDelta, params: [into, source.coffee_count, now] },
    ...(source.status === 'approved' && target.status === 'pending' ? [{ sql: ADMIN_WRITES.approveRoaster, params: [into, now] }] : []),
    ...tail(c, now, {
      audits: [{ action: 'roaster_merge', roaster: id, before: { status: source.status }, after: { into } }],
      catalogChanged: true,
    }),
  ]);
  return c.json({ id, status: 'merged', mergedInto: into, updatedAt: now });
}

/**
 * POST /v1/admin/roasters/{id}/delete (If-Match): the roaster and all its
 * coffees, in any state, for good. Publication is incremental and these rows
 * are gone: it learns which roasters to drop from the audit row.
 */
export async function deleteRoaster(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const expected = ifMatch(c);
  const roaster = await c.get('db').first<RoasterRow>({ sql: CATALOG_QUERIES.roasterById, params: [id] });
  if (roaster === null) throw notFound();
  if (roaster.status === 'merged') throw new AdminError(409, 'wrong_status');
  if (roaster.updated_at !== expected) throw conflict({ updatedAt: roaster.updated_at });
  const now = deps.nowMs();
  await write(c, [
    { sql: ADMIN_WRITES.uncountRoasterReports, params: [id, now] },
    { sql: ADMIN_WRITES.uncountRoasterSuggestions, params: [id, now] },
    { sql: ADMIN_WRITES.releaseRoasterPending, params: [id] },
    { sql: ADMIN_WRITES.countOrphanedMerges, params: [id, now] },
    { sql: ADMIN_WRITES.uncountOrphanedMerges, params: [id, now] },
    { sql: ADMIN_WRITES.orphanMerges, params: [id, now] },
    { sql: ADMIN_WRITES.uncountAllRoasterCoffees, params: [id, now] },
    { sql: ADMIN_WRITES.deleteRoasterCoffees, params: [id] },
    { sql: ADMIN_WRITES.deleteMergedRoasters, params: [id] },
    ...guarded({ sql: ADMIN_WRITES.deleteRoaster, params: [id, expected] }),
    ...tail(c, now, {
      audits: [{ action: 'roaster_delete', roaster: id, before: { name: roaster.name, status: roaster.status, coffees: roaster.coffee_count } }],
      catalogChanged: true,
    }),
  ]);
  return c.json({ id, deleted: true });
}

// ---------------------------------------------------------------- users

interface SentRow extends Record<string, unknown> {
  created_at: number;
}

function uidParam(c: AdminCtx): string {
  const uid = c.req.param('uid') ?? '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw notFound();
  return uid;
}

const usersSchema = z.strictObject({ cursor: z.string().max(150).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

/** GET /v1/admin/users: those who sent a coffee or a proposed change, most recent first. */
export async function listUsers(c: AdminCtx) {
  const query = readQuery(c, usersSchema);
  const limit = query.limit ?? 50;
  let before: [number, string] = [Number.MAX_SAFE_INTEGER, ''];
  if (query.cursor !== undefined) {
    const match = /^(\d{1,15})_([A-Za-z0-9_-]{1,128})$/.exec(query.cursor);
    if (match === null) throw badRequest(['cursor']);
    before = [Number(match[1]), match[2] as string];
  }
  const rows = await c.get('db').all<{ uid: string; last_sent_at: number } & Record<string, unknown>>({
    sql: ADMIN_QUERIES.usersPage,
    params: [before[0], before[1], limit + 1],
  });
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const more = rows.length > limit && last !== undefined;
  return c.json({ items: items.map((r) => view(r)), cursor: more ? `${last.last_sent_at}_${last.uid}` : null, more });
}

/** GET /v1/admin/users/{uid}: their counters (no email: it lives in Auth). */
export async function getUser(c: AdminCtx) {
  const row = await c.get('db').first<Record<string, unknown>>({ sql: CATALOG_QUERIES.userByUid, params: [uidParam(c)] });
  if (row === null) throw notFound();
  return c.json(view(row));
}

/** GET /v1/admin/users/{uid}/sent: the last 10 things they sent, coffees and proposed changes, and the states they have coffees in. */
export async function getSent(c: AdminCtx) {
  const uid = uidParam(c);
  const [coffees, suggestions, states] = (await c.get('db').batch([
    { sql: ADMIN_QUERIES.userCoffees, params: [uid] },
    { sql: ADMIN_QUERIES.userSuggestions, params: [uid] },
    { sql: ADMIN_QUERIES.userCoffeeStates, params: [uid] },
  ])) as unknown as [SentRow[], SentRow[], { status: string }[]];
  const items = [...coffees.map((row) => ({ kind: 'coffee', row })), ...suggestions.map((row) => ({ kind: 'suggestion', row }))]
    .sort((a, b) => b.row.created_at - a.row.created_at)
    .slice(0, 10)
    .map(({ kind, row }) => ({ kind, ...view(row, ['created_at']) }));
  return c.json({ items, states: states.map((state) => state.status) });
}

/** POST /v1/admin/users/{uid}/ban · unban. */
export function setBanned(banned: boolean) {
  return async (c: AdminCtx, deps: AdminDeps) => {
    const uid = uidParam(c);
    const now = deps.nowMs();
    await write(c, [
      { sql: ADMIN_WRITES.setBanned, params: [uid, banned ? 1 : 0, now] },
      ...tail(c, now, { audits: [{ action: banned ? 'user_ban' : 'user_unban', after: { uid } }] }),
    ]);
    return c.json({ uid, banned });
  };
}

// ---------------------------------------------------------------- reports

const auditSchema = z.strictObject({
  cursor: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  // At most one of these four.
  coffee: z.string().min(1).max(128).optional(),
  roaster: z.string().min(1).max(128).optional(),
  admin: z.string().min(1).max(128).optional(),
  action: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  // Dates in ms, with any filter; `to` is the first moment left out.
  from: z.coerce.number().int().min(0).optional(),
  to: z.coerce.number().int().min(0).optional(),
});
const pageSchema = z.strictObject({ cursor: z.string().max(20).optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

const reportsSchema = pageSchema.extend({ status: z.enum(['open', 'resolved']).optional() });

/** GET /v1/admin/reports: open reports, oldest first; `status=resolved`, newest first. */
export async function listReports(c: AdminCtx) {
  const query = readQuery(c, reportsSchema);
  const limit = query.limit ?? 20;
  const resolved = query.status === 'resolved';
  const rows = await c.get('db').all<{ created_at: number } & Record<string, unknown>>({
    sql: resolved ? ADMIN_QUERIES.reportsResolvedPage : ADMIN_QUERIES.reportsOpenPage,
    params: [timeCursor(query.cursor, resolved ? Number.MAX_SAFE_INTEGER : 0), limit],
  });
  const last = rows.at(-1);
  // Both bounds are inclusive: the next page starts 1 ms past the last row.
  const next = last === undefined ? null : String(last.created_at + (resolved ? -1 : 1));
  return c.json({ items: rows.map((r) => view(r)), cursor: next, more: rows.length === limit });
}

/** POST /v1/admin/reports/{id}/resolve. */
export async function resolveReport(c: AdminCtx, deps: AdminDeps) {
  const id = idParam(c);
  const now = deps.nowMs();
  const report = await c.get('db').first<{ coffee_id: string; status: string }>({ sql: ADMIN_QUERIES.reportById, params: [id] });
  if (report === null) throw notFound();
  if (report.status !== 'open') throw new AdminError(409, 'wrong_status', { status: report.status });
  await write(c, [
    ...guarded({ sql: ADMIN_WRITES.resolveReport, params: [id] }),
    ...tail(c, now, {
      audits: [{ action: 'report_resolve', coffee: report.coffee_id, after: { report: id } }],
      stats: { [STAT_KEYS.reportsOpen]: -1 },
    }),
  ]);
  return c.json({ id, status: 'resolved' });
}

// ---------------------------------------------------------------- system

/** GET /v1/admin/stats: the counters, read by key (Principle 1, rule 8). */
export async function getStats(c: AdminCtx, deps: AdminDeps) {
  const today = STAT_KEYS.submissionsOn(utcDayKey(deps.nowMs()));
  const [coffees, roasters, reports, submissions, suggestions] = (await c.get('db').batch([
    { sql: ADMIN_QUERIES.statsRange, params: ['coffees.', 'coffees/'] },
    { sql: ADMIN_QUERIES.newRoasters, params: [] },
    { sql: CATALOG_QUERIES.stat, params: [STAT_KEYS.reportsOpen] },
    { sql: CATALOG_QUERIES.stat, params: [today] },
    { sql: CATALOG_QUERIES.stat, params: [STAT_KEYS.suggestionsOpen] },
  ])) as unknown as [{ key: string; value: number }[], { value: number }[], { value: number }[], { value: number }[], { value: number }[]];
  return c.json({
    coffees: Object.fromEntries(coffees.map((row) => [row.key.slice('coffees.'.length), row.value])),
    roastersPending: roasters[0]?.value ?? 0,
    reportsOpen: reports[0]?.value ?? 0,
    submissionsToday: submissions[0]?.value ?? 0,
    suggestionsOpen: suggestions[0]?.value ?? 0,
  });
}

const WEEK_MS = 7 * 86_400_000;
/** 1 January 1970 was a Thursday: the first Monday is four days later. */
const FIRST_MONDAY_MS = 4 * 86_400_000;

/** GET /v1/admin/stats/added: approved coffees by the week (Monday, UTC) they were added, the last 12. */
export async function getAddedPerWeek(c: AdminCtx, deps: AdminDeps) {
  const now = deps.nowMs();
  const first = now - ((now - FIRST_MONDAY_MS) % WEEK_MS) - 11 * WEEK_MS;
  const weeks = Array.from({ length: 12 }, (_, n) => ({ start: first + n * WEEK_MS, count: 0 }));
  const rows = await c.get('db').all<{ created_at: number }>({ sql: ADMIN_QUERIES.approvedAddedSince, params: [first] });
  for (const row of rows) {
    const week = weeks[Math.floor((row.created_at - first) / WEEK_MS)];
    if (week !== undefined) week.count += 1;
  }
  return c.json({ weeks });
}

const META_KEYS = [
  'schema_version',
  'last_change_at',
  'last_publish_at',
  'catalog_version',
  // Block 7: the cron and the workflows.
  'cron',
  'health',
  'alerts',
  'backups',
  'last_publish_run_at',
  'job.publish',
  'job.rebuild',
  'job.daily',
];
const SETTING_KEYS = ['lockdown', 'publish_requested'];

/** GET /v1/admin/health: schema, last change, last publication, lockdown. */
export async function getHealth(c: AdminCtx, deps: AdminDeps) {
  const [meta, settings] = (await c.get('db').batch([
    { sql: ADMIN_QUERIES.metaKeys, params: [JSON.stringify(META_KEYS)] },
    { sql: ADMIN_QUERIES.settingKeys, params: [JSON.stringify(SETTING_KEYS)] },
  ])) as unknown as [{ key: string; value: string; updated_at: number }[], { key: string; value: string; updated_at: number }[]];
  return c.json({
    env: c.env.ENV,
    version: c.env.APP_VERSION ?? null,
    now: deps.nowMs(),
    meta: Object.fromEntries(meta.map((row) => [row.key, { value: row.value, updatedAt: row.updated_at }])),
    settings: Object.fromEntries(settings.map((row) => [row.key, { value: JSON.parse(row.value) as unknown, updatedAt: row.updated_at }])),
  });
}

/** GET /v1/admin/audit: what the admins did, newest first. */
export async function listAudit(c: AdminCtx) {
  const query = readQuery(c, auditSchema);
  const limit = query.limit ?? 50;
  let before: [number, string] = [query.to ?? Number.MAX_SAFE_INTEGER, ''];
  if (query.cursor !== undefined && query.cursor !== '') {
    const match = /^(\d{1,15})_([0-9a-f-]{36})$/.exec(query.cursor);
    if (match === null) throw badRequest(['cursor']);
    before = [Number(match[1]), match[2] as string];
  }
  const filters = (['coffee', 'roaster', 'admin', 'action'] as const).filter((key) => query[key] !== undefined);
  if (filters.length > 1) throw badRequest(filters);
  const filter = filters[0];
  const sql = { coffee: ADMIN_QUERIES.auditOfCoffee, roaster: ADMIN_QUERIES.auditOfRoaster, admin: ADMIN_QUERIES.auditOfAdmin, action: ADMIN_QUERIES.auditOfAction };
  const page = [before[0], before[1], query.from ?? 0, limit];
  const rows = await c.get('db').all<{ created_at: number; id: string } & Record<string, unknown>>(
    filter === undefined
      ? { sql: ADMIN_QUERIES.auditPage, params: page }
      : { sql: sql[filter], params: [query[filter] as string, ...page] },
  );
  const last = rows.at(-1);
  return c.json({ items: rows.map((r) => view(r)), cursor: last === undefined ? null : `${last.created_at}_${last.id}`, more: rows.length === limit });
}

const lockdownSchema = z.strictObject({ enabled: z.boolean() });

/** POST /v1/admin/lockdown: user writes stop within 30 s (each API instance caches it). */
export async function setLockdown(c: AdminCtx, deps: AdminDeps) {
  const { enabled } = await readJson(c, lockdownSchema);
  const now = deps.nowMs();
  await write(c, [
    { sql: CATALOG_WRITES.putSetting, params: ['lockdown', JSON.stringify({ enabled }), now] },
    ...tail(c, now, { audits: [{ action: enabled ? 'lockdown_on' : 'lockdown_off', after: { enabled } }] }),
  ]);
  return c.json({ lockdown: enabled });
}

/** POST /v1/admin/publish: "Publish now", picked up by the next cron (block 7). */
export async function requestPublish(c: AdminCtx, deps: AdminDeps) {
  const now = deps.nowMs();
  await write(c, [
    { sql: CATALOG_WRITES.putSetting, params: ['publish_requested', JSON.stringify(now), now] },
    ...tail(c, now, { audits: [{ action: 'publish_request' }] }),
  ]);
  return c.json({ requestedAt: now });
}
