/**
 * Changes users propose to coffees of the catalog: the admin applies the
 * fields they choose, as an edit of the coffee, or rejects them all.
 */
import { SUGGESTION_KEYS, applyChanges, newUuidV7, submissionOfStored, suggestionUnits } from '@coffee-db/core-ts';
import { ADMIN_QUERIES, ADMIN_WRITES, CATALOG_QUERIES, STAT_KEYS, type Query } from '@coffee-db/db';
import { z } from 'zod';
import type { AdminDeps } from '../handler.ts';
import { AdminError, badRequest, conflict, idParam, ifMatch, notFound, readJson, type AdminCtx } from '../http.ts';
import { EDITABLE, lookups, replaceWrites, resolve, type CoffeeRow, type RoasterRow, type TakenRow } from './coffees.ts';
import { guarded, tail, view, write } from './common.ts';

interface SuggestionRow extends Record<string, unknown> {
  id: string;
  coffee_id: string;
  changes: string;
  status: 'open' | 'applied' | 'rejected';
}
type Row = Record<string, unknown>;

/** The change and the coffee as it is now, with its parts. */
async function read(c: AdminCtx) {
  const db = c.get('db');
  const suggestion = await db.first<SuggestionRow>({ sql: ADMIN_QUERIES.suggestionById, params: [idParam(c)] });
  if (suggestion === null) throw notFound();
  const [coffees, origins, packages] = (await db.batch([
    { sql: CATALOG_QUERIES.coffeeById, params: [suggestion.coffee_id] },
    { sql: CATALOG_QUERIES.coffeeOrigins, params: [suggestion.coffee_id] },
    { sql: CATALOG_QUERIES.coffeePackages, params: [suggestion.coffee_id] },
  ])) as unknown as [CoffeeRow[], Row[], Row[]];
  const coffee = coffees[0];
  if (coffee === undefined) throw notFound();
  return { suggestion, coffee, origins: origins.map((o) => view(o, ['coffee_id'])), packages: packages.map((p) => view(p, ['coffee_id'])) };
}

/** GET /v1/admin/suggestions/{id}. */
export async function getSuggestion(c: AdminCtx) {
  const { suggestion, coffee, origins, packages } = await read(c);
  const roaster = await c.get('db').first<Row>({ sql: CATALOG_QUERIES.roasterById, params: [coffee.roaster_id] });
  return c.json({
    suggestion: view(suggestion, ['base']),
    coffee: view(coffee),
    origins,
    packages,
    roaster: roaster === null ? null : view(roaster),
  });
}

/** Closes an open change in the batch, or undoes it: somebody else was first. */
const close = (c: AdminCtx, id: string, status: 'applied' | 'rejected', now: number): Query[] =>
  guarded({ sql: ADMIN_WRITES.closeSuggestion, params: [id, status, c.get('token').uid, now] });

function stillOpen(suggestion: SuggestionRow) {
  if (suggestion.status !== 'open') throw new AdminError(409, 'wrong_status', { status: suggestion.status });
}

const applySchema = z.strictObject({ fields: z.array(z.enum(SUGGESTION_KEYS)).min(1).max(SUGGESTION_KEYS.length) });

/**
 * POST /v1/admin/suggestions/{id}/apply: the chosen fields go over the coffee
 * (If-Match: the coffee's updated_at), and the change is done with.
 */
export async function applySuggestion(c: AdminCtx, deps: AdminDeps) {
  const expected = ifMatch(c);
  const { fields } = await readJson(c, applySchema);
  const { suggestion, coffee: current, origins, packages } = await read(c);
  stillOpen(suggestion);
  if (!EDITABLE.includes(current.status)) throw new AdminError(409, 'wrong_status', { status: current.status });
  if (current.updated_at !== expected) throw conflict({ updatedAt: current.updated_at });

  const proposed = JSON.parse(suggestion.changes) as Record<string, unknown>;
  // A field stands for its whole unit (composition with origins, and so on).
  const chosen = new Set<string>(suggestionUnits(proposed).filter((unit) => unit.some((key) => fields.includes(key))).flat());
  const changes = Object.fromEntries(Object.entries(proposed).filter(([key]) => chosen.has(key)));
  if (Object.keys(changes).length === 0) throw badRequest(['fields']);
  const stored = submissionOfStored({ coffee: view(current), origins, packages });
  const result = applyChanges(stored, changes);
  if (!result.success) throw badRequest(result.error.issues.map((issue) => issue.path.join('.')));
  const coffee = result.data;

  const id = current.id;
  const now = deps.nowMs();
  const [roasters, taken] = (await c.get('db').batch(lookups(coffee))) as unknown as [RoasterRow[], TakenRow[]];
  const resolved = resolve(coffee, roasters, taken, [id], () => newUuidV7(now));
  await write(c, [
    ...close(c, suggestion.id, 'applied', now),
    ...replaceWrites(id, coffee, resolved, current, expected, now, [id]),
    ...tail(c, now, {
      audits: [{ action: 'suggestion_apply', coffee: id, roaster: resolved.roaster.id, before: current, after: changes }],
      events: [{ type: 'coffee_edited', coffee: id }],
      stats: { [STAT_KEYS.suggestionsOpen]: -1 },
      catalogChanged: true,
    }),
  ]);
  return c.json({ id: suggestion.id, coffeeId: id, updatedAt: now });
}

/** POST /v1/admin/suggestions/{id}/reject: the coffee stays as it is. */
export async function rejectSuggestion(c: AdminCtx, deps: AdminDeps) {
  const db = c.get('db');
  const suggestion = await db.first<SuggestionRow>({ sql: ADMIN_QUERIES.suggestionById, params: [idParam(c)] });
  if (suggestion === null) throw notFound();
  stillOpen(suggestion);
  const now = deps.nowMs();
  await write(c, [
    ...close(c, suggestion.id, 'rejected', now),
    ...tail(c, now, {
      audits: [{ action: 'suggestion_reject', coffee: suggestion.coffee_id, after: JSON.parse(suggestion.changes) as unknown }],
      stats: { [STAT_KEYS.suggestionsOpen]: -1 },
    }),
  ]);
  return c.json({ id: suggestion.id, status: 'rejected' });
}
