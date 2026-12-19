import {
  AuthError,
  bearerToken,
  decodeEmulatorIdToken,
  isLocal,
  parseList,
  verifyAppCheck,
  verifyGithubOidc,
  verifyIdToken,
  type IdToken,
} from '@coffee-db/auth';
import { createDb, type Db } from '@coffee-db/db';
import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import type { ApiDeps, Env } from './app.ts';
import { ApiError, forbidden, invalid, unauthorized } from './errors.ts';
import { isLockedDown } from './lockdown.ts';
import type { RouteDef } from './routes.ts';

export type AppEnv = {
  Bindings: Env;
  Variables: {
    token: IdToken | null;
    /** The Firebase app (App Check `sub`) the request came from; null locally. */
    appId: string | null;
    db: Db;
    /** The personal-library D1 (block 21.2). */
    library: Db;
    /** Users' own coffee photos (card BumxdFXf). */
    photos: Db;
    route: RouteDef;
    startedAt: number;
  };
};

export type Ctx = Context<AppEnv>;

/** The signed-in user; only call it in `user` or `verifiedUser` routes. */
export function tokenOf(c: Ctx): IdToken {
  const token = c.get('token');
  if (token === null) throw unauthorized();
  return token;
}

async function checkAppCheck(c: Ctx, deps: ApiDeps): Promise<void> {
  // Local development (wrangler dev + Auth emulator) has no App Check.
  if (isLocal(c.env.ENV)) return;
  const token = c.req.header('X-Firebase-AppCheck');
  if (token === undefined || token === '') throw unauthorized();
  try {
    const payload = await verifyAppCheck(token, {
      keys: deps.appCheckKeys,
      projectNumber: c.env.FIREBASE_PROJECT_NUMBER,
      allowedApps: parseList(c.env.APP_CHECK_APPS),
      now: Math.floor(deps.now() / 1000),
    });
    c.set('appId', typeof payload.sub === 'string' ? payload.sub : null);
  } catch (error) {
    if (error instanceof AuthError) throw unauthorized();
    throw error;
  }
}

async function checkIdToken(c: Ctx, deps: ApiDeps): Promise<IdToken> {
  const raw = bearerToken(c.req.raw);
  if (raw === null) throw unauthorized();
  const now = Math.floor(deps.now() / 1000);
  try {
    // Unsigned emulator tokens only ever count with ENV=local (Principle 3.5).
    if (isLocal(c.env.ENV)) {
      try {
        return decodeEmulatorIdToken(raw, c.env.FIREBASE_PROJECT_ID, now);
      } catch {
        // Not an emulator token: verify it as a real one.
      }
    }
    return await verifyIdToken(raw, { keys: deps.idTokenKeys, projectId: c.env.FIREBASE_PROJECT_ID, now });
  } catch (error) {
    if (error instanceof AuthError) throw unauthorized();
    throw error;
  }
}

async function checkInternal(c: Ctx, deps: ApiDeps, route: RouteDef): Promise<void> {
  const token = bearerToken(c.req.raw);
  if (token === null) throw unauthorized();
  // The environment's list, narrowed to the route's own workflows.
  const enabled = parseList(c.env.GITHUB_OIDC_WORKFLOWS);
  const workflows = route.workflows === undefined ? enabled : enabled.filter((file) => route.workflows?.includes(file));
  if (workflows.length === 0) throw unauthorized();
  try {
    await verifyGithubOidc(token, {
      keys: deps.githubKeys,
      audience: `coffee-db-api-${c.env.ENV}`,
      repository: c.env.GITHUB_REPOSITORY,
      workflows,
      now: Math.floor(deps.now() / 1000),
    });
  } catch (error) {
    if (error instanceof AuthError) throw unauthorized();
    throw error;
  }
}

async function rateLimit(c: Ctx, key: string): Promise<void> {
  const { success } = await c.env.USER_LIMIT.limit({ key });
  if (!success) throw new ApiError(429, 'rateLimited', 'Too many requests. Try again in a minute.');
}

/**
 * Every request, in this order (block 5.2): App Check → ID token
 * (`email_verified` for `verifiedUser`) → rate limit → lockdown for user
 * writes → the handler (validation, logic, one batch) → a log line without
 * personal data. The first refusal answers; nothing touches D1 before the
 * tokens are checked.
 */
export function pipeline(deps: ApiDeps, route: RouteDef): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('route', route);
    c.set('startedAt', deps.now());
    c.set('token', null);
    c.set('appId', null);
    c.set('db', createDb(c.env.DB, { maxQueries: route.maxQueries }));
    c.set('library', createDb(c.env.LIBRARY, { maxQueries: route.maxQueries }));
    c.set('photos', createDb(c.env.PHOTOS, { maxQueries: route.maxQueries }));

    if (route.level === 'internal') {
      await checkInternal(c, deps, route);
    } else if (route.level === 'public') {
      await rateLimit(c, `ip:${c.req.header('CF-Connecting-IP') ?? 'unknown'}`);
    } else {
      await checkAppCheck(c, deps);
      const token = await checkIdToken(c, deps);
      if (route.level === 'verifiedUser' && !token.emailVerified) throw forbidden('Verify your email first.');
      c.set('token', token);
      await rateLimit(c, `uid:${token.uid}`);
      if (route.write && (await isLockedDown(c.get('db'), deps.lockdown, deps.now()))) {
        throw new ApiError(503, 'lockdown', 'Remembrew is read-only for a while. Try again later.');
      }
    }
    if (route.maxBody === 0 && c.req.raw.body !== null && c.req.method !== 'GET') {
      // A body where none is expected is refused, not ignored.
      const length = Number(c.req.header('Content-Length') ?? '0');
      if (length > 0) throw new ApiError(413, 'tooLarge', 'This request takes no body.');
    }
    await next();
  };
}

/** Reads the body up to the route's maximum, never more (413), as bytes. */
export async function readBody(c: Ctx): Promise<Uint8Array> {
  const max = c.get('route').maxBody;
  const declared = Number(c.req.header('Content-Length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > max) throw new ApiError(413, 'tooLarge', 'The request is too large.');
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
      throw new ApiError(413, 'tooLarge', 'The request is too large.');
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

/** Explains what is wrong by field path only: the values are never echoed. */
export function describeIssues(error: z.ZodError): string {
  const paths = error.issues.slice(0, 5).map((issue) => (issue.path.length === 0 ? '(body)' : issue.path.join('.')));
  return `Check these fields: ${[...new Set(paths)].join(', ')}.`;
}

/** JSON body through a strict Zod schema (block 5.2, step 5). */
export async function readJson<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.output<S>> {
  const type = c.req.header('Content-Type') ?? '';
  if (!/^application\/json\b/i.test(type)) throw new ApiError(415, 'invalid', 'Send JSON.');
  const bytes = await readBody(c);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    throw invalid('The body is not valid JSON.');
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalid(describeIssues(parsed.error));
  return parsed.data;
}

/** Query parameters through a strict Zod schema; a repeated or unknown one is invalid. */
export function readQuery<S extends z.ZodType>(c: Ctx, schema: S): z.output<S> {
  const all = c.req.queries();
  const flat: Record<string, string> = {};
  for (const [key, values] of Object.entries(all)) {
    if (values.length !== 1) throw invalid(`Repeated parameter: ${key.slice(0, 40)}.`);
    flat[key] = values[0] as string;
  }
  const parsed = schema.safeParse(flat);
  if (!parsed.success) throw invalid(describeIssues(parsed.error));
  return parsed.data;
}
