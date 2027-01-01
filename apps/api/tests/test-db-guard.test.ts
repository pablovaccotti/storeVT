import { describe, expect, it } from 'vitest';
import {
  assertTestDatabaseActive,
  expectedSchemaForProfile,
  isAllowedTestDatabaseName,
  resolveTestDatabaseTarget,
  resolveTestDatabaseUrl,
  TEST_DATABASE_CONCURRENCY_NAME,
  TEST_DATABASE_RESERVED_NAME,
  VALIDATION_DATABASE_NAME,
  TEST_DB_GUARD_ENV,
  TEST_DB_LOCK_ENV,
  TEST_DB_RUN_ID_ENV,
  TEST_DB_CI_SERVICE_CONTAINER_ID_ENV,
  TEST_DB_EXPECTED_SYSTEM_IDENTIFIER_ENV,
  testDbLockMarker,
  testGuardMarker,
  type TestDatabaseProfile,
} from './test-db.js';

const runId = '93ee3b6b-1d92-4a1f-9f22-3a469e62e4e6';

function databaseUrl(
  name = TEST_DATABASE_RESERVED_NAME,
  profile: TestDatabaseProfile = 'local-isolated',
  host = profile === 'ci-ephemeral' ? 'localhost' : '127.0.0.1',
  port = profile === 'local-isolated' ? 5433 : profile === 'isolated-validation' ? 5434 : 5432,
  username = profile === 'local-isolated'
    ? 'tienda_test'
    : profile === 'isolated-validation'
      ? 'storevt_b7_user'
      : 'postgres',
): string {
  return `postgresql://${username}:test-password@${host}:${port}/${name}?schema=public`;
}

function configuredEnv(
  profile: TestDatabaseProfile = 'local-isolated',
  url = databaseUrl(
    profile === 'isolated-validation' ? VALIDATION_DATABASE_NAME : TEST_DATABASE_RESERVED_NAME,
    profile,
  ),
): NodeJS.ProcessEnv {
  return {
    TEST_DB_PROFILE: profile,
    TEST_DATABASE_URL: url,
    DATABASE_URL: url,
    CI: profile === 'ci-ephemeral' ? 'true' : undefined,
    GITHUB_ACTIONS: profile === 'ci-ephemeral' ? 'true' : undefined,
    [TEST_DB_CI_SERVICE_CONTAINER_ID_ENV]:
      profile !== 'local-isolated' ? '0123456789abcdef0123456789abcdef' : undefined,
    [TEST_DB_EXPECTED_SYSTEM_IDENTIFIER_ENV]:
      profile !== 'local-isolated' ? '123456789' : undefined,
  };
}

describe('guardia de perfiles de base de pruebas', () => {
  it('reconoce solo los nombres de base permitidos', () => {
    expect(isAllowedTestDatabaseName(TEST_DATABASE_RESERVED_NAME)).toBe(true);
    expect(isAllowedTestDatabaseName(VALIDATION_DATABASE_NAME)).toBe(true);
    expect(isAllowedTestDatabaseName(TEST_DATABASE_CONCURRENCY_NAME)).toBe(false);
    expect(isAllowedTestDatabaseName('ecommerce_saas_dev')).toBe(false);
    expect(isAllowedTestDatabaseName('ecommerce_saas_test_extra')).toBe(false);
  });

  it('falla cerrado si faltan el perfil o la URL', () => {
    expect(() => resolveTestDatabaseUrl({})).toThrow(/TEST_DB_PROFILE/);
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DB_PROFILE: 'local-isolated', TEST_DATABASE_URL: ' ' }),
    ).toThrow(/TEST_DATABASE_URL no está definida/);
  });

  it('acepta los perfiles locales, efímeros y de validación solo en su contexto', () => {
    expect(resolveTestDatabaseTarget(configuredEnv()).profile).toBe('local-isolated');
    expect(resolveTestDatabaseTarget(configuredEnv('ci-ephemeral')).profile).toBe('ci-ephemeral');
    const isolatedTarget = resolveTestDatabaseTarget(configuredEnv('isolated-validation'));
    expect(isolatedTarget).toMatchObject({
      profile: 'isolated-validation',
      host: '127.0.0.1',
      port: 5434,
      username: 'storevt_b7_user',
      database: VALIDATION_DATABASE_NAME,
    });
    expect(() =>
      resolveTestDatabaseTarget({
        ...configuredEnv('ci-ephemeral'),
        GITHUB_ACTIONS: undefined,
      }),
    ).toThrow(/GitHub Actions/);
  });

  it('mantiene expectativas de esquema separadas por perfil', () => {
    const local = expectedSchemaForProfile('local-isolated');
    const ci = expectedSchemaForProfile('ci-ephemeral');
    const isolated = expectedSchemaForProfile('isolated-validation');
    // Reflecta el esquema real esperado tras las migraciones autoradas: los
    // perfiles efímeros comparten la base completa y local-isolated conserva
    // una migración histórica menos.
    expect(local).toEqual({ migrations: 26, publicTables: 33 });
    expect(ci).toEqual({ migrations: 27, publicTables: 33 });
    expect(isolated).toEqual({ migrations: 27, publicTables: 33 });
    expect(local.migrations).toBeGreaterThan(0);
    expect(local.publicTables).toBeGreaterThan(0);
    expect(local.migrations).toBeLessThan(ci.migrations);
    expect(ci).toEqual(isolated);
  });

  it('exige que CI quede anclado al servicio efímero y a su identidad PostgreSQL', () => {
    const env = configuredEnv('ci-ephemeral');
    expect(() =>
      resolveTestDatabaseTarget({
        ...env,
        [TEST_DB_CI_SERVICE_CONTAINER_ID_ENV]: undefined,
      }),
    ).toThrow(/identidad verificada/);
    expect(() =>
      resolveTestDatabaseTarget({
        ...env,
        [TEST_DB_EXPECTED_SYSTEM_IDENTIFIER_ENV]: undefined,
      }),
    ).toThrow(/identidad verificada/);
  });

  it('ancla la validación aislada a su base, puerto, usuario y clúster', () => {
    const env = configuredEnv('isolated-validation');
    expect(() =>
      resolveTestDatabaseTarget({
        ...env,
        [TEST_DB_CI_SERVICE_CONTAINER_ID_ENV]: undefined,
      }),
    ).toThrow(/identidad verificada/);
    expect(() =>
      resolveTestDatabaseTarget({
        ...env,
        [TEST_DB_EXPECTED_SYSTEM_IDENTIFIER_ENV]: undefined,
      }),
    ).toThrow(/identidad verificada/);
    for (const url of [
      databaseUrl(VALIDATION_DATABASE_NAME, 'isolated-validation', '127.0.0.1', 5433),
      databaseUrl(
        VALIDATION_DATABASE_NAME,
        'isolated-validation',
        '127.0.0.1',
        5434,
        'tienda_test',
      ),
      databaseUrl(VALIDATION_DATABASE_NAME, 'isolated-validation', '127.0.0.1', 5434, 'postgres'),
      databaseUrl(TEST_DATABASE_RESERVED_NAME, 'isolated-validation'),
      databaseUrl(VALIDATION_DATABASE_NAME, 'local-isolated', '127.0.0.1', 5433, 'tienda_test'),
    ]) {
      expect(() =>
        resolveTestDatabaseTarget({
          ...env,
          TEST_DATABASE_URL: url,
          DATABASE_URL: url,
        }),
      ).toThrow();
    }
  });

  it('rechaza endpoint remoto, credenciales o esquema que no correspondan al perfil', () => {
    for (const url of [
      databaseUrl(TEST_DATABASE_RESERVED_NAME, 'local-isolated', 'remote.example'),
      databaseUrl(TEST_DATABASE_RESERVED_NAME, 'local-isolated', '127.0.0.1', 5432),
      databaseUrl(TEST_DATABASE_RESERVED_NAME, 'local-isolated', '127.0.0.1', 5433, 'postgres'),
      databaseUrl(TEST_DATABASE_RESERVED_NAME, 'local-isolated').replace(
        'schema=public',
        'schema=other',
      ),
      `${databaseUrl()}&host=remote.example`,
      'postgresql://tienda_test@127.0.0.1:5433/ecommerce_saas_test?schema=public',
      databaseUrl('ecommerce_saas_dev'),
      'https://127.0.0.1:5433/ecommerce_saas_test',
    ]) {
      expect(() =>
        resolveTestDatabaseTarget({
          TEST_DB_PROFILE: 'local-isolated',
          TEST_DATABASE_URL: url,
        }),
      ).toThrow();
    }
  });

  it('rechaza DATABASE_URL ambiguas con el nombre de TEST', () => {
    const testUrl = databaseUrl();
    expect(() =>
      resolveTestDatabaseUrl({
        ...configuredEnv(),
        DATABASE_URL:
          'postgresql://dev:secret@remote.example:5432/ecommerce_saas_test?schema=public',
        TEST_DATABASE_URL: testUrl,
      }),
    ).toThrow(/mismo nombre y URLs distintas/);
  });
});

describe('assertTestDatabaseActive', () => {
  it('exige perfil, guard, identificador de ejecución y lock de sesión', () => {
    const env = configuredEnv();
    env[TEST_DB_GUARD_ENV] = testGuardMarker('local-isolated');
    env[TEST_DB_RUN_ID_ENV] = runId;
    env[TEST_DB_LOCK_ENV] = testDbLockMarker('local-isolated', runId);
    expect(() => assertTestDatabaseActive(env)).not.toThrow();

    delete env[TEST_DB_LOCK_ENV];
    expect(() => assertTestDatabaseActive(env)).toThrow(/Lock global TEST no confirmado/);
  });

  it('rechaza la URL efectiva si diverge de TEST_DATABASE_URL', () => {
    const env = configuredEnv();
    env[TEST_DB_GUARD_ENV] = testGuardMarker('local-isolated');
    env[TEST_DB_RUN_ID_ENV] = runId;
    env[TEST_DB_LOCK_ENV] = testDbLockMarker('local-isolated', runId);
    env['DATABASE_URL'] = databaseUrl(TEST_DATABASE_CONCURRENCY_NAME);
    expect(() => assertTestDatabaseActive(env)).toThrow(
      /no coincide con el endpoint TEST validado/,
    );
  });
});
