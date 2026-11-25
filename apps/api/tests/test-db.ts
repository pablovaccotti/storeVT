// Guardia de base de datos de pruebas (D31).
//
// La suite de `apps/api` ejecuta operaciones destructivas (`deleteMany` en
// `clean*Tables`); por eso nunca puede correr sobre la base de desarrollo.
// Este módulo es fail-closed: cualquier configuración ambigua o ausente
// lanza antes de abrir ninguna conexión.

export const TEST_DATABASE_RESERVED_NAME = 'ecommerce_saas_test';

export const TEST_DATABASE_CONCURRENCY_NAME = 'ecommerce_saas_concurrency_test';

const ALLOWED_TEST_DATABASE_NAMES = [
  TEST_DATABASE_RESERVED_NAME,
  TEST_DATABASE_CONCURRENCY_NAME,
] as const;

export const TEST_DB_GUARD_ENV = 'TEST_DB_GUARD';

export function isAllowedTestDatabaseName(name: string): boolean {
  return (ALLOWED_TEST_DATABASE_NAMES as readonly string[]).includes(name);
}

export function testGuardMarker(): string {
  return `ok:${TEST_DATABASE_RESERVED_NAME}`;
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

export function parseDatabaseName(raw: string, label: string): string {
  const parsed = parseUrl(raw, label);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!name) {
    throw new Error(`${label} no incluye nombre de base de datos`);
  }
  return name;
}

// Resuelve y valida `TEST_DATABASE_URL`. Lanza si falta, si no apunta a uno
// de los nombres autorizados, o si `DATABASE_URL` apunta a otra URL con el
// mismo nombre (colisión ambigua entre desarrollo y pruebas).
export function resolveTestDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env['TEST_DATABASE_URL'];
  if (!raw || raw.trim() === '') {
    throw new Error(
      'TEST_DATABASE_URL no está definida: los tests de apps/api exigen una base ' +
        `de pruebas dedicada (nombres autorizados: ${ALLOWED_TEST_DATABASE_NAMES.join(', ')}). ` +
        'Ver .env.example. La suite se aborta para no tocar la base de desarrollo.',
    );
  }
  const testUrl = raw.trim();
  const testName = parseDatabaseName(testUrl, 'TEST_DATABASE_URL');
  if (!isAllowedTestDatabaseName(testName)) {
    throw new Error(
      `TEST_DATABASE_URL apunta a "${testName}" pero los nombres autorizados son ` +
        `"${TEST_DATABASE_RESERVED_NAME}" y "${TEST_DATABASE_CONCURRENCY_NAME}". ` +
        'La suite se aborta.',
    );
  }
  const devRaw = env['DATABASE_URL'];
  if (devRaw && devRaw.trim() !== '' && devRaw.trim() !== testUrl) {
    const devName = parseDatabaseName(devRaw.trim(), 'DATABASE_URL');
    if (devName === testName) {
      throw new Error(
        'DATABASE_URL y TEST_DATABASE_URL apuntan a URLs distintas con el mismo ' +
          'nombre de base: configuración ambigua. La suite se aborta.',
      );
    }
  }
  return testUrl;
}

// Verificación en caliente: confirma que el proceso corre con el guard
// superado y que la URL efectiva sigue siendo la de pruebas. Las funciones
// de limpieza destructiva la invocan antes de borrar.
export function assertTestDatabaseActive(env: NodeJS.ProcessEnv = process.env): void {
  if (env[TEST_DB_GUARD_ENV] !== testGuardMarker()) {
    throw new Error(
      'Guardia de base de pruebas no superado (falta tests/setup.ts). ' +
        'Los helpers destructivos se niegan a correr.',
    );
  }
  const testUrl = resolveTestDatabaseUrl(env);
  const effective = env['DATABASE_URL']?.trim();
  if (!effective || effective !== testUrl) {
    throw new Error(
      'DATABASE_URL efectiva no coincide con la base de pruebas autorizada. ' +
        'Los helpers destructivos se niegan a correr.',
    );
  }
}
