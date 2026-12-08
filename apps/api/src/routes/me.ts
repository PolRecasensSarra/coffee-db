import { isAdminUid } from '@coffee-db/auth';
import { LIMITS } from '@coffee-db/core-ts';
import { CATALOG_QUERIES, CATALOG_WRITES, utcDayKey } from '@coffee-db/db';
import { z } from 'zod';
import { invalid } from '../errors.ts';
import { readJson, readQuery, tokenOf, type Ctx } from '../pipeline.ts';

export interface UserRow {
  uid: string;
  created_at: number;
  notify_by_email: number;
  pending_count: number;
  last_submit_at: number | null;
  day_key: number;
  day_count: number;
  approved_count: number;
  banned: number;
  accepted_terms_version: number | null;
}

/** What "Account" shows (block 5.3). No email or name: they live in Auth. */
export function profileOf(row: UserRow, adminUids: string | undefined, now: number) {
  return {
    notifyByEmail: row.notify_by_email === 1,
    acceptedTermsVersion: row.accepted_terms_version,
    pendingCount: row.pending_count,
    approvedCount: row.approved_count,
    submittedToday: row.day_key === utcDayKey(now) ? row.day_count : 0,
    banned: row.banned === 1,
    isAdmin: isAdminUid(row.uid, adminUids),
    limits: { pending: LIMITS.pendingPerUser, perDay: LIMITS.submissionsPerDay },
  };
}

/** GET /v1/me: 1 primary-key read; the first time, 1 insert that returns the row. */
export async function getMe(c: Ctx, now: number) {
  const { uid } = tokenOf(c);
  const db = c.get('db');
  const row =
    (await db.first<UserRow>({ sql: CATALOG_QUERIES.userByUid, params: [uid] })) ??
    (await db.first<UserRow>({ sql: CATALOG_WRITES.createUser, params: [uid, now] }));
  if (row === null) throw new Error('User row missing after insert');
  return c.json(profileOf(row, c.env.ADMIN_UIDS, now));
}

const patchSchema = z
  .strictObject({
    notifyByEmail: z.boolean().optional(),
    acceptedTermsVersion: z.int().min(1).max(10_000).optional(),
  })
  .refine((body) => body.notifyByEmail !== undefined || body.acceptedTermsVersion !== undefined, 'Nothing to change');

/** PATCH /v1/me: one upsert. The user can change nothing else (Principle 3.3). */
export async function patchMe(c: Ctx, now: number) {
  const { uid } = tokenOf(c);
  const body = await readJson(c, patchSchema);
  const notify = body.notifyByEmail === undefined ? null : body.notifyByEmail ? 1 : 0;
  const row = await c
    .get('db')
    .first<UserRow>({ sql: CATALOG_WRITES.updateProfile, params: [uid, now, notify, body.acceptedTermsVersion ?? null] });
  if (row === null) throw new Error('Profile upsert returned nothing');
  return c.json(profileOf(row, c.env.ADMIN_UIDS, now));
}

const PAGE_DEFAULT = 20;
const PAGE_MAX = 50;
const CURSOR = /^(\d{1,15})_([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

const listSchema = z.strictObject({
  since: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX).optional(),
});

interface SubmissionRow {
  id: string;
  name: string;
  status: string;
  merged_into: string | null;
  updated_at: number;
}

/**
 * GET /v1/me/coffees?since=&limit=: my submissions changed after the cursor,
 * oldest change first, so the app can keep the last cursor and only ever ask
 * for deltas (Principle 1, rule 4). One indexed read, at most `limit` rows.
 */
export async function listMyCoffees(c: Ctx) {
  const { uid } = tokenOf(c);
  const query = readQuery(c, listSchema);
  let after: [number, string] = [-1, ''];
  if (query.since !== undefined && query.since !== '') {
    const match = CURSOR.exec(query.since);
    if (match === null) throw invalid('Check these fields: since.');
    after = [Number(match[1]), match[2] as string];
  }
  const limit = query.limit ?? PAGE_DEFAULT;
  const rows = await c
    .get('db')
    .all<SubmissionRow>({ sql: CATALOG_QUERIES.mySubmissions, params: [uid, after[0], after[1], limit] });
  const last = rows.at(-1);
  return c.json({
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      mergedInto: row.merged_into,
      updatedAt: row.updated_at,
    })),
    cursor: last === undefined ? (query.since ?? null) || null : `${last.updated_at}_${last.id}`,
    more: rows.length === limit,
  });
}
