export const TEST_DATABASE_RESERVED_NAME = 'ecommerce_saas_test';
export const TEST_DATABASE_CONCURRENCY_NAME = 'ecommerce_saas_concurrency_test';
export const VALIDATION_DATABASE_NAME = 'storevt_b7_validation';

export const TEST_DB_PROFILE_ENV = 'TEST_DB_PROFILE';
export const TEST_DB_GUARD_ENV = 'TEST_DB_GUARD';
export const TEST_DB_RUN_ID_ENV = 'TEST_DB_RUN_ID';
export const TEST_DB_LOCK_ENV = 'TEST_DB_LOCK';
export const TEST_DB_EXPECTED_SYSTEM_IDENTIFIER_ENV = 'TEST_DB_EXPECTED_SYSTEM_IDENTIFIER';
export const TEST_DB_CI_SERVICE_CONTAINER_ID_ENV = 'TEST_DB_CI_SERVICE_CONTAINER_ID';

export type TestDatabaseProfile = 'local-isolated' | 'ci-ephemeral' | 'isolated-validation';

const EXPECTED_SCHEMA_BY_PROFILE: Record<
  TestDatabaseProfile,
  { migrations: number; publicTables: number }
> = {
  'local-isolated': { migrations: 24, publicTables: 32 },
  'ci-ephemeral': { migrations: 25, publicTables: 32 },
  'isolated-validation': { migrations: 25, publicTables: 32 },
};

export function expectedSchemaForProfile(profile: TestDatabaseProfile): {
  migrations: number;
  publicTables: number;
} {
  return EXPECTED_SCHEMA_BY_PROFILE[profile];
}

export interface TestDatabaseTarget {
  profile: TestDatabaseProfile;
  url: string;
  database: string;
  host: string;
  port: number;
  username: string;
  schema: string;
  expectedSystemIdentifier: string | null;
  ciServiceContainerId: string | null;
}

const PROFILE_TARGETS: Record<
  TestDatabaseProfile,
  { host: string; port: number; username: string; database: string }
> = {
  'local-isolated': {
    host: '127.0.0.1',
    port: 5433,
    username: 'tienda_test',
    database: TEST_DATABASE_RESERVED_NAME,
  },
  'ci-ephemeral': {
    host: 'localhost',
    port: 5432,
    username: 'postgres',
    database: TEST_DATABASE_RESERVED_NAME,
  },
  'isolated-validation': {
    host: '127.0.0.1',
    port: 5434,
    username: 'storevt_b7_user',
    database: VALIDATION_DATABASE_NAME,
  },
};

const ALLOWED_TEST_DATABASE_NAMES = [
  TEST_DATABASE_RESERVED_NAME,
  VALIDATION_DATABASE_NAME,
] as const;

export function isAllowedTestDatabaseName(name: string): boolean {
  return ALLOWED_TEST_DATABASE_NAMES.includes(name as (typeof ALLOWED_TEST_DATABASE_NAMES)[number]);
}

function parseUrl(raw: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label} no es una URL válida`);
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`${label} debe usar protocolo postgres/postgresql`);
  }
  return parsed;
}

function databaseName(parsed: URL, label: string): string {
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!name) {
    throw new Error(`${label} no incluye nombre de base de datos`);
  }
  return name;
}

export function parseDatabaseName(raw: string, label: string): string {
  return databaseName(parseUrl(raw, label), label);
}

function parseProfile(value: string | undefined): TestDatabaseProfile {
  if (value === 'local-isolated' || value === 'ci-ephemeral' || value === 'isolated-validation') {
    return value;
  }
  throw new Error(
    'TEST_DB_PROFILE debe ser local-isolated, ci-ephemeral o isolated-validation',
  );
}

export function resolveTestDatabaseTarget(
  env: NodeJS.ProcessEnv = process.env,
): TestDatabaseTarget {
  const profile = parseProfile(env[TEST_DB_PROFILE_ENV]);
  if (profile === 'ci-ephemeral' && (env['CI'] !== 'true' || env['GITHUB_ACTIONS'] !== 'true')) {
    throw new Error('ci-ephemeral solo se admite dentro de GitHub Actions');
  }

  const raw = env['TEST_DATABASE_URL'];
  if (!raw || raw.trim() === '') {
    throw new Error('TEST_DATABASE_URL no está definida');
  }

  const url = raw.trim();
  const parsed = parseUrl(url, 'TEST_DATABASE_URL');
  const database = databaseName(parsed, 'TEST_DATABASE_URL');
  if (!isAllowedTestDatabaseName(database)) {
    throw new Error('TEST_DATABASE_URL apunta a una base no autorizada');
  }

  const expected = PROFILE_TARGETS[profile];
  const host = parsed.hostname.toLowerCase();
  const port = parsed.port ? Number(parsed.port) : -1;
  const username = decodeURIComponent(parsed.username);
  const schemas = parsed.searchParams.getAll('schema');
  const queryKeys = [...parsed.searchParams.keys()];
  if (
    host !== expected.host ||
    port !== expected.port ||
    username !== expected.username ||
    parsed.password.length === 0 ||
    schemas.length !== 1 ||
    schemas[0] !== 'public' ||
    queryKeys.length !== 1 ||
    queryKeys[0] !== 'schema' ||
    parsed.hash !== ''
  ) {
    throw new Error('TEST_DATABASE_URL no coincide con el perfil TEST explícito');
  }

  if (database !== expected.database) {
    throw new Error(`${profile} solo admite la base ${expected.database}`);
  }

  const devRaw = env['DATABASE_URL'];
  if (devRaw && devRaw.trim() !== '' && devRaw.trim() !== url) {
    const devName = databaseName(parseUrl(devRaw.trim(), 'DATABASE_URL'), 'DATABASE_URL');
    if (devName === database) {
      throw new Error('DATABASE_URL y TEST_DATABASE_URL tienen el mismo nombre y URLs distintas');
    }
  }

  const expectedSystemIdentifier = env[TEST_DB_EXPECTED_SYSTEM_IDENTIFIER_ENV]?.trim() || null;
  const ciServiceContainerId = env[TEST_DB_CI_SERVICE_CONTAINER_ID_ENV]?.trim() || null;
  if (
    profile !== 'local-isolated' &&
    (!expectedSystemIdentifier ||
      !/^\d+$/.test(expectedSystemIdentifier) ||
      !ciServiceContainerId ||
      !/^[0-9a-f]{12,64}$/i.test(ciServiceContainerId))
  ) {
    throw new Error(`${profile} requiere identidad verificada del servicio PostgreSQL aislado`);
  }
  return {
    profile,
    url,
    database,
    host,
    port,
    username,
    schema: schemas[0],
    expectedSystemIdentifier,
    ciServiceContainerId,
  };
}

export function resolveTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return resolveTestDatabaseTarget(env).url;
}

export function testGuardMarker(profile: TestDatabaseProfile): string {
  return `ok:${profile}:${TEST_DATABASE_RESERVED_NAME}`;
}

export function testDbLockMarker(profile: TestDatabaseProfile, runId: string): string {
  return `held:${profile}:${runId}`;
}

export function assertTestDatabaseActive(env: NodeJS.ProcessEnv = process.env): void {
  const target = resolveTestDatabaseTarget(env);
  if (env[TEST_DB_GUARD_ENV] !== testGuardMarker(target.profile)) {
    throw new Error('Guardia TEST no superada; se requiere el setup global de Vitest');
  }
  const runId = env[TEST_DB_RUN_ID_ENV];
  if (!runId || env[TEST_DB_LOCK_ENV] !== testDbLockMarker(target.profile, runId)) {
    throw new Error('Lock global TEST no confirmado; se rechazan escrituras de tests');
  }
  const effective = env['DATABASE_URL']?.trim();
  if (!effective || effective !== target.url) {
    throw new Error('DATABASE_URL efectiva no coincide con el endpoint TEST validado');
  }
}
