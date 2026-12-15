import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { normalizeEmail } from '../apps/api/src/lib/normalize-email.js';
import { hashPassword } from '../apps/api/src/modules/identity/password.js';
import { DuplicateOwnerError } from '../apps/api/src/lib/membership-invariants.js';
import { createIdentityRepository } from '../apps/api/src/modules/identity/repository.js';
import { recoverTenantOwnerAccess } from '../apps/api/src/modules/tenants/owner-recovery.js';
import { createTenantsRepository } from '../apps/api/src/modules/tenants/repository.js';

// Recuperación de acceso del propietario (uso local, manual).
// - Lee el correo y la contraseña SOLO de variables de entorno locales
//   (nunca van en código, docs ni Git).
// - Sin --apply: solo diagnostica y muestra lo que haría (no escribe).
// - Con --apply: valida el OWNER y, bajo el mismo bloqueo/transacción que la
//   transferencia, asegura usuario, passwordHash, tienda y auditoría (B8.1-R2:
//   nunca un segundo OWNER). Si hay otro OWNER, no se escribe nada.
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
const email = normalizeEmail(env.OWNER_EMAIL ?? env.SEED_OWNER_EMAIL);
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
  const tenants = createTenantsRepository(db);

  if (!apply) {
    const identity = createIdentityRepository(db);
    const existing = await identity.findUserByNormalizedEmail(email);
    const tenant = await db.tenant.findUnique({ where: { slug: env.SEED_TENANT_SLUG } });
    const membership =
      existing && tenant ? await identity.findMembership(existing.id, tenant.id) : null;
    const currentOwner = tenant ? await tenants.findOwnerMembership(tenant.id) : null;
    const store =
      tenant != null
        ? await db.store.findFirst({ where: { tenantId: tenant.id, slug: env.SEED_STORE_SLUG } })
        : null;

    console.log(
      `Usuario ${email}: ${existing ? 'EXISTE (se actualizará solo passwordHash)' : 'NO EXISTE (se creará)'}`,
    );
    console.log(`Tenant ${env.SEED_TENANT_SLUG}: ${tenant ? 'EXISTE' : 'se creará'}`);
    console.log(
      `Membresía de ${email}: ${membership ? `EXISTE (rol ${membership.role})` : 'no existe'}`,
    );
    console.log(
      `OWNER actual: ${currentOwner ? currentOwner.user.email : 'sin OWNER (se asignará)'}`,
    );
    console.log(`Tienda ${env.SEED_STORE_SLUG}: ${store ? 'EXISTE' : 'se creará'}`);
    console.log(
      'Modo diagnóstico: sin --apply no se escribió nada. Reejecutá con --apply para aplicar.',
    );
  } else {
    try {
      const ensured = await recoverTenantOwnerAccess(tenants, {
        tenant: { name: env.SEED_TENANT_NAME, slug: env.SEED_TENANT_SLUG },
        owner: {
          email,
          name: 'Dueño',
          passwordHash: await hashPassword(password),
        },
        store: { slug: env.SEED_STORE_SLUG, name: env.SEED_STORE_NAME },
      });
      console.log(`Tenant: ${ensured.tenant.slug}`);
      console.log('Membresía OWNER verificada (sin duplicados).');
      console.log(`Tienda: ${env.SEED_STORE_SLUG}`);
      console.log('Contraseña establecida o actualizada (solo passwordHash).');
      console.log('Auditoría de recuperación registrada.');
      console.log('Listo: tenant + membresía OWNER + tienda verificados. Podés ingresar al panel.');
    } catch (err) {
      if (err instanceof DuplicateOwnerError) {
        console.error(
          'El comercio ya tiene un OWNER distinto. No se creó un segundo dueño y no se ' +
            'modificó la contraseña. Para transferir la propiedad, ingresá con el OWNER ' +
            'actual y usá /equipo.',
        );
        process.exitCode = 1;
      } else {
        throw err;
      }
    }
  }
} finally {
  await db.$disconnect();
  await pool.end();
}
