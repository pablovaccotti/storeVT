// Smoke check de Fase 1: lista las tablas públicas vía Prisma 7 + adapter pg.
// Uso: $env:DATABASE_URL='...' ; node scripts/db-smoke.mjs
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env['DATABASE_URL'] });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
try {
  const rows = await prisma.$queryRawUnsafe(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
  );
  console.log(JSON.stringify(rows));
} finally {
  await prisma.$disconnect();
  await pool.end();
}
