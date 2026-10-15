import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { hashPassword } from '../apps/api/src/modules/identity/password.js';
import { createIdentityRepository } from '../apps/api/src/modules/identity/repository.js';
import { createTenantsRepository } from '../apps/api/src/modules/tenants/repository.js';

// Recuperación de acceso del propietario (uso local, manual).
// - Lee el correo y la contraseña SOLO de variables de entorno locales
//   (nunca van en código, docs ni Git).
// - Sin --apply: solo diagnostica y muestra lo que haría (no escribe).
// - Con --apply: crea el usuario o actualiza ÚNICAMENTE su passwordHash,
//   y asegura tenant + membresía OWNER + tienda (upserts, sin duplicar).
// - No borra nada: sin deleteMany/truncate/reset.
const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'Falta DATABASE_URL'),
  OWNER_EMAIL: z.string().trim().toLowerCase().email().optional(),
  OWNER_PASSWORD: z.string().min(10).max(72).optional(),
  SEED_OWNER_EMAIL: z.string().trim().toLowerCase().email().default('dueno@negocio.local'),
  SEED_OWNER_PASSWORD: z.string().min(10).max(72).optional(),
  SEED_TENANT_SLUG: z.string().default('negocio'),
  SEED_TENANT_NAME: z.string().default('Mi negocio'),
  SEED_STORE_SLUG: z.string().default('tienda'),
  SEED_STORE_NAME: z.string().default('Tienda'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    'Variables inválidas. Definí en tu .env local: OWNER_EMAIL y OWNER_PASSWORD (10-72 caracteres).',
  );
  process.exit(2);
}
const env = parsed.data;
const email = env.OWNER_EMAIL ?? env.SEED_OWNER_EMAIL;
const password = env.OWNER_PASSWORD ?? env.SEED_OWNER_PASSWORD;
if (!password) {
  console.error(
    'Falta la contraseña: definí OWNER_PASSWORD (u SEED_OWNER_PASSWORD) en tu .env local.',
  );
  process.exit(2);
}
const apply = process.argv.includes('--apply');

const pool = new Pool({ connectionString: env.DATABASE_URL });
const db = new PrismaClient({ adapter: new PrismaPg(pool) });
try {
  const identity = createIdentityRepository(db);
  const tenants = createTenantsRepository(db);

  const existing = await identity.findUserByEmail(email);
  const tenant = await db.tenant.findUnique({ where: { slug: env.SEED_TENANT_SLUG } });
  const membership =
    existing && tenant
      ? await db.membership.findUnique({
          where: { userId_tenantId: { userId: existing.id, tenantId: tenant.id } },
        })
      : null;
  const store =
    tenant != null
      ? await db.store.findFirst({ where: { tenantId: tenant.id, slug: env.SEED_STORE_SLUG } })
      : null;

  console.log(
    `Usuario ${email}: ${existing ? 'EXISTE (se actualizará solo passwordHash)' : 'NO EXISTE (se creará)'}`,
  );
  console.log(`Tenant ${env.SEED_TENANT_SLUG}: ${tenant ? 'EXISTE' : 'se creará'}`);
  console.log(
    `Membresía OWNER: ${membership ? `EXISTE (rol ${membership.role})` : 'se asegurará'}`,
  );
  console.log(`Tienda ${env.SEED_STORE_SLUG}: ${store ? 'EXISTE' : 'se creará'}`);

  if (!apply) {
    console.log(
      'Modo diagnóstico: sin --apply no se escribió nada. Reejecutá con --apply para aplicar.',
    );
    process.exit(0);
  }

  let user = existing;
  if (!user) {
    user = await identity.createUser({
      email,
      name: 'Dueño',
      passwordHash: await hashPassword(password),
    });
    console.log('Usuario creado.');
  } else {
    await identity.updatePasswordHash(user.id, await hashPassword(password));
    console.log('Contraseña actualizada (solo passwordHash).');
  }
  const upsertedTenant = await tenants.upsertTenant(
    { slug: env.SEED_TENANT_SLUG },
    { name: env.SEED_TENANT_NAME, slug: env.SEED_TENANT_SLUG },
  );
  await tenants.ensureOwnerMembership(upsertedTenant.id, user.id);
  await tenants.upsertStore(
    { tenantId: upsertedTenant.id, slug: env.SEED_STORE_SLUG },
    { name: env.SEED_STORE_NAME },
  );
  await identity.insertAudit({
    action: 'owner.access_recovered',
    actorUserId: user.id,
    tenantId: upsertedTenant.id,
    entity: 'User',
    entityId: user.id,
  });
  console.log('Listo: tenant + membresía OWNER + tienda verificados. Podés ingresar al panel.');
} finally {
  await db.$disconnect();
  await pool.end();
}
