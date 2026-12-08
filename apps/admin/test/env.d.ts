import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { AdminEnv } from '../src/handler.ts';

declare global {
  namespace Cloudflare {
    interface Env extends AdminEnv {
      CATALOG_MIGRATIONS: D1Migration[];
    }
  }
}
