import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Block 12: the panel's screens in jsdom, with a fake API client.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['panel/test/**/*.test.tsx'],
    setupFiles: ['panel/test/setup.ts'],
    coverage: {
      include: ['panel/src/**/*.{ts,tsx}'],
      exclude: ['panel/src/main.tsx', 'panel/src/env.d.ts'],
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
