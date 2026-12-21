import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DuplicateOwnerError,
  MembershipRoleNotAllowedError,
  OwnershipTransferConflict,
  OWNER_MEMBERSHIP_INDEX,
  MEMBERSHIP_REQUIRE_OWNER_TRIGGER,
  TENANT_REQUIRE_OWNER_TRIGGER,
  type AssignableMembershipRole,
} from '../src/lib/membership-invariants.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  AmbiguousEmailIdentityError,
  createIdentityRepository,
} from '../src/modules/identity/repository.js';
import { recoverTenantOwnerAccess } from '../src/modules/tenants/owner-recovery.js';
import { createTenantsRepository } from '../src/modules/tenants/repository.js';
import { seedTenantWithOwner } from '../src/modules/tenants/seed-tenant.js';
import {
  cleanIdentityTables,
  createLegacyTenantWithoutOwnerFixture,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

// Tests de INTEGRACIÓN: requieren PostgreSQL real y la migración
// `20261202120000_membership_single_owner` aplicada. Verifican la garantía de
// base (índice único parcial) y los caminos de creación/recuperación de OWNER.
// Si el índice no está aplicado, el archivo falla al inicio con un mensaje
// explícito en lugar de dar un falso verde.

function db() {
  const client = getPrisma();
  if (!client) {
    throw new Error('Sin conexión a la base de datos de pruebas');
  }
  return client;
}

function tenantsRepo() {
  return createTenantsRepository(db());
}

async function createUser(label: string) {
  return db().user.create({
    data: { email: uniqueEmail(label), passwordHash: 'hash-de-prueba' },
  });
}

async function createTenantOwnedBy(ownerUserId: string, slug: string) {
  return db().$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: { name: slug, slug: uniqueTestSlug(slug) },
    });
    await tx.membership.create({
      data: { userId: ownerUserId, tenantId: tenant.id, role: 'OWNER' },
    });
    return tenant;
  });
}

function ownerCount(tenantId: string) {
  return db().membership.count({ where: { tenantId, role: 'OWNER' } });
}

async function ownerIndexExists(): Promise<boolean> {
  const rows = await db().$queryRaw<Array<{ indexname: string }>>`
    SELECT indexname FROM pg_indexes
    WHERE schemaname = current_schema()
      AND tablename = 'memberships'
      AND indexname = ${OWNER_MEMBERSHIP_INDEX}
  `;
  return rows.length === 1;
}

async function ownerRequirementTriggersExist(): Promise<boolean> {
  const rows = await db().$queryRaw<Array<{ triggerName: string }>>`
    SELECT tgname AS "triggerName"
    FROM pg_trigger
    WHERE NOT tgisinternal
      AND tgname IN (${TENANT_REQUIRE_OWNER_TRIGGER}, ${MEMBERSHIP_REQUIRE_OWNER_TRIGGER})
  `;
  return rows.length === 2;
}

async function waitForTenantLockWait(blockerPid: number): Promise<boolean> {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    const rows = await db().$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM pg_stat_activity AS waiting
      WHERE waiting.datname = current_database()
        AND waiting.wait_event_type = 'Lock'
        AND waiting.query LIKE '%FROM "tenants"%'
        AND waiting.query LIKE '%FOR UPDATE%'
        AND ${blockerPid} = ANY(pg_blocking_pids(waiting.pid))
    `;
    if ((rows[0]?.count ?? 0) > 0) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return false;
}

beforeAll(async () => {
  await requireTestDb();
  if (!(await ownerIndexExists())) {
    throw new Error(
      `Falta el índice ${OWNER_MEMBERSHIP_INDEX} en la base de pruebas. ` +
        'Aplicá la migración 20261202120000_membership_single_owner ' +
        '(`npx prisma migrate deploy` sobre la base aislada) antes de correr este archivo.',
    );
  }
  if (!(await ownerRequirementTriggersExist())) {
    throw new Error(
      `Faltan los triggers ${TENANT_REQUIRE_OWNER_TRIGGER}/${MEMBERSHIP_REQUIRE_OWNER_TRIGGER} ` +
        'en la base de pruebas. Aplicá la migración 20261219120000_membership_requires_owner ' +
        '(`npx prisma migrate deploy` sobre la base aislada) antes de correr este archivo.',
    );
  }
});

beforeEach(async () => {
  await cleanIdentityTables();
});

describe('índice único parcial de OWNER (PostgreSQL real)', () => {
  it('rechaza un segundo OWNER aunque se escriba directo en la base', async () => {
    const owner = await createUser('dueno');
    const otro = await createUser('otro');
    const tenant = await createTenantOwnedBy(owner.id, 'unico-dueno');

    await expect(
      db().membership.create({
        data: { userId: otro.id, tenantId: tenant.id, role: 'OWNER' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('permite múltiples ADMIN y STAFF en el mismo tenant', async () => {
    const owner = await createUser('dueno');
    const tenant = await createTenantOwnedBy(owner.id, 'equipo-mixto');
    const members = await Promise.all([
      createUser('admin-a'),
      createUser('admin-b'),
      createUser('staff-a'),
      createUser('staff-b'),
    ]);

    await db().membership.createManyAndReturn({
      data: [
        { userId: members[0]!.id, tenantId: tenant.id, role: 'ADMIN' },
        { userId: members[1]!.id, tenantId: tenant.id, role: 'ADMIN' },
        { userId: members[2]!.id, tenantId: tenant.id, role: 'STAFF' },
        { userId: members[3]!.id, tenantId: tenant.id, role: 'STAFF' },
      ],
    });

    expect(await ownerCount(tenant.id)).toBe(1);
    expect(await db().membership.count({ where: { tenantId: tenant.id, role: 'ADMIN' } })).toBe(2);
    expect(await db().membership.count({ where: { tenantId: tenant.id, role: 'STAFF' } })).toBe(2);
  });

  it('aísla el invariante por tenant y permite el mismo OWNER en dos comercios', async () => {
    const ownerA = await createUser('dueno-a');
    const ownerB = await createUser('dueno-b');
    const compartido = await createUser('compartido');

    const tenantA = await createTenantOwnedBy(ownerA.id, 'comercio-a');
    const tenantB = await createTenantOwnedBy(ownerB.id, 'comercio-b');
    const tenantC = await createTenantOwnedBy(compartido.id, 'comercio-c');
    const tenantD = await createTenantOwnedBy(compartido.id, 'comercio-d');

    expect(await ownerCount(tenantA.id)).toBe(1);
    expect(await ownerCount(tenantB.id)).toBe(1);
    expect(await ownerCount(tenantC.id)).toBe(1);
    expect(await ownerCount(tenantD.id)).toBe(1);

    await expect(
      db().membership.create({
        data: { userId: ownerB.id, tenantId: tenantA.id, role: 'OWNER' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('ensureOwnerMembership (seed y recuperación)', () => {
  it('seed de tenant nuevo crea tenant, usuario y OWNER dentro de una sola operación', async () => {
    const repo = tenantsRepo();
    const tenantSlug = uniqueTestSlug('negocio-nuevo-seed');
    const ownerEmail = uniqueEmail('nuevo-dueno');

    const result = await seedTenantWithOwner(repo, {
      tenant: { name: 'Negocio nuevo', slug: tenantSlug },
      owner: {
        email: ownerEmail,
        name: 'Dueño',
        passwordHash: 'hash-seed',
      },
      store: { slug: 'tienda-seed', name: 'Tienda' },
    });

    expect(result.tenant.slug).toBe(tenantSlug);
    expect(result.user.email).toBe(ownerEmail);
    expect(result.membership.role).toBe('OWNER');
    expect(await ownerCount(result.tenant.id)).toBe(1);
    expect(
      await db().store.count({ where: { tenantId: result.tenant.id, slug: 'tienda-seed' } }),
    ).toBe(1);
  });

  it('seed con otro OWNER no crea un usuario configurado nuevo ni modifica el tenant', async () => {
    const owner = await createUser('dueno');
    const tenant = await createTenantOwnedBy(owner.id, 'seed-sin-escrituras');
    const unusedEmail = uniqueEmail('usuario-nuevo');
    const repo = tenantsRepo();
    const usersBefore = await db().user.count();
    const nameBefore = (await db().tenant.findUniqueOrThrow({ where: { id: tenant.id } })).name;

    await expect(
      seedTenantWithOwner(repo, {
        tenant: { name: 'Nombre no debe aplicarse', slug: tenant.slug },
        owner: {
          email: unusedEmail,
          name: 'Usuario nuevo',
          passwordHash: 'hash-seed',
        },
        store: { slug: 'tienda-seed', name: 'Tienda' },
      }),
    ).rejects.toBeInstanceOf(DuplicateOwnerError);

    expect(await db().user.count()).toBe(usersBefore);
    expect((await db().tenant.findUniqueOrThrow({ where: { id: tenant.id } })).name).toBe(
      nameBefore,
    );
    expect(await ownerCount(tenant.id)).toBe(1);
    expect(await db().store.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it('seed idempotente con el OWNER correcto no crea ni modifica otra membresía', async () => {
    const owner = await createUser('dueno');
    const tenant = await createTenantOwnedBy(owner.id, 'seed-idempotente');
    const repo = tenantsRepo();

    const seedInput = {
      tenant: { name: 'Nombre esperado', slug: tenant.slug },
      owner: {
        email: owner.email,
        name: 'Dueño',
        passwordHash: 'hash-ignorado-en-owner-existente',
      },
      store: { slug: 'tienda-seed-idempotente', name: 'Tienda' },
    };
    const first = await seedTenantWithOwner(repo, seedInput);
    const second = await seedTenantWithOwner(repo, seedInput);

    expect(first.membership.id).toBe(second.membership.id);
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('el seed actualiza el nombre de un tenant existente después de validar el OWNER', async () => {
    const owner = await createUser('dueno-nombre-tenant');
    const tenant = await createTenantOwnedBy(owner.id, 'seed-actualiza-nombre');
    const repo = tenantsRepo();

    await seedTenantWithOwner(repo, {
      tenant: { name: 'Nombre configurado', slug: tenant.slug },
      owner: { email: owner.email, name: owner.name, passwordHash: 'hash-ignorado' },
      store: { slug: 'tienda-nombre', name: 'Tienda' },
    });

    expect((await db().tenant.findUniqueOrThrow({ where: { id: tenant.id } })).name).toBe(
      'Nombre configurado',
    );
  });

  it('ensureTenantOwner crea tenant, usuario y OWNER cuando el tenant no existe', async () => {
    const tenantSlug = uniqueTestSlug('ensure-tenant-owner-nuevo');
    const result = await tenantsRepo().ensureTenantOwner(
      { name: 'Tenant directo', slug: tenantSlug },
      {
        email: uniqueEmail('ensure-tenant-owner-nuevo'),
        name: 'Dueño',
        passwordHash: 'hash-inicial',
      },
    );

    expect(result.tenant.slug).toBe(tenantSlug);
    expect(result.userCreated).toBe(true);
    expect(result.membership.role).toBe('OWNER');
    expect(await ownerCount(result.tenant.id)).toBe(1);
  });

  it('promueve una identidad existente con email histórico equivalente si no hay OWNER', async () => {
    const email = uniqueEmail('historico-admin');
    const historicalUser = await db().user.create({
      data: { email: `  ${email.toUpperCase()}  `, passwordHash: 'hash-historico' },
    });
    const { tenant } = await createLegacyTenantWithoutOwnerFixture({
      name: 'Sin propietario',
      slug: uniqueTestSlug('email-historico-admin'),
      membership: { userId: historicalUser.id, role: 'ADMIN' },
    });
    const membership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, userId: historicalUser.id },
    });

    const ensured = await tenantsRepo().ensureTenantOwner(
      { name: tenant.name, slug: tenant.slug },
      { email, name: null, passwordHash: 'hash-no-debe-aplicarse' },
    );

    expect(ensured.user.id).toBe(historicalUser.id);
    expect(ensured.user.email).toBe(`  ${email.toUpperCase()}  `);
    expect(
      (await db().user.findUniqueOrThrow({ where: { id: historicalUser.id } })).passwordHash,
    ).toBe('hash-historico');
    expect(ensured.membership.id).toBe(membership.id);
    expect(ensured.membership.role).toBe('OWNER');
  });

  it('aborta si varias identidades coinciden tras normalizar el email', async () => {
    const email = uniqueEmail('ambiguo');
    const first = await db().user.create({
      data: { email: `  ${email.toUpperCase()}  `, passwordHash: 'hash-1' },
    });
    await db().user.create({
      data: { email: email.toUpperCase(), passwordHash: 'hash-2' },
    });
    const { tenant } = await createLegacyTenantWithoutOwnerFixture({
      name: 'Nombre previo',
      slug: uniqueTestSlug('email-ambiguo'),
    });
    const usersBefore = await db().user.count();

    await expect(
      tenantsRepo().ensureTenantOwner(
        { name: 'Nombre modificado', slug: tenant.slug },
        { email, name: 'No crear', passwordHash: 'hash-no-debe-aplicarse' },
      ),
    ).rejects.toBeInstanceOf(AmbiguousEmailIdentityError);

    expect(await db().user.count()).toBe(usersBefore);
    expect((await db().tenant.findUniqueOrThrow({ where: { id: tenant.id } })).name).toBe(
      'Nombre previo',
    );
    expect(await db().membership.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect((await db().user.findUniqueOrThrow({ where: { id: first.id } })).passwordHash).toBe(
      'hash-1',
    );
  });

  it('revierte un seed si falla la tienda y el reintento no duplica recursos', async () => {
    const repo = tenantsRepo();
    const tenantData = {
      name: 'Seed reintentable',
      slug: uniqueTestSlug('seed-tienda-reintento'),
    };
    const userData = {
      email: uniqueEmail('seed-reintento'),
      name: 'Dueño',
      passwordHash: 'hash-seed',
    };
    const failingRepo = {
      ...repo,
      upsertStore: async () => {
        throw new Error('fallo simulado al crear la tienda');
      },
    };

    await expect(
      seedTenantWithOwner(failingRepo, {
        tenant: tenantData,
        owner: userData,
        store: { slug: 'tienda', name: 'Tienda' },
      }),
    ).rejects.toThrow('fallo simulado al crear la tienda');

    expect(await db().tenant.findUnique({ where: { slug: tenantData.slug } })).toBeNull();
    expect(await db().user.findUnique({ where: { email: userData.email } })).toBeNull();

    const result = await seedTenantWithOwner(repo, {
      tenant: tenantData,
      owner: userData,
      store: { slug: 'tienda', name: 'Tienda' },
    });
    await seedTenantWithOwner(repo, {
      tenant: tenantData,
      owner: userData,
      store: { slug: 'tienda', name: 'Tienda' },
    });

    expect(await db().tenant.count({ where: { slug: tenantData.slug } })).toBe(1);
    expect(await db().user.count({ where: { email: userData.email } })).toBe(1);
    expect(
      await db().membership.count({ where: { tenantId: result.tenant.id, role: 'OWNER' } }),
    ).toBe(1);
    expect(await db().store.count({ where: { tenantId: result.tenant.id, slug: 'tienda' } })).toBe(
      1,
    );
  });

  it('es idempotente con el mismo dueño y no duplica filas', async () => {
    const owner = await createUser('dueno');
    const tenant = await createTenantOwnedBy(owner.id, 'seed-repetido');
    const repo = tenantsRepo();

    const first = await repo.ensureOwnerMembership(tenant.id, owner.id);
    const second = await repo.ensureOwnerMembership(tenant.id, owner.id);

    expect(second.id).toBe(first.id);
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('rechaza un segundo OWNER con un conflicto explicable', async () => {
    const owner = await createUser('dueno');
    const otro = await createUser('otro');
    const tenant = await createTenantOwnedBy(owner.id, 'seed-conflicto');

    await expect(tenantsRepo().ensureOwnerMembership(tenant.id, otro.id)).rejects.toBeInstanceOf(
      DuplicateOwnerError,
    );
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('promueve a OWNER solo cuando el tenant no tiene dueño', async () => {
    const member = await createUser('admin');
    const { tenant } = await createLegacyTenantWithoutOwnerFixture({
      name: 'Sin dueño',
      slug: uniqueTestSlug('sin-dueno'),
      membership: { userId: member.id, role: 'ADMIN' },
    });
    const membership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, userId: member.id },
    });

    const promoted = await tenantsRepo().ensureOwnerMembership(tenant.id, member.id);

    expect(promoted.id).toBe(membership.id);
    expect(promoted.role).toBe('OWNER');
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('falla con un mensaje claro si el tenant no existe', async () => {
    const user = await createUser('huerfano');

    await expect(
      tenantsRepo().ensureOwnerMembership('tenant-inexistente', user.id),
    ).rejects.toThrow(/Tenant inexistente/);
  });

  it('serializa dos recuperaciones concurrentes y deja un solo OWNER', async () => {
    const first = await createUser('candidato-a');
    const second = await createUser('candidato-b');
    const { tenant } = await createLegacyTenantWithoutOwnerFixture({
      name: 'Carrera',
      slug: uniqueTestSlug('carrera-seed'),
    });
    const repo = tenantsRepo();

    const outcomes = await Promise.allSettled([
      repo.ensureOwnerMembership(tenant.id, first.id),
      repo.ensureOwnerMembership(tenant.id, second.id),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({
      reason: expect.any(DuplicateOwnerError),
    });
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('serializa dos ensureTenantOwner concurrentes para el mismo tenant', async () => {
    const { tenant } = await createLegacyTenantWithoutOwnerFixture({
      name: 'Carrera ensure',
      slug: uniqueTestSlug('carrera-ensure-tenant-owner'),
    });
    const firstEmail = uniqueEmail('ensure-candidato-a');
    const secondEmail = uniqueEmail('ensure-candidato-b');
    const repo = tenantsRepo();

    const outcomes = await Promise.allSettled([
      repo.ensureTenantOwner(
        { name: tenant.name, slug: tenant.slug },
        { email: firstEmail, name: null, passwordHash: 'hash-a' },
      ),
      repo.ensureTenantOwner(
        { name: tenant.name, slug: tenant.slug },
        { email: secondEmail, name: null, passwordHash: 'hash-b' },
      ),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === 'rejected')).toMatchObject({
      reason: expect.any(DuplicateOwnerError),
    });
    expect(await db().user.count({ where: { email: { in: [firstEmail, secondEmail] } } })).toBe(1);
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('trata como equivalente el email con espacios y mayúsculas', async () => {
    const owner = await createUser('dueno-normalizado');
    const tenant = await createTenantOwnedBy(owner.id, 'seed-email-normalizado');

    const ensured = await tenantsRepo().ensureTenantOwner(
      { name: tenant.name, slug: tenant.slug },
      { email: `  ${owner.email.toUpperCase()}  `, name: 'Dueño', passwordHash: 'hash-ignorado' },
    );

    expect(ensured.user.id).toBe(owner.id);
    expect(ensured.membership.id).toBe(
      (
        await db().membership.findFirstOrThrow({
          where: { tenantId: tenant.id, role: 'OWNER' },
          select: { id: true },
        })
      ).id,
    );
  });

  it('recupera acceso, tienda y auditoría con el email normalizado en una operación', async () => {
    const owner = await createUser('recupero-normalizado');
    const tenant = await createTenantOwnedBy(owner.id, 'recupero-normalizado');
    const ensured = await recoverTenantOwnerAccess(tenantsRepo(), {
      tenant: { name: tenant.name, slug: tenant.slug },
      owner: {
        email: `  ${owner.email.toUpperCase()}  `,
        name: owner.name,
        passwordHash: 'hash-recuperado',
      },
      store: { slug: 'tienda-recuperada', name: 'Tienda recuperada' },
    });

    expect(ensured.user.id).toBe(owner.id);
    expect((await db().user.findUniqueOrThrow({ where: { id: owner.id } })).passwordHash).toBe(
      'hash-recuperado',
    );
    expect(
      await db().store.findFirst({
        where: { tenantId: tenant.id, slug: 'tienda-recuperada' },
      }),
    ).not.toBeNull();
    expect(
      await db().auditLog.count({
        where: { tenantId: tenant.id, action: 'owner.access_recovered', actorUserId: owner.id },
      }),
    ).toBe(1);
  });

  it('revierte tenant y usuario si falla la escritura de contraseña durante el callback', async () => {
    const repo = tenantsRepo();
    const slug = 'recupero-falla-password';
    const email = 'password-error@recovery.local';

    await expect(
      repo.ensureTenantOwner(
        { name: 'Recupero fallido', slug },
        { email, name: 'Dueño', passwordHash: 'hash-inicial' },
        async (tx) => {
          await tx.user.update({
            where: { id: 'usuario-inexistente' },
            data: { passwordHash: 'hash-nuevo' },
          });
        },
      ),
    ).rejects.toMatchObject({ code: 'P2025' });

    expect(await db().tenant.findUnique({ where: { slug } })).toBeNull();
    expect(await db().user.findUnique({ where: { email } })).toBeNull();
  });

  it('revierte el cambio de contraseña si falla la operación de tienda', async () => {
    const owner = await createUser('store-error-owner');
    const tenant = await createTenantOwnedBy(owner.id, 'recupero-falla-tienda');
    const repo = tenantsRepo();
    const failingRepo = {
      ...repo,
      upsertStore: async () => {
        throw new Error('fallo simulado al persistir la tienda');
      },
    };

    await expect(
      recoverTenantOwnerAccess(failingRepo, {
        tenant: { name: tenant.name, slug: tenant.slug },
        owner: { email: owner.email, name: owner.name, passwordHash: 'hash-nuevo' },
        store: { slug: 'tienda-fallida', name: 'Tienda' },
      }),
    ).rejects.toThrow('fallo simulado al persistir la tienda');

    expect((await db().user.findUniqueOrThrow({ where: { id: owner.id } })).passwordHash).toBe(
      'hash-de-prueba',
    );
    expect(
      await db().store.findFirst({ where: { tenantId: tenant.id, slug: 'tienda-fallida' } }),
    ).toBeNull();
  });

  it('revierte contraseña y tienda si falla la inserción de auditoría', async () => {
    const owner = await createUser('audit-error-owner');
    const tenant = await createTenantOwnedBy(owner.id, 'recupero-falla-auditoria');
    const repo = tenantsRepo();

    await expect(
      repo.ensureTenantOwner(
        { name: tenant.name, slug: tenant.slug },
        { email: owner.email, name: owner.name, passwordHash: 'hash-nuevo' },
        async (tx, ensured) => {
          await tx.user.update({
            where: { id: ensured.user.id },
            data: { passwordHash: 'hash-nuevo' },
          });
          await repo.upsertStore(
            { tenantId: ensured.tenant.id, slug: 'tienda-auditoria' },
            { name: 'Tienda' },
            tx,
          );
          await tx.auditLog.create({
            data: {
              action: 'owner.access_recovered',
              actorUserId: 'usuario-inexistente',
              tenantId: ensured.tenant.id,
              entity: 'User',
              entityId: ensured.user.id,
            },
          });
        },
      ),
    ).rejects.toMatchObject({ code: 'P2003' });

    expect((await db().user.findUniqueOrThrow({ where: { id: owner.id } })).passwordHash).toBe(
      'hash-de-prueba',
    );
    expect(
      await db().store.findFirst({ where: { tenantId: tenant.id, slug: 'tienda-auditoria' } }),
    ).toBeNull();
    expect(
      await db().auditLog.count({
        where: { tenantId: tenant.id, action: 'owner.access_recovered' },
      }),
    ).toBe(0);
  });

  it('serializa la recuperación con la transferencia y no cambia la clave del ex-OWNER', async () => {
    const oldOwner = await createUser('recovery-old-owner');
    const nextOwner = await createUser('recovery-next-owner');
    const tenant = await createTenantOwnedBy(oldOwner.id, 'recupero-con-transferencia');
    const oldMembership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, userId: oldOwner.id, role: 'OWNER' },
      select: { id: true },
    });
    const nextMembership = await db().membership.create({
      data: { userId: nextOwner.id, tenantId: tenant.id, role: 'ADMIN' },
    });
    const repo = tenantsRepo();

    let signalLockHeld!: () => void;
    let releaseTransfer!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      signalLockHeld = resolve;
    });
    const transferGate = new Promise<void>((resolve) => {
      releaseTransfer = resolve;
    });
    let transferPid: number | undefined;
    const transfer = repo.transaction(async (tx) => {
      try {
        const backend = await tx.$queryRaw<Array<{ pid: number }>>`
          SELECT pg_backend_pid() AS pid
        `;
        transferPid = backend[0]?.pid;
        if (transferPid === undefined) {
          throw new Error('No se pudo obtener el PID de la transacción de transferencia');
        }
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "tenants"
          WHERE "id" = ${tenant.id}
          FOR UPDATE
        `;
      } finally {
        signalLockHeld();
      }
      await transferGate;
      await repo.transferOwnershipTx(tx, tenant.id, oldMembership.id, nextMembership.id);
    });

    const startup = await Promise.race([
      lockHeld.then(() => ({ kind: 'locked' as const })),
      transfer.then(
        () => ({ kind: 'finished' as const }),
        (error: unknown) => ({ kind: 'failed' as const, error }),
      ),
    ]);
    if (startup.kind !== 'locked') {
      releaseTransfer();
      const [transferOutcome] = await Promise.allSettled([transfer]);
      if (transferOutcome.status === 'rejected') {
        throw transferOutcome.reason;
      }
      throw new Error('La transferencia terminó antes de adquirir el lock esperado');
    }

    const recovery = recoverTenantOwnerAccess(repo, {
      tenant: { name: tenant.name, slug: tenant.slug },
      owner: { email: oldOwner.email, name: oldOwner.name, passwordHash: 'hash-comprometido' },
      store: { slug: 'recupero-concurrente', name: 'Tienda' },
    });
    let recoveryWaitedForTransfer = false;
    let lockProbeFailed = false;
    let lockProbeError: unknown;
    try {
      if (transferPid === undefined) {
        throw new Error('La transacción no expuso el PID de PostgreSQL');
      }
      recoveryWaitedForTransfer = await waitForTenantLockWait(transferPid);
    } catch (err) {
      lockProbeFailed = true;
      lockProbeError = err;
    } finally {
      releaseTransfer();
    }
    const [transferOutcome, recoveryOutcome] = await Promise.allSettled([transfer, recovery]);
    if (transferOutcome.status === 'rejected') {
      throw transferOutcome.reason;
    }
    if (lockProbeFailed) {
      throw lockProbeError;
    }

    expect(recoveryWaitedForTransfer).toBe(true);
    expect(recoveryOutcome.status).toBe('rejected');
    if (recoveryOutcome.status === 'rejected') {
      expect(recoveryOutcome.reason).toBeInstanceOf(DuplicateOwnerError);
    }
    expect((await db().user.findUniqueOrThrow({ where: { id: oldOwner.id } })).passwordHash).toBe(
      'hash-de-prueba',
    );
    expect(await ownerCount(tenant.id)).toBe(1);
    expect(
      await db().membership.findUniqueOrThrow({ where: { id: nextMembership.id } }),
    ).toMatchObject({
      role: 'OWNER',
    });
    expect(
      await db().store.findFirst({ where: { tenantId: tenant.id, slug: 'recupero-concurrente' } }),
    ).toBeNull();
  });
});

describe('transferencia R1 bajo el índice parcial', () => {
  async function ownedTenantWithAdmin(slug: string) {
    const owner = await createUser('dueno');
    const admin = await createUser('admin');
    const tenant = await createTenantOwnedBy(owner.id, slug);
    const adminMembership = await db().membership.create({
      data: { userId: admin.id, tenantId: tenant.id, role: 'ADMIN' },
    });
    const ownerMembership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, role: 'OWNER' },
    });
    return { owner, admin, tenant, ownerMembership, adminMembership };
  }

  it('intercambia los roles y el índice sigue bloqueando un tercer OWNER', async () => {
    const { tenant, ownerMembership, adminMembership } = await ownedTenantWithAdmin('r1-indice');
    const repo = tenantsRepo();

    await repo.transaction((tx) =>
      repo.transferOwnershipTx(tx, tenant.id, ownerMembership.id, adminMembership.id),
    );

    const owners = await db().membership.findMany({
      where: { tenantId: tenant.id, role: 'OWNER' },
      select: { id: true },
    });
    expect(owners.map((membership) => membership.id)).toEqual([adminMembership.id]);
    expect(await ownerCount(tenant.id)).toBe(1);

    const third = await createUser('tercero');
    await expect(
      db().membership.create({
        data: { userId: third.id, tenantId: tenant.id, role: 'OWNER' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('hace rollback completo si el destino deja de ser ADMIN', async () => {
    const { tenant, ownerMembership } = await ownedTenantWithAdmin('r1-rollback');
    const target = await createUser('objetivo');
    const staffMembership = await db().membership.create({
      data: { userId: target.id, tenantId: tenant.id, role: 'STAFF' },
    });
    const repo = tenantsRepo();

    await expect(
      repo.transaction((tx) =>
        repo.transferOwnershipTx(tx, tenant.id, ownerMembership.id, staffMembership.id),
      ),
    ).rejects.toBeInstanceOf(OwnershipTransferConflict);

    const ownerAfter = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, role: 'OWNER' },
    });
    expect(ownerAfter.id).toBe(ownerMembership.id);
    const targetAfter = await db().membership.findUniqueOrThrow({
      where: { id: staffMembership.id },
    });
    expect(targetAfter.role).toBe('STAFF');
    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('resuelve una sola transferencia cuando dos ADMIN compiten en paralelo', async () => {
    const { tenant, ownerMembership } = await ownedTenantWithAdmin('r1-carrera');
    const otherAdmin = await createUser('admin-b');
    const otherMembership = await db().membership.create({
      data: { userId: otherAdmin.id, tenantId: tenant.id, role: 'ADMIN' },
    });
    const repo = tenantsRepo();

    const outcomes = await Promise.allSettled([
      repo.transaction((tx) =>
        repo.transferOwnershipTx(tx, tenant.id, ownerMembership.id, otherMembership.id),
      ),
      repo.transaction((tx) =>
        repo.transferOwnershipTx(tx, tenant.id, ownerMembership.id, otherMembership.id),
      ),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(await ownerCount(tenant.id)).toBe(1);
  });
});

describe('al menos un OWNER por tenant (B8.1-R3, PostgreSQL real)', () => {
  it('rechaza al commit un tenant creado sin OWNER', async () => {
    const slug = uniqueTestSlug('tenant-sin-owner');
    await expect(
      db().$transaction(async (tx) => {
        await tx.tenant.create({ data: { name: 'Huérfano', slug } });
      }),
    ).rejects.toThrow(/debe conservar exactamente un OWNER/);

    expect(await db().tenant.findUnique({ where: { slug } })).toBeNull();
  });

  it('permite crear tenant y OWNER en la misma transacción', async () => {
    const owner = await createUser('dueno-atomico');
    const slug = uniqueTestSlug('tenant-atomico');

    const tenant = await db().$transaction(async (tx) => {
      const created = await tx.tenant.create({ data: { name: 'Atómico', slug } });
      await tx.membership.create({
        data: { userId: owner.id, tenantId: created.id, role: 'OWNER' },
      });
      return created;
    });

    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('rechaza eliminar al único OWNER de un tenant existente', async () => {
    const owner = await createUser('unico-owner-borrado');
    const tenant = await createTenantOwnedBy(owner.id, 'owner-borrado');
    const membership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, role: 'OWNER' },
      select: { id: true },
    });

    await expect(db().membership.delete({ where: { id: membership.id } })).rejects.toThrow(
      /debe conservar exactamente un OWNER/,
    );

    expect(await ownerCount(tenant.id)).toBe(1);
  });

  it('rechaza degradar al único OWNER a ADMIN', async () => {
    const owner = await createUser('unico-owner-degradado');
    const tenant = await createTenantOwnedBy(owner.id, 'owner-degradado');
    const membership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, role: 'OWNER' },
      select: { id: true },
    });

    await expect(
      db().membership.update({ where: { id: membership.id }, data: { role: 'ADMIN' } }),
    ).rejects.toThrow(/debe conservar exactamente un OWNER/);

    expect((await db().membership.findUniqueOrThrow({ where: { id: membership.id } })).role).toBe(
      'OWNER',
    );
  });

  it('permite eliminar el tenant completo con su OWNER en cascada', async () => {
    const owner = await createUser('owner-borrado-cascada');
    const tenant = await createTenantOwnedBy(owner.id, 'owner-cascada');

    await expect(db().tenant.delete({ where: { id: tenant.id } })).resolves.toMatchObject({
      id: tenant.id,
    });

    expect(await db().tenant.findUnique({ where: { id: tenant.id } })).toBeNull();
    expect(await db().membership.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it('permite quedar sin OWNER dentro de una transacción si se repone antes del commit', async () => {
    const oldOwner = await createUser('transitorio-old-owner');
    const newOwner = await createUser('transitorio-new-owner');
    const tenant = await createTenantOwnedBy(oldOwner.id, 'owner-transitorio');
    const oldMembership = await db().membership.findFirstOrThrow({
      where: { tenantId: tenant.id, role: 'OWNER' },
      select: { id: true },
    });

    await db().$transaction(async (tx) => {
      await tx.membership.delete({ where: { id: oldMembership.id } });
      expect(await tx.membership.count({ where: { tenantId: tenant.id, role: 'OWNER' } })).toBe(0);
      await tx.membership.create({
        data: { userId: newOwner.id, tenantId: tenant.id, role: 'OWNER' },
      });
    });

    const owners = await db().membership.findMany({
      where: { tenantId: tenant.id, role: 'OWNER' },
      select: { userId: true },
    });
    expect(owners.map((membership) => membership.userId)).toEqual([newOwner.id]);
  });

  it('declara ambos triggers como constraint diferidos hasta el commit', async () => {
    const rows = await db().$queryRaw<
      Array<{
        triggerName: string;
        tableName: string;
        deferrable: boolean;
        initiallyDeferred: boolean;
        enabled: string;
      }>
    >`
      SELECT
        tr.tgname AS "triggerName",
        rel.relname AS "tableName",
        tr.tgdeferrable AS "deferrable",
        tr.tginitdeferred AS "initiallyDeferred",
        tr.tgenabled::text AS "enabled"
      FROM pg_trigger AS tr
      JOIN pg_class AS rel ON rel.oid = tr.tgrelid
      JOIN pg_namespace AS ns ON ns.oid = rel.relnamespace
      WHERE ns.nspname = 'public'
        AND NOT tr.tgisinternal
        AND tr.tgname IN (${TENANT_REQUIRE_OWNER_TRIGGER}, ${MEMBERSHIP_REQUIRE_OWNER_TRIGGER})
      ORDER BY tr.tgname
    `;

    expect(rows).toEqual([
      {
        triggerName: MEMBERSHIP_REQUIRE_OWNER_TRIGGER,
        tableName: 'memberships',
        deferrable: true,
        initiallyDeferred: true,
        enabled: 'O',
      },
      {
        triggerName: TENANT_REQUIRE_OWNER_TRIGGER,
        tableName: 'tenants',
        deferrable: true,
        initiallyDeferred: true,
        enabled: 'O',
      },
    ]);
  });
});

describe('roles asignables (B8.1-R2)', () => {
  it('no permite promover a OWNER por cambio de rol ni crear OWNER por alta', async () => {
    const owner = await createUser('dueno');
    const member = await createUser('miembro');
    const tenant = await createTenantOwnedBy(owner.id, 'roles-asignables');
    const membership = await db().membership.create({
      data: { userId: member.id, tenantId: tenant.id, role: 'ADMIN' },
    });
    const repo = tenantsRepo();
    const identity = createIdentityRepository(db());
    const ownerRole = 'OWNER' as unknown as AssignableMembershipRole;

    expect(() => repo.updateMembershipRole(tenant.id, membership.id, ownerRole)).toThrow(
      MembershipRoleNotAllowedError,
    );
    expect(() =>
      identity.createMembership({ userId: member.id, tenantId: tenant.id, role: ownerRole }),
    ).toThrow(MembershipRoleNotAllowedError);

    const after = await db().membership.findUniqueOrThrow({ where: { id: membership.id } });
    expect(after.role).toBe('ADMIN');
    expect(await ownerCount(tenant.id)).toBe(1);
  });
});
