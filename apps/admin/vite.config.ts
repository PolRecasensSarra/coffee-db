import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The panel is static files the Worker serves from public/ under a strict CSP:
// nothing inline (no preload polyfill, no data: assets) and no source maps.
export default defineConfig({
  root: 'panel',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../public',
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    sourcemap: false,
  },
});
