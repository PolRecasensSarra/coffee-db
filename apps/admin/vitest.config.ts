import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The admin routes run inside workerd with a real local D1 (the catalog
// migrations, which coffee-db-api owns). Block 3's guard tests run in Node.
export default defineConfig(async () => {
  const catalog = await readD1Migrations('../../migrations/catalog');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: { bindings: { CATALOG_MIGRATIONS: catalog } },
      }),
    ],
    test: { include: ['test/**/*.test.ts'], exclude: ['test/admin.test.ts'] },
  };
});
