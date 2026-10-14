import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { hashPassword } from '../apps/api/src/modules/identity/password.js';
import { createIdentityRepository } from '../apps/api/src/modules/identity/repository.js';
import { createTenantsRepository } from '../apps/api/src/modules/tenants/repository.js';

// Seed del negocio propio (D22): tenant + tienda + usuario OWNER.
// Idempotente: usa upserts y solo crea lo que falta.
// Requiere SEED_OWNER_PASSWORD en el entorno (nunca versionado).
const seedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'Falta DATABASE_URL'),
  SEED_TENANT_SLUG: z.string().default('negocio'),
  SEED_TENANT_NAME: z.string().default('Mi negocio'),
  SEED_STORE_SLUG: z.string().default('tienda'),
  SEED_STORE_NAME: z.string().default('Tienda'),
  SEED_OWNER_EMAIL: z.string().default('dueno@negocio.local'),
  SEED_OWNER_PASSWORD: z.string().min(10, 'SEED_OWNER_PASSWORD debe tener al menos 10 caracteres'),
});

const env = seedEnvSchema.parse(process.env);
const pool = new Pool({ connectionString: env.DATABASE_URL });
const db = new PrismaClient({ adapter: new PrismaPg(pool) });

try {
  const identity = createIdentityRepository(db);
  const tenants = createTenantsRepository(db);

  let user = await identity.findUserByEmail(env.SEED_OWNER_EMAIL);
  if (!user) {
    user = await identity.createUser({
      email: env.SEED_OWNER_EMAIL,
      name: 'Dueño',
      passwordHash: await hashPassword(env.SEED_OWNER_PASSWORD),
    });
    console.log(`Usuario creado: ${user.email}`);
  } else {
    console.log(`Usuario existente: ${user.email} (sin cambios)`);
  }

  const tenant = await tenants.upsertTenant(
    { slug: env.SEED_TENANT_SLUG },
    { name: env.SEED_TENANT_NAME, slug: env.SEED_TENANT_SLUG },
  );
  console.log(`Tenant: ${tenant.slug}`);

  await tenants.ensureOwnerMembership(tenant.id, user.id);
  console.log('Membresía OWNER verificada');

  const store = await tenants.upsertStore(
    { tenantId: tenant.id, slug: env.SEED_STORE_SLUG },
    { name: env.SEED_STORE_NAME },
  );
  console.log(`Tienda: ${store.slug}`);
} finally {
  await db.$disconnect();
  await pool.end();
}
