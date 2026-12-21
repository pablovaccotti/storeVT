import type { Response } from 'superagent';
import { randomUUID } from 'node:crypto';
import { checkDatabase, getPrisma } from '../src/lib/prisma.js';
import { assertTestDatabaseActive, TEST_DB_RUN_ID_ENV } from './test-db.js';
import {
  cleanAndRestartFixtureScope,
  cleanCatalogFixtureScope,
  currentFixtureIds,
} from './test-fixtures.js';

const TEST_RUN_ID = process.env[TEST_DB_RUN_ID_ENV];

function activeTestRunId(): string {
  if (!TEST_RUN_ID) {
    throw new Error('Falta el identificador de ejecución PostgreSQL de Vitest');
  }
  return TEST_RUN_ID;
}

export function uniqueTestSlug(value: string): string {
  const runId = activeTestRunId();
  const random = randomUUID().slice(0, 8);
  // El slug válido tiene como máximo 63 caracteres y no puede terminar en
  // guion. El prefijo conserva el runId completo para poder auditar residuos:
  // 8 ("storevt-") + 36 (runId) + 1 + 8 (random) + 1 = 54; quedan 9 para el
  // sufijo, que se recorta y se limpia de guiones finales.
  const maxSuffix = 63 - `storevt-${runId}-${random}-`.length;
  const suffix = value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, Math.max(0, maxSuffix))
    .replace(/-+$/g, '');
  return suffix ? `storevt-${runId}-${random}-${suffix}` : `storevt-${runId}-${random}`;
}

export function testRunId(): string {
  return activeTestRunId();
}

export async function testTenantIds(): Promise<string[]> {
  assertTestDatabaseActive();
  return currentFixtureIds('Tenant');
}

// La suite de la API exige Postgres real desde Fase 2 (D17).
export async function requireTestDb(): Promise<void> {
  // Defensa en profundidad (D31): además del setup global, cada helper
  // destructivo confirma que la conexión efectiva es la base de pruebas.
  assertTestDatabaseActive();
  if (!(await checkDatabase())) {
    throw new Error(
      'Tests requieren Postgres en marcha: docker compose up -d db (con .env y DATABASE_URL)',
    );
  }
}

export async function cleanIdentityTables(): Promise<void> {
  assertTestDatabaseActive();
  await cleanAndRestartFixtureScope();
}

export async function cleanCatalogTables(): Promise<void> {
  assertTestDatabaseActive();
  await cleanCatalogFixtureScope();
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${activeTestRunId()}-${randomUUID()}@storevt.test`;
}

// B8.1-R3: todo tenant persistido debe tener exactamente un OWNER. Los fixtures
// que solo necesitan un comercio válido usan esta creación atómica (tenant +
// usuario + membresía OWNER) para respetar el trigger de constraint diferido.
export async function createOwnedTenantFixture(data: { name: string; slug: string }) {
  assertTestDatabaseActive();
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de pruebas');
  }
  return db.$transaction(async (tx) => {
    const owner = await tx.user.create({
      data: { email: uniqueEmail('fixture-owner'), passwordHash: 'hash-fixture-owner' },
    });
    const tenant = await tx.tenant.create({ data });
    const membership = await tx.membership.create({
      data: { userId: owner.id, tenantId: tenant.id, role: 'OWNER' },
    });
    return { tenant, owner, membership };
  });
}

// Solo para probar los caminos de recuperación de un tenant legado sin OWNER.
// Requiere el rol de migraciones del TEST aislado (superusuario en el contenedor
// descartable) y restaura el rol normal al terminar la transacción.
export async function createLegacyTenantWithoutOwnerFixture(data: {
  name: string;
  slug: string;
  membership?: { userId: string; role: 'ADMIN' | 'STAFF' };
}) {
  assertTestDatabaseActive();
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de pruebas');
  }
  const { membership: membershipData, ...tenantData } = data;
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'");
    const tenant = await tx.tenant.create({ data: tenantData });
    const membership = membershipData
      ? await tx.membership.create({
          data: { ...membershipData, tenantId: tenant.id },
        })
      : null;
    return { tenant, membership };
  });
}

// Error P2002 simulable para tests sin PostgreSQL: replica la forma pública
// que expone Prisma (`name`, `code`, `meta.target`) para poder probar la
// traducción centralizada de conflictos sin depender del motor.
export type PrismaUniqueViolation = Error & {
  code: 'P2002';
  meta: { target?: string[] | string };
};

export function prismaUniqueViolation(
  options: { target?: string[] | string; message?: string } = {},
): PrismaUniqueViolation {
  const err = new Error(options.message ?? 'Unique constraint failed') as PrismaUniqueViolation;
  err.name = 'PrismaClientKnownRequestError';
  err.code = 'P2002';
  err.meta = options.target === undefined ? {} : { target: options.target };
  return err;
}

export function parseCookies(res: Response): Record<string, string> {
  const raw = (res.headers['set-cookie'] ?? []) as unknown as string[];
  const out: Record<string, string> = {};
  for (const entry of raw) {
    const pair = entry.split(';')[0] ?? '';
    const separator = pair.indexOf('=');
    if (separator > 0) {
      out[pair.slice(0, separator).trim()] = pair.slice(separator + 1).trim();
    }
  }
  return out;
}

export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

export function authedHeaders(
  cookies: Record<string, string>,
  withCsrf = false,
): Record<string, string> {
  const headers: Record<string, string> = { Cookie: cookieHeader(cookies) };
  if (withCsrf && cookies['csrf']) {
    headers['x-csrf-token'] = cookies['csrf'];
  }
  return headers;
}
