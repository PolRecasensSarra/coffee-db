/**
 * Request and response helpers of the admin API. Errors keep the panel's
 * shape since block 3: `{ "error": "<code>", …extra }`.
 */
import type { Db } from '@coffee-db/db';
import type { IdToken } from '@coffee-db/auth';
import type { Context } from 'hono';
import type { z } from 'zod';
import type { AdminEnv } from './handler.ts';
import type { AdminRoute } from './routes.ts';

export type AdminAppEnv = {
  Bindings: AdminEnv;
  Variables: { token: IdToken; db: Db; route: AdminRoute; startedAt: number };
};
export type AdminCtx = Context<AdminAppEnv>;

export type Status = 400 | 401 | 403 | 404 | 405 | 409 | 413 | 415 | 428 | 429 | 500 | 503;

export class AdminError extends Error {
  constructor(
    readonly status: Status,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const notFound = () => new AdminError(404, 'not_found');
export const badRequest = (fields?: string[]) => new AdminError(400, 'bad_request', fields === undefined ? {} : { fields });
export const conflict = (extra: Record<string, unknown> = {}) => new AdminError(409, 'conflict', extra);

/** Reads the body up to the route's maximum (413 above it). */
export async function readBytes(c: AdminCtx): Promise<Uint8Array> {
  const max = c.get('route').maxBody;
  const declared = Number(c.req.header('Content-Length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > max) throw new AdminError(413, 'too_large');
  const reader = c.req.raw.body?.getReader();
  if (reader === undefined) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new AdminError(413, 'too_large');
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function fieldsOf(error: z.ZodError): string[] {
  return [...new Set(error.issues.slice(0, 5).map((issue) => (issue.path.length === 0 ? '(body)' : issue.path.join('.'))))];
}

/** JSON through a strict Zod schema; the answer names the wrong fields, never their values. */
export async function readJson<S extends z.ZodType>(c: AdminCtx, schema: S): Promise<z.output<S>> {
  return parseJson(c, await readBytes(c), schema);
}

/** The same, for a body that may be left out: undefined when there is none. */
export async function readOptionalJson<S extends z.ZodType>(c: AdminCtx, schema: S): Promise<z.output<S> | undefined> {
  const bytes = await readBytes(c);
  return bytes.byteLength === 0 ? undefined : parseJson(c, bytes, schema);
}

function parseJson<S extends z.ZodType>(c: AdminCtx, bytes: Uint8Array, schema: S): z.output<S> {
  if (!/^application\/json\b/i.test(c.req.header('Content-Type') ?? '')) throw new AdminError(415, 'send_json');
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    throw badRequest();
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw badRequest(fieldsOf(parsed.error));
  return parsed.data;
}

export function readQuery<S extends z.ZodType>(c: AdminCtx, schema: S): z.output<S> {
  const flat: Record<string, string> = {};
  for (const [key, values] of Object.entries(c.req.queries())) {
    if (values.length !== 1) throw badRequest([key.slice(0, 40)]);
    flat[key] = values[0] as string;
  }
  const parsed = schema.safeParse(flat);
  if (!parsed.success) throw badRequest(fieldsOf(parsed.error));
  return parsed.data;
}

/**
 * Editing needs `If-Match: <updated_at>` of the version the admin saw
 * (block 5.6): 428 without it; a 409 later if the row changed meanwhile.
 */
export function ifMatch(c: AdminCtx): number {
  const raw = (c.req.header('If-Match') ?? '').replace(/^W\//, '').replace(/"/g, '').trim();
  if (raw === '') throw new AdminError(428, 'if_match_required');
  if (!/^\d{1,15}$/.test(raw)) throw badRequest(['If-Match']);
  return Number(raw);
}

/** A path id that must be a UUID v7. */
export function idParam(c: AdminCtx, name = 'id'): string {
  const id = c.req.param(name) ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw notFound();
  return id;
}
