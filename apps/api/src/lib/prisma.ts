import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

let prisma: PrismaClient | null = null;
let initialized = false;

function createClient(): PrismaClient | null {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    return null;
  }
  const pool = new Pool({ connectionString: url });
  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

export function getPrisma(): PrismaClient | null {
  if (!initialized) {
    initialized = true;
    prisma = createClient();
  }
  return prisma;
}

export async function checkDatabase(): Promise<boolean> {
  const client = getPrisma();
  if (!client) {
    return false;
  }
  try {
    await client.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
