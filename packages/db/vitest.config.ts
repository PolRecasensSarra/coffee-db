import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run inside workerd with a real local D1 (same SQLite engine as D1).
export default defineConfig(async () => {
  const catalog = await readD1Migrations('../../migrations/catalog');
  const library = await readD1Migrations('../../migrations/library');
  return {
    plugins: [
      cloudflareTest({
        miniflare: {
          compatibilityDate: '2026-12-01',
          d1Databases: ['DB', 'LIBRARY'],
          bindings: { CATALOG_MIGRATIONS: catalog, LIBRARY_MIGRATIONS: library },
        },
      }),
    ],
    test: { include: ['test/**/*.test.ts'] },
  };
});
