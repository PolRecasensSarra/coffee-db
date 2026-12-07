/**
 * coffee-db-admin (plan Part 0-A, block 3): the admin panel on its own
 * origin, with a strict CSP. Cloudflare Access is not used: the Zero Trust
 * Free plan asks for a payment method (checked 2026-12-07), so the panel is
 * protected like the API: Firebase ID token + `ADMIN_UIDS` on every
 * `/v1/admin/*` call (blocks 3 and 5). Today it only serves a placeholder.
 */

export interface AdminEnv {
  ENV: string;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
};

function json(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json', ...SECURITY_HEADERS },
  });
}

export async function handleAdmin(request: Request, env: AdminEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  // Deny by default: the admin API arrives in block 5.
  if (pathname.startsWith('/v1/')) return json(404, 'not_found');
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, 'method_not_allowed');
  const asset = await env.ASSETS.fetch(request);
  const response = new Response(asset.body, asset);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
}

export const adminWorker = {
  async fetch(request: Request, env: AdminEnv): Promise<Response> {
    try {
      return await handleAdmin(request, env);
    } catch {
      return json(500, 'internal');
    }
  },
};
