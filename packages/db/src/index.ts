/**
 * The only way into D1 (Principle 1, rule 15). Every statement goes through
 * here so the rows D1 reports as read and written are added up per request,
 * and the 50-queries-per-request limit fails loudly in tests instead of in
 * production.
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

type Value = string | number | null | ArrayBuffer;

/** Statements must be static text with `?` placeholders (Principle 3.3). */
export interface Query {
  sql: string;
  params?: readonly Value[];
}

export interface Db {
  first<T>(query: Query): Promise<T | null>;
  all<T>(query: Query): Promise<T[]>;
  /** One atomic batch for one action (Principle 1, rule 13). */
  batch(queries: readonly Query[]): Promise<void>;
  usage(): Usage;
}

/** Rule 7: every read that can return several rows carries a LIMIT. */
export function hasLimit(sql: string): boolean {
  return /\blimit\s+(\?|\d+)/i.test(sql);
}

export function createDb(d1: D1Database): Db {
  const used: Usage = { queries: 0, rowsRead: 0, rowsWritten: 0 };

  function count(n: number): void {
    if (used.queries + n > MAX_QUERIES_PER_REQUEST) {
      throw new QueryBudgetError(`More than ${MAX_QUERIES_PER_REQUEST} queries in one request`);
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

  return {
    async first<T>(query: Query): Promise<T | null> {
      count(1);
      const result = await prepare(query).all<T>();
      track(result.meta);
      return result.results[0] ?? null;
    },
    async all<T>(query: Query): Promise<T[]> {
      if (!hasLimit(query.sql)) throw new QueryBudgetError('Multi-row reads need a LIMIT');
      count(1);
      const result = await prepare(query).all<T>();
      track(result.meta);
      return result.results;
    },
    async batch(queries: readonly Query[]): Promise<void> {
      if (queries.length === 0) return;
      count(queries.length);
      const results = await d1.batch(queries.map(prepare));
      for (const result of results) track(result.meta);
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
