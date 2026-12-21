/**
 * The only way into D1 (Principle 1, rule 15). Every statement goes through
 * here so the rows D1 reports as read and written are added up per request,
 * and the 50-queries-per-request limit (or a route's own, lower maximum,
 * block 5.3) fails loudly in tests instead of in production.
 *
 * Statements are static text with `?` placeholders (Principle 3.3); a lint
 * rule forbids building `sql` from template literals with values.
 */

export const MAX_QUERIES_PER_REQUEST = 50;

export class QueryBudgetError extends Error {
  override readonly name = 'QueryBudgetError';
}

export interface Usage {
  queries: number;
  rowsRead: number;
  rowsWritten: number;
}

export type Value = string | number | null | ArrayBuffer | Uint8Array;

export interface Query {
  sql: string;
  params?: readonly Value[];
}

export interface DbOptions {
  /** A route's own maximum (block 5.3); never above 50. */
  maxQueries?: number;
}

export interface BatchOptions {
  /**
   * The batch gives the same result when it runs twice (e.g. it is keyed by
   * a client id). Only then is a transient D1 failure retried once (block 5,
   * "Casuísticas"); reads are always idempotent.
   */
  idempotent?: boolean;
}

export interface Db {
  first<T>(query: Query): Promise<T | null>;
  all<T>(query: Query): Promise<T[]>;
  /** One atomic batch for one action (Principle 1, rule 13). Returns the rows of each statement. */
  batch<T = Record<string, unknown>>(queries: readonly Query[], options?: BatchOptions): Promise<T[][]>;
  /** One write outside a batch, for work done in chunks (e.g. deleting a library). Returns the rows changed. */
  run(query: Query, options?: BatchOptions): Promise<number>;
  usage(): Usage;
}

/** Rule 7: every read that can return several rows carries a LIMIT. */
export function hasLimit(sql: string): boolean {
  return /\blimit\s+(\?|\d+)/i.test(sql);
}

/**
 * Failures worth one more try: the request never reached the database or
 * the database restarted. Never a constraint or a syntax error.
 */
const TRANSIENT = [
  /network connection lost/i,
  /storage caused object to be reset/i,
  /reset because its code was updated/i,
  /transient issue/i,
  /D1 DB is overloaded/i,
  /internal error/i,
  /timed? ?out/i,
];

export function isTransientError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (constraintOf(error) !== null) return false;
  return TRANSIENT.some((pattern) => pattern.test(error.message));
}

export type ConstraintKind = 'unique' | 'check' | 'foreignKey' | 'notNull';

export interface Constraint {
  kind: ConstraintKind;
  /** What SQLite names, e.g. `barcodes.barcode` or the CHECK expression. */
  detail: string;
}

/** Which database rule stopped a write, if any (the batch was rolled back whole). */
export function constraintOf(error: unknown): Constraint | null {
  if (!(error instanceof Error)) return null;
  const match = /(UNIQUE|CHECK|FOREIGN KEY|NOT NULL) constraint failed:?\s*([^\n]*)/.exec(error.message);
  if (match === null) return null;
  const kinds: Record<string, ConstraintKind> = {
    UNIQUE: 'unique',
    CHECK: 'check',
    'FOREIGN KEY': 'foreignKey',
    'NOT NULL': 'notNull',
  };
  return { kind: kinds[match[1] as string] as ConstraintKind, detail: (match[2] ?? '').trim() };
}

export class TransientDbError extends Error {
  override readonly name = 'TransientDbError';
}

export function createDb(d1: D1Database, options: DbOptions = {}): Db {
  const limit = Math.min(options.maxQueries ?? MAX_QUERIES_PER_REQUEST, MAX_QUERIES_PER_REQUEST);
  const used: Usage = { queries: 0, rowsRead: 0, rowsWritten: 0 };

  function count(n: number): void {
    if (used.queries + n > limit) {
      throw new QueryBudgetError(`More than ${limit} queries in one request`);
    }
    used.queries += n;
  }

  function track(meta: D1Meta | undefined): void {
    used.rowsRead += meta?.rows_read ?? 0;
    used.rowsWritten += meta?.rows_written ?? 0;
  }

  function prepare(query: Query): D1PreparedStatement {
    const statement = d1.prepare(query.sql);
    return query.params === undefined || query.params.length === 0
      ? statement
      : statement.bind(...query.params);
  }

  /** Runs `work`; on a transient failure, once more if allowed. A second failure is a TransientDbError. */
  async function attempt<T>(retry: boolean, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!isTransientError(error)) throw error;
      if (!retry) throw new TransientDbError('Database unavailable');
      try {
        return await work();
      } catch (again) {
        if (isTransientError(again)) throw new TransientDbError('Database unavailable');
        throw again;
      }
    }
  }

  async function read<T>(query: Query): Promise<T[]> {
    count(1);
    const result = await attempt(true, () => prepare(query).all<T>());
    track(result.meta);
    return result.results;
  }

  return {
    async first<T>(query: Query): Promise<T | null> {
      return (await read<T>(query))[0] ?? null;
    },
    async all<T>(query: Query): Promise<T[]> {
      if (!hasLimit(query.sql)) throw new QueryBudgetError('Multi-row reads need a LIMIT');
      return read<T>(query);
    },
    async batch<T>(queries: readonly Query[], batchOptions: BatchOptions = {}): Promise<T[][]> {
      if (queries.length === 0) return [];
      count(queries.length);
      const results = await attempt(batchOptions.idempotent === true, () => d1.batch<T>(queries.map(prepare)));
      for (const result of results) track(result.meta);
      return results.map((result) => result.results);
    },
    async run(query: Query, runOptions: BatchOptions = {}): Promise<number> {
      count(1);
      const result = await attempt(runOptions.idempotent === true, () => prepare(query).run());
      track(result.meta);
      return result.meta.changes ?? 0;
    },
    usage(): Usage {
      return { ...used };
    },
  };
}

export interface MetaRow {
  key: string;
  value: string;
  updated_at: number;
}

/** Reads one `meta` row by primary key: 1 row read. */
export function readMeta(db: Db, key: string): Promise<MetaRow | null> {
  return db.first<MetaRow>({
    sql: 'SELECT key, value, updated_at FROM meta WHERE key = ? LIMIT 1',
    params: [key],
  });
}

export { CATALOG_QUERIES, type CatalogQuery } from './catalog-queries.ts';
export { CATALOG_WRITES, type CatalogWrite } from './catalog-writes.ts';
export { ADMIN_QUERIES, ADMIN_WRITES, isAbortedByAssert } from './admin.ts';
export { EXPORT_TABLES, INTERNAL_QUERIES, INTERNAL_WRITES, LIBRARY_DELETE_MANY, type ExportTable } from './internal.ts';
export { DAILY_CHARS, DAILY_ITEMS, LIBRARY_KINDS, LIBRARY_PAGE, LIBRARY_SQL, POPULAR_MAX, POPULAR_MIN_USERS, TOMBSTONE_MS, type LibraryKind } from './library.ts';
export { PHOTOS_PER_USER, PHOTO_DELETE_CHUNK, PHOTO_DELETE_ROUNDS, PHOTOS_DELETE_MANY, PHOTOS_SQL } from './photos.ts';
export { STAT_KEYS, utcDayKey } from './stats.ts';
export { view } from './view.ts';
export { ALERT_CODES, JOBS_QUERIES, JOBS_WRITES, LIBRARY_PURGE_TOMBSTONES, LIBRARY_PURGE_USAGE, type AlertCode } from './jobs.ts';
