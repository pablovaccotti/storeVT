import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppError } from './errors.js';
import { getTestDatabaseHarness } from './test-db-harness.js';

let prisma: PrismaClient | null = null;
let initialized = false;

export const DB_HEALTH_TIMEOUT_MS = 2_000;

function createClient(): PrismaClient | null {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    return null;
  }
  const harness = getTestDatabaseHarness();
  const pool = harness
    ? harness.createPool(url)
    : new Pool({ connectionString: url, connectionTimeoutMillis: 5_000 });
  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });
  return harness ? harness.trackClient(client) : client;
}

export function getPrisma(): PrismaClient | null {
  if (!initialized) {
    initialized = true;
    prisma = createClient();
  }
  return prisma;
}

// Los endpoints de negocio exigen base (D09): 503 explícito en lugar de null.
export function requireDb(): PrismaClient {
  const client = getPrisma();
  if (!client) {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Base de datos no disponible');
  }
  return client;
}

export async function checkDatabase(timeoutMs: number = DB_HEALTH_TIMEOUT_MS): Promise<boolean> {
  const client = getPrisma();
  if (!client) {
    return false;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(1, Math.floor(timeoutMs)));
    });
    const query = client.$queryRaw`SELECT 1`.then(
      () => true,
      () => false,
    );
    return await Promise.race([query, timeout]);
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
