import { defineConfig } from 'vite';

export default defineConfig({
  base: '/ws100-tools/addendum-trace/',
  esbuild: {
    jsx: 'automatic',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 8192,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
});
