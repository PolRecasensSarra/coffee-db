import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The entry files only read arguments and call lib/.
    coverage: { include: ['lib/**/*.ts'], thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 } },
  },
});
