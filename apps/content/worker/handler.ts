import { AuthError, isLocal, parseList, verifyAppCheck, type KeySource } from '@coffee-db/auth';

/**
 * coffee-db-content (plan Part 0-A). Static files are served before any code,
 * so only the paths listed in `run_worker_first` reach this handler: today
 * `/data/*`, the app's data, which needs a valid App Check token. No D1
 * binding: it only checks signatures. The web session cookie arrives in
 * block 9.
 */

export interface ContentEnv {
  ENV: string;
  FIREBASE_PROJECT_NUMBER: string;
  /** Firebase app ids allowed to download `/data/*`, comma-separated. */
  APP_CHECK_APPS: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export interface ContentDeps {
  appCheckKeys: KeySource;
}

function deny(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function handleContent(request: Request, env: ContentEnv, deps: ContentDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/data/')) return env.ASSETS.fetch(request);

  if (request.method !== 'GET' && request.method !== 'HEAD') return deny(405, 'method_not_allowed');
  if (!isLocal(env.ENV)) {
    const token = request.headers.get('X-Firebase-AppCheck');
    if (token === null || token === '') return deny(401, 'unauthorized');
    try {
      await verifyAppCheck(token, {
        keys: deps.appCheckKeys,
        projectNumber: env.FIREBASE_PROJECT_NUMBER,
        allowedApps: parseList(env.APP_CHECK_APPS),
      });
    } catch (error) {
      if (error instanceof AuthError) return deny(401, 'unauthorized');
      throw error;
    }
  }
  const asset = await env.ASSETS.fetch(request);
  const response = new Response(asset.body, asset);
  // Behind App Check: browsers may keep it, shared caches never.
  response.headers.set('Cache-Control', 'private, max-age=300');
  return response;
}

export function createContentWorker(deps: ContentDeps): ExportedHandler<ContentEnv> {
  return {
    async fetch(request, env) {
      try {
        return await handleContent(request as unknown as Request, env, deps);
      } catch {
        return deny(500, 'internal');
      }
    },
  } as ExportedHandler<ContentEnv>;
}
