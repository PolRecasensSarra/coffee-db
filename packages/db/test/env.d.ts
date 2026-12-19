import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      LIBRARY: D1Database;
      PHOTOS: D1Database;
      CATALOG_MIGRATIONS: D1Migration[];
      LIBRARY_MIGRATIONS: D1Migration[];
      PHOTOS_MIGRATIONS: D1Migration[];
    }
  }
}
