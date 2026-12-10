import { defineConfig } from 'vitest/config';

// Block 3: who gets in (guards, second factor, panel, config), no D1.
export default defineConfig({ test: { include: ['test/admin.test.ts'] } });
