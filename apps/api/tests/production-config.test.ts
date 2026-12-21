import { describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env.js';
import {
  assertProductionConfigReady,
  productionConfigIssues,
  ProductionConfigError,
} from '../src/config/production.js';

function productionEnv(overrides: Record<string, string> = {}) {
  return envSchema.parse({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://app:super-secreta@db.example.com:5432/tienda',
    CORS_ORIGIN: 'https://admin.tienda.example',
    STOREFRONT_PUBLIC_URL: 'https://tienda.example',
    EMAIL_PROVIDER: 'none',
    ...overrides,
  });
}

describe('configuración de arranque de producción', () => {
  it('no aplica reglas de producción en desarrollo/test', () => {
    const env = envSchema.parse({
      NODE_ENV: 'test',
      DATABASE_URL: '',
      CORS_ORIGIN: 'http://localhost:5173',
      EMAIL_PROVIDER: 'mock',
    });
    expect(productionConfigIssues(env)).toEqual([]);
    expect(() => assertProductionConfigReady(env)).not.toThrow();
  });

  it('acepta una configuración pública válida en producción', () => {
    const env = productionEnv();
    expect(productionConfigIssues(env)).toEqual([]);
    expect(() => assertProductionConfigReady(env)).not.toThrow();
  });

  it('exige DATABASE_URL PostgreSQL en producción', () => {
    expect(productionConfigIssues(productionEnv({ DATABASE_URL: '' }))).toContain(
      'DATABASE_URL es obligatoria en producción',
    );
    expect(
      productionConfigIssues(productionEnv({ DATABASE_URL: 'mysql://db.example.com/tienda' })),
    ).toContain('DATABASE_URL debe ser una URL PostgreSQL válida');
    expect(productionConfigIssues(productionEnv({ DATABASE_URL: 'no-es-url' }))).toContain(
      'DATABASE_URL debe ser una URL PostgreSQL válida',
    );
  });

  it('exige HTTPS público para CORS y storefront', () => {
    expect(
      productionConfigIssues(productionEnv({ CORS_ORIGIN: 'http://admin.tienda.example' })),
    ).toContain('CORS_ORIGIN debe usar https en producción');
    expect(
      productionConfigIssues(productionEnv({ CORS_ORIGIN: 'https://localhost:5173' })),
    ).toContain('CORS_ORIGIN no puede apuntar a localhost en producción');
    expect(
      productionConfigIssues(productionEnv({ STOREFRONT_PUBLIC_URL: 'http://tienda.example' })),
    ).toContain('STOREFRONT_PUBLIC_URL debe usar https en producción');
    expect(
      productionConfigIssues(productionEnv({ STOREFRONT_PUBLIC_URL: 'https://127.0.0.1:5173' })),
    ).toContain('STOREFRONT_PUBLIC_URL no puede apuntar a localhost en producción');
    expect(
      productionConfigIssues({ ...productionEnv(), STOREFRONT_PUBLIC_URL: 'no-es-url' }),
    ).toContain('STOREFRONT_PUBLIC_URL debe ser una URL válida');
  });

  it('rechaza otras formas locales y de loopback en URLs públicas', () => {
    const localHosts = [
      'https://0.0.0.0:5173',
      'https://localhost.:5173',
      'https://127.0.0.2:5173',
      'https://[::]:5173',
      'https://[::ffff:127.0.0.1]:5173',
      'https://app.localhost:5173',
    ];
    for (const value of localHosts) {
      expect(productionConfigIssues(productionEnv({ CORS_ORIGIN: value }))).toContain(
        'CORS_ORIGIN no puede apuntar a localhost en producción',
      );
      expect(productionConfigIssues(productionEnv({ STOREFRONT_PUBLIC_URL: value }))).toContain(
        'STOREFRONT_PUBLIC_URL no puede apuntar a localhost en producción',
      );
    }
  });

  it('rechaza el proveedor mock en producción sin exponer la URL de base', () => {
    const env = productionEnv({ EMAIL_PROVIDER: 'mock' });
    let error: unknown;
    try {
      assertProductionConfigReady(env);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ProductionConfigError);
    expect(String(error)).toContain('EMAIL_PROVIDER no puede ser mock en producción');
    expect(String(error)).not.toContain('super-secreta');
  });
});
