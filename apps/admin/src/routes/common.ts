import { newUuidV7 } from '@coffee-db/core-ts';
import { ADMIN_WRITES, CATALOG_WRITES, constraintOf, isAbortedByAssert, type Query } from '@coffee-db/db';
import { AdminError, conflict, type AdminCtx } from '../http.ts';

export interface AuditEntry {
  action: string;
  coffee?: string | null;
  roaster?: string | null;
  before?: unknown;
  after?: unknown;
}

export type EventType =
  | 'coffee_created'
  | 'coffee_edited'
  | 'coffee_approved'
  | 'coffee_rejected'
  | 'coffee_deleted'
  | 'coffee_restored'
  | 'coffee_merged';

/** What every admin write ends with, in the same batch (block 5.6). */
export interface Tail {
  audits: AuditEntry[];
  events?: { type: EventType; coffee: string }[];
  stats?: Record<string, number>;
  /** The public catalog changed: the cron publishes (block 7.1). */
  catalogChanged?: boolean;
}

export function tail(c: AdminCtx, now: number, parts: Tail): Query[] {
  const admin = c.get('token').uid;
  const queries: Query[] = [];
  const stats = Object.fromEntries(Object.entries(parts.stats ?? {}).filter(([, delta]) => delta !== 0));
  if (Object.keys(stats).length > 0) queries.push({ sql: ADMIN_WRITES.changeStats, params: [JSON.stringify(stats), now] });
  if (parts.catalogChanged === true) queries.push({ sql: CATALOG_WRITES.touchLastChange, params: [String(now), now] });
  const events = (parts.events ?? []).map((event) => ({ id: newUuidV7(now), ...event }));
  if (events.length > 0) queries.push({ sql: ADMIN_WRITES.insertEvents, params: [JSON.stringify(events), now] });
  const audits = parts.audits.map((entry) => ({
    id: newUuidV7(now),
    action: entry.action,
    coffee: entry.coffee ?? null,
    roaster: entry.roaster ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
  }));
  queries.push({ sql: ADMIN_WRITES.insertAudits, params: [JSON.stringify(audits), admin, now] });
  return queries;
}

/** `statement` must change exactly `rows` rows, or the whole batch is undone (409). */
export function guarded(statement: Query, rows = 1): Query[] {
  return [statement, { sql: ADMIN_WRITES.assertChanges, params: [rows] }];
}

/** Runs the batch and turns what D1 refused into the panel's answers. */
export async function write(c: AdminCtx, queries: readonly Query[]): Promise<void> {
  try {
    await c.get('db').batch(queries);
  } catch (error) {
    if (isAbortedByAssert(error)) throw conflict({ reason: 'changed' });
    const rule = constraintOf(error);
    if (rule?.kind === 'unique') throw new AdminError(409, 'duplicate');
    if (rule?.kind === 'foreignKey') throw new AdminError(409, 'in_use');
    if (rule?.kind === 'check') throw new AdminError(400, 'bad_request', { rule: 'check' });
    throw error;
  }
}

const BOOLEAN_COLUMNS = new Set([
  'has_front_photo',
  'has_back_photo',
  'limited_edition',
  'discontinued',
  'is_decaf',
  'is_specialty',
  'banned',
  'notify_by_email',
]);
const JSON_COLUMNS = new Set(['best_for', 'roaster_notes', 'certifications', 'possible_duplicates', 'varieties', 'before', 'after']);

/** A D1 row as the panel reads it: camelCase, real booleans and lists. */
export function view(row: Record<string, unknown>, omit: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (omit.includes(key)) continue;
    const name = key.replace(/_([a-z])/g, (_m, ch: string) => ch.toUpperCase());
    if (BOOLEAN_COLUMNS.has(key) && typeof value === 'number') out[name] = value === 1;
    else if (JSON_COLUMNS.has(key) && typeof value === 'string') out[name] = JSON.parse(value) as unknown;
    else out[name] = value;
  }
  return out;
}

const PAGE = /^\d{1,15}$/;

/** A cursor that is a time in ms (queue, reports, audit). */
export function timeCursor(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  if (!PAGE.test(raw)) throw new AdminError(400, 'bad_request', { fields: ['cursor'] });
  return Number(raw);
}
