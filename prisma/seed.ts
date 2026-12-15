import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { hashPassword } from '../apps/api/src/modules/identity/password.js';
import { DuplicateOwnerError } from '../apps/api/src/lib/membership-invariants.js';
import { createTenantsRepository } from '../apps/api/src/modules/tenants/repository.js';
import { seedTenantWithOwner } from '../apps/api/src/modules/tenants/seed-tenant.js';

// Seed del negocio propio (D22): tenant + tienda + usuario OWNER.
// Idempotente: usa upserts y solo crea lo que falta.
// Requiere SEED_OWNER_PASSWORD en el entorno (nunca versionado).
const seedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'Falta DATABASE_URL'),
  SEED_TENANT_SLUG: z.string().default('negocio'),
  SEED_TENANT_NAME: z.string().default('Mi negocio'),
  SEED_STORE_SLUG: z.string().default('tienda'),
  SEED_STORE_NAME: z.string().default('Tienda'),
  SEED_OWNER_EMAIL: z.string().trim().toLowerCase().email().default('dueno@negocio.local'),
  SEED_OWNER_PASSWORD: z.string().min(10, 'SEED_OWNER_PASSWORD debe tener al menos 10 caracteres'),
});

const env = seedEnvSchema.parse(process.env);
const pool = new Pool({ connectionString: env.DATABASE_URL });
const db = new PrismaClient({ adapter: new PrismaPg(pool) });

try {
  const tenants = createTenantsRepository(db);
  const passwordHash = await hashPassword(env.SEED_OWNER_PASSWORD);
  const ensured = await seedTenantWithOwner(tenants, {
    tenant: { name: env.SEED_TENANT_NAME, slug: env.SEED_TENANT_SLUG },
    owner: {
      email: env.SEED_OWNER_EMAIL,
      name: 'Dueño',
      passwordHash,
    },
    store: { slug: env.SEED_STORE_SLUG, name: env.SEED_STORE_NAME },
  });
  console.log(`Tenant: ${ensured.tenant.slug}`);
  console.log('Membresía OWNER verificada');
  console.log(`Tienda: ${env.SEED_STORE_SLUG}`);
} catch (err) {
  // Un seed repetido es idempotente; un comercio con otro OWNER es un
  // conflicto real y no se resuelve creando un segundo dueño.
  if (err instanceof DuplicateOwnerError) {
    console.error(
      'El comercio del seed ya tiene un OWNER distinto al configurado. ' +
        'No se creó un segundo dueño. Para cambiar la propiedad, usá el OWNER ' +
        'actual y la transferencia desde /equipo.',
    );
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  await db.$disconnect();
  await pool.end();
}
