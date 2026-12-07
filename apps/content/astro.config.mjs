import { defineConfig } from 'astro/config';

// Static build into dist/, served by the coffee-db-content Worker
// (wrangler.jsonc: assets.directory).
export default defineConfig({
  output: 'static',
});
