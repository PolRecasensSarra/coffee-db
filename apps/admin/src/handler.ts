import { AuthError, isLocal, verifyAccess, type KeySource } from '@coffee-db/auth';

/**
 * coffee-db-admin (plan Part 0-A, block 3): the admin panel on its own
 * origin. Cloudflare Access sits in front; this Worker checks Access's
 * signed header again on every request (run_worker_first: true), so the
 * panel stays closed even if Access were switched off by mistake.
 * `/v1/admin/*` and the panel itself arrive in blocks 5 and 12.
 */

export interface AdminEnv {
  ENV: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export interface AdminDeps {
  accessKeys(teamDomain: string): KeySource;
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function deny(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json', ...SECURITY_HEADERS },
  });
}

export async function handleAdmin(request: Request, env: AdminEnv, deps: AdminDeps): Promise<Response> {
  if (!isLocal(env.ENV)) {
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (token === null || token === '') return deny(403, 'forbidden');
    try {
      await verifyAccess(token, {
        keys: deps.accessKeys(env.ACCESS_TEAM_DOMAIN),
        teamDomain: env.ACCESS_TEAM_DOMAIN,
        audience: env.ACCESS_AUD,
      });
    } catch (error) {
      if (error instanceof AuthError) return deny(403, 'forbidden');
      throw error;
    }
  }
  const { pathname } = new URL(request.url);
  if (pathname.startsWith('/v1/')) return deny(404, 'not_found');
  const asset = await env.ASSETS.fetch(request);
  const response = new Response(asset.body, asset);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
}

export function createAdminWorker(deps: AdminDeps): ExportedHandler<AdminEnv> {
  return {
    async fetch(request, env) {
      try {
        return await handleAdmin(request as unknown as Request, env, deps);
      } catch {
        return deny(500, 'internal');
      }
    },
  } as ExportedHandler<AdminEnv>;
}
