import dotenv from 'dotenv';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Los tests de la API exigen Postgres real (D17). Se carga el .env de la raíz
// del repo; en CI la DATABASE_URL ya viene del entorno (dotenv no la pisa).
dotenv.config({ path: path.resolve(import.meta.dirname, '../../.env') });

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Guardia de base de pruebas (D31): redirige DATABASE_URL a
    // TEST_DATABASE_URL y aborta la suite si falta o es ambigua.
    setupFiles: ['./tests/setup.ts'],
    // Los archivos comparten una misma base: se ejecutan en un solo worker
    // para que las limpiezas (beforeEach) no se pisen entre sí (D17).
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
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
