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
        // CONTENT is another Worker: here it has nothing, and the tests that need it pass their own.
        miniflare: { bindings: { CATALOG_MIGRATIONS: catalog }, serviceBindings: { CONTENT: () => new Response(null, { status: 404 }) } },
      }),
    ],
    test: { include: ['test/**/*.test.ts'], exclude: ['test/admin.test.ts'] },
  };
});
