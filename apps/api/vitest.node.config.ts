import { defineConfig } from 'vitest/config';

// Config checks that read wrangler.jsonc from disk run in Node.
export default defineConfig({ test: { include: ['test/config.test.ts'] } });
