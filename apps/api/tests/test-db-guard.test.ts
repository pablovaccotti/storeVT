import { describe, expect, it } from 'vitest';
import {
  assertTestDatabaseActive,
  isAllowedTestDatabaseName,
  resolveTestDatabaseUrl,
  TEST_DATABASE_CONCURRENCY_NAME,
  TEST_DATABASE_RESERVED_NAME,
  TEST_DB_GUARD_ENV,
  testGuardMarker,
} from './test-db.js';

function databaseUrl(name: string, host = 'db.local'): string {
  return `postgresql://${host}:5432/${name}?schema=public`;
}

describe('guardia de nombre de base de pruebas', () => {
  it('acepta exclusivamente los nombres autorizados', () => {
    expect(isAllowedTestDatabaseName(TEST_DATABASE_RESERVED_NAME)).toBe(true);
    expect(isAllowedTestDatabaseName(TEST_DATABASE_CONCURRENCY_NAME)).toBe(true);
  });

  it('rechaza DEV, nombres parecidos y cualquier otro nombre', () => {
    for (const name of [
      'ecommerce_saas_dev',
      '',
      'ecommerce_saas_test2',
      'ecommerce_saas_test_extra',
      'ecommerce_saas_concurrency_test_extra',
      'ecommerce_saas_concurrency_test2',
      'ecommerce_saas_CONCURRENCY_TEST',
      'ecommerce_saas_test/dev',
    ]) {
      expect(isAllowedTestDatabaseName(name), name).toBe(false);
    }
  });
});

describe('resolveTestDatabaseUrl', () => {
  it('falla de forma cerrada si TEST_DATABASE_URL falta o está vacía', () => {
    expect(() => resolveTestDatabaseUrl({})).toThrow(/TEST_DATABASE_URL no está definida/);
    expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: '   ' })).toThrow(
      /TEST_DATABASE_URL no está definida/,
    );
  });

  it('acepta la base reservada existente y la base descartable autorizada', () => {
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: databaseUrl(TEST_DATABASE_RESERVED_NAME),
      }),
    ).toBe(databaseUrl(TEST_DATABASE_RESERVED_NAME));
    expect(
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: databaseUrl(TEST_DATABASE_CONCURRENCY_NAME),
      }),
    ).toBe(databaseUrl(TEST_DATABASE_CONCURRENCY_NAME));
  });

  it('rechaza DEV y nombres que no coinciden de forma exacta', () => {
    for (const name of [
      'ecommerce_saas_dev',
      'ecommerce_saas_test_extra',
      'ecommerce_saas_concurrency_test_extra',
      'ecommerce_saas_concurrency_test2',
    ]) {
      expect(() => resolveTestDatabaseUrl({ TEST_DATABASE_URL: databaseUrl(name) }), name).toThrow(
        /nombres autorizados/,
      );
    }
  });

  it('rechaza protocolos ajenos a PostgreSQL y URLs sin nombre de base', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: 'https://db.local/ecommerce_saas_concurrency_test',
      }),
    ).toThrow(/protocolo postgres/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://db.local:5432' }),
    ).toThrow(/no incluye nombre de base de datos/);
  });

  it('rechaza una colisión ambigua entre DATABASE_URL y TEST_DATABASE_URL', () => {
    expect(() =>
      resolveTestDatabaseUrl({
        DATABASE_URL: databaseUrl(TEST_DATABASE_CONCURRENCY_NAME, 'primary.local'),
        TEST_DATABASE_URL: databaseUrl(TEST_DATABASE_CONCURRENCY_NAME, 'replica.local'),
      }),
    ).toThrow(/configuración ambigua/);
  });

  it('acepta que DATABASE_URL ya apunte a la misma URL de pruebas', () => {
    const url = databaseUrl(TEST_DATABASE_CONCURRENCY_NAME);
    expect(() =>
      resolveTestDatabaseUrl({
        DATABASE_URL: url,
        TEST_DATABASE_URL: url,
      }),
    ).not.toThrow();
  });
});

describe('assertTestDatabaseActive', () => {
  it('acepta ambas bases autorizadas con el guard marcado', () => {
    for (const name of [TEST_DATABASE_RESERVED_NAME, TEST_DATABASE_CONCURRENCY_NAME]) {
      const url = databaseUrl(name);
      expect(() =>
        assertTestDatabaseActive({
          [TEST_DB_GUARD_ENV]: testGuardMarker(),
          TEST_DATABASE_URL: url,
          DATABASE_URL: url,
        }),
      ).not.toThrow();
    }
  });

  it('rechaza el guard ausente o con un marcador distinto', () => {
    expect(() =>
      assertTestDatabaseActive({
        DATABASE_URL: databaseUrl(TEST_DATABASE_CONCURRENCY_NAME),
      }),
    ).toThrow(/Guardia de base de pruebas no superado/);
    expect(() =>
      assertTestDatabaseActive({
        [TEST_DB_GUARD_ENV]: 'ok:otra_base',
        DATABASE_URL: databaseUrl(TEST_DATABASE_CONCURRENCY_NAME),
      }),
    ).toThrow(/Guardia de base de pruebas no superado/);
  });

  it('rechaza DEV y cualquier base no autorizada aunque el guard esté marcado', () => {
    for (const name of [
      'ecommerce_saas_dev',
      'ecommerce_saas_test_extra',
      'ecommerce_saas_concurrency_test_extra',
    ]) {
      expect(() =>
        assertTestDatabaseActive({
          [TEST_DB_GUARD_ENV]: testGuardMarker(),
          TEST_DATABASE_URL: databaseUrl(name),
          DATABASE_URL: databaseUrl(name),
        }),
      ).toThrow(/nombres autorizados/);
    }
  });

  it('rechaza TEST_DATABASE_URL ausente', () => {
    expect(() =>
      assertTestDatabaseActive({
        [TEST_DB_GUARD_ENV]: testGuardMarker(),
        DATABASE_URL: databaseUrl(TEST_DATABASE_CONCURRENCY_NAME),
      }),
    ).toThrow(/TEST_DATABASE_URL no está definida/);
  });

  it('rechaza una DATABASE_URL ausente, inválida o distinta de la declarada', () => {
    const url = databaseUrl(TEST_DATABASE_CONCURRENCY_NAME);
    expect(() =>
      assertTestDatabaseActive({
        [TEST_DB_GUARD_ENV]: testGuardMarker(),
        TEST_DATABASE_URL: url,
      }),
    ).toThrow(/no coincide con la base de pruebas autorizada/);
    expect(() =>
      assertTestDatabaseActive({
        [TEST_DB_GUARD_ENV]: testGuardMarker(),
        TEST_DATABASE_URL: url,
        DATABASE_URL: 'no-es-una-url',
      }),
    ).toThrow(/no es una URL válida/);
    expect(() =>
      assertTestDatabaseActive({
        [TEST_DB_GUARD_ENV]: testGuardMarker(),
        TEST_DATABASE_URL: url,
        DATABASE_URL: databaseUrl(TEST_DATABASE_RESERVED_NAME),
      }),
    ).toThrow(/no coincide con la base de pruebas autorizada/);
  });
});
