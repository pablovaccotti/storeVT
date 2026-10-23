import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const apiProxyTarget = process.env['VITE_API_PROXY_TARGET'] ?? 'http://localhost:3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: apiProxyTarget, changeOrigin: true },
      '/uploads': { target: apiProxyTarget, changeOrigin: true },
    },
  },
  preview: { port: 5173 },
  resolve: {
    alias: {
      '@tienda-saas/shared': path.resolve(
        import.meta.dirname,
        '../../packages/shared/src/index.ts',
      ),
      '@tienda-saas/validation': path.resolve(
        import.meta.dirname,
        '../../packages/validation/src/index.ts',
      ),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts'],
  },
});
