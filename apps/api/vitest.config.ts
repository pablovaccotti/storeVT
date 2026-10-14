import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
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
});
