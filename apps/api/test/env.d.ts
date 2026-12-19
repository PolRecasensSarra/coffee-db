import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as ApiEnv } from '../src/app.ts';

declare global {
  namespace Cloudflare {
    interface Env extends ApiEnv {
      CATALOG_MIGRATIONS: D1Migration[];
      LIBRARY_MIGRATIONS: D1Migration[];
      PHOTOS_MIGRATIONS: D1Migration[];
    }
  }
}
