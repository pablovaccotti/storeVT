import type { Response } from 'superagent';
import { getPrisma } from '../src/lib/prisma.js';
import { checkDatabase } from '../src/lib/prisma.js';
import { assertTestDatabaseActive } from './test-db.js';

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
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  await db.orderEvent.deleteMany();
  await db.stockReservation.deleteMany();
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.cartItem.deleteMany();
  await db.cart.deleteMany();
  await db.productImport.deleteMany();
  await db.inventoryMovement.deleteMany();
  await db.productImage.deleteMany();
  await db.productCategory.deleteMany();
  await db.productVariant.deleteMany();
  await db.product.deleteMany();
  await db.category.deleteMany();
  await db.shippingZone.deleteMany();
  await db.storeShippingConfig.deleteMany();
  await db.store.deleteMany();
  await db.session.deleteMany();
  await db.auditLog.deleteMany();
  await db.membership.deleteMany();
  await db.user.deleteMany();
  await db.tenant.deleteMany();
}

// Limpieza de dominio entre tests sin re-registrar usuarios (evita chocar
// con el rate-limit de auth): tenants, sesiones y membresías se conservan.
export async function cleanCatalogTables(): Promise<void> {
  assertTestDatabaseActive();
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  await db.orderEvent.deleteMany();
  await db.stockReservation.deleteMany();
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.cartItem.deleteMany();
  await db.cart.deleteMany();
  await db.productImport.deleteMany();
  await db.inventoryMovement.deleteMany();
  await db.productImage.deleteMany();
  await db.productCategory.deleteMany();
  await db.productVariant.deleteMany();
  await db.product.deleteMany();
  await db.category.deleteMany();
  await db.shippingZone.deleteMany();
  await db.storeShippingConfig.deleteMany();
}

export function uniqueEmail(prefix: string): string {
  const rand = Math.floor(Math.random() * 1_000_000);
  return `${prefix}-${Date.now()}-${rand}@test.local`;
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
