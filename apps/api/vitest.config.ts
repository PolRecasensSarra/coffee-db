import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Runs inside workerd with the local wrangler config (ENV=local) and real
// local D1 databases with the migrations applied in the tests.
export default defineConfig(async () => {
  const catalog = await readD1Migrations('../../migrations/catalog');
  const library = await readD1Migrations('../../migrations/library');
  const photos = await readD1Migrations('../../migrations/photos');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: { bindings: { CATALOG_MIGRATIONS: catalog, LIBRARY_MIGRATIONS: library, PHOTOS_MIGRATIONS: photos } },
      }),
    ],
    test: { include: ['test/**/*.test.ts'], exclude: ['test/config.test.ts'] },
  };
});
