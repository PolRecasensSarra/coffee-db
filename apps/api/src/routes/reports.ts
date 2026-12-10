import { LIMITS, STATES, newUuidV7, uuidV7Schema } from '@coffee-db/core-ts';
import { CATALOG_QUERIES, CATALOG_WRITES, STAT_KEYS, constraintOf, type Query } from '@coffee-db/db';
import { z } from 'zod';
import { ApiError, forbidden, notFound } from '../errors.ts';
import { readJson, tokenOf, type Ctx } from '../pipeline.ts';

const reportSchema = z.strictObject({
  coffeeId: uuidV7Schema,
  reason: z.enum(STATES.reportReason),
  text: z.string().trim().min(1).max(LIMITS.reportText).optional(),
});

/**
 * POST /v1/reports: report a coffee once (UNIQUE per coffee and user → 409).
 * One read (banned? coffee reportable?) and one batch: the user row if it
 * is new, the report and the open-reports counter.
 */
export async function postReport(c: Ctx, now: number) {
  const { uid } = tokenOf(c);
  const body = await readJson(c, reportSchema);
  const db = c.get('db');
  const check = await db.first<{ banned: number | null; coffee_status: string | null }>({
    sql: CATALOG_QUERIES.reportCheck,
    params: [uid, body.coffeeId],
  });
  if (check === null) throw notFound('This coffee does not exist.');
  if (check.banned === 1) throw forbidden('Your account cannot send reports.');
  if (check.coffee_status !== 'pending' && check.coffee_status !== 'approved') throw notFound('This coffee does not exist.');

  const id = newUuidV7(now);
  const statements: Query[] = [];
  if (check.banned === null) statements.push({ sql: CATALOG_WRITES.ensureUser, params: [uid, now] });
  statements.push(
    { sql: CATALOG_WRITES.insertReport, params: [id, body.coffeeId, body.reason, body.text ?? null, uid, now] },
    { sql: CATALOG_WRITES.bumpStat, params: [STAT_KEYS.reportsOpen, 1, now] },
  );
  try {
    await db.batch(statements);
  } catch (error) {
    if (constraintOf(error)?.kind === 'unique') throw new ApiError(409, 'duplicate', 'You already reported this coffee.');
    throw error;
  }
  return c.json({ id }, 201);
}
