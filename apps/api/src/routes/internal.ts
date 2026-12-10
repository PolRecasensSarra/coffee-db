import { createDb, readMeta } from '@coffee-db/db';
import type { Ctx } from '../pipeline.ts';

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
