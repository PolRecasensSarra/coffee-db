import { APP_CHECK_JWKS_URL, createJwksSource } from '@coffee-db/auth';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { createContentWorker, type ContentEnv } from './handler.ts';
import { servePublished } from './published.ts';

/** Bound by coffee-db-admin (see published.ts). */
export class PublishedFiles extends WorkerEntrypoint<ContentEnv> {
  override fetch(request: Request): Promise<Response> {
    return servePublished(request, this.env);
  }
}

export default createContentWorker({ appCheckKeys: createJwksSource(APP_CHECK_JWKS_URL) });
