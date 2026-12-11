/**
 * The published files for another Worker of the account, over a service
 * binding (the admin panel's catalog export). A named entrypoint has no public
 * address, so this is not a way around App Check: only a Worker deployed with
 * the binding can call it, and coffee-db-admin asks for the admin first.
 */
import type { ContentEnv } from './handler.ts';

export function servePublished(request: Request, env: Pick<ContentEnv, 'ASSETS'>): Promise<Response> {
  const { pathname } = new URL(request.url);
  const published = pathname.startsWith('/data/') || pathname.startsWith('/img/');
  if (request.method !== 'GET' || !published) return Promise.resolve(new Response(null, { status: 404 }));
  return env.ASSETS.fetch(request);
}
