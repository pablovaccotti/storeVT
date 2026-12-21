import type { Prisma, PrismaClient, Role, Store, StoreStatus, Tenant } from '@prisma/client';
import {
  DuplicateOwnerError,
  OwnershipTransferConflict,
  assertAssignableRole,
  type AssignableMembershipRole,
} from '../../lib/membership-invariants.js';
import { isOwnerMembershipViolation } from '../../lib/prisma-errors.js';
import { normalizeEmail } from '../../lib/normalize-email.js';
import { createIdentityRepository } from '../identity/repository.js';

// La transferencia de propiedad se ejecuta en una transacción con guardas de
// rol: si cualquiera de las dos membresías cambió entre la lectura y la
// escritura, no se degrada la propiedad ni se promueve a medias.
export { OwnershipTransferConflict };

type EnsureTenantOwnerContext = {
  tenant: { id: string };
  user: { id: string; email: string; name: string | null };
  userCreated: boolean;
};

type AfterEnsureTenantOwner = (
  tx: Prisma.TransactionClient,
  owner: EnsureTenantOwnerContext,
) => Promise<void>;

async function transferOwnershipInTransaction(
  tx: Prisma.TransactionClient,
  tenantId: string,
  fromMembershipId: string,
  toMembershipId: string,
): Promise<void> {
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "tenants"
    WHERE "id" = ${tenantId}
    FOR UPDATE
  `;
  // El índice parcial (B8.1-R2) garantiza a lo sumo un OWNER, pero un estado
  // previo inconsistente (cero OWNER, o duplicados si la migración todavía no
  // se aplicó) convertiría la transferencia en un intercambio parcial. Se
  // verifica con el tenant bloqueado, así que el conteo es estable.
  const ownerCount = await tx.membership.count({ where: { tenantId, role: 'OWNER' } });
  if (ownerCount !== 1) {
    throw new OwnershipTransferConflict();
  }
  const previous = await tx.membership.updateMany({
    where: { id: fromMembershipId, tenantId, role: 'OWNER' },
    data: { role: 'ADMIN' },
  });
  if (previous.count !== 1) {
    throw new OwnershipTransferConflict();
  }
  const next = await tx.membership.updateMany({
    where: { id: toMembershipId, tenantId, role: 'ADMIN' },
    data: { role: 'OWNER' },
  });
  if (next.count !== 1) {
    throw new OwnershipTransferConflict();
  }
}

export function createTenantsRepository(db: PrismaClient) {
  return {
    transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
      return db.$transaction(fn);
    },
    // Operación segura para seed y recuperación (B8.1-R2). Revisa el OWNER
    // antes de crear usuarios o modificar el tenant. Toda la decisión y las
    // escrituras posteriores, incluido el callback, quedan protegidas por una
    // única transacción y el mismo bloqueo de tenant que la transferencia.
    async ensureTenantOwner(
      tenantData: { name: string; slug: string },
      userData: { email: string; name: string | null; passwordHash: string },
      afterEnsure?: AfterEnsureTenantOwner,
    ) {
      const normalizedEmail = normalizeEmail(userData.email);
      let tenantIdHint: string | null = null;
      try {
        return await db.$transaction(async (tx) => {
          let tenant = await tx.tenant.findUnique({ where: { slug: tenantData.slug } });
          if (!tenant) {
            tenant = await tx.tenant.create({ data: tenantData });
          } else {
            await tx.$queryRaw<Array<{ id: string }>>`
              SELECT "id" FROM "tenants"
              WHERE "id" = ${tenant.id}
              FOR UPDATE
            `;
          }
          tenantIdHint = tenant.id;

          const user =
            await createIdentityRepository(tx).findUserByNormalizedEmail(normalizedEmail);
          const owner = await tx.membership.findFirst({
            where: { tenantId: tenant.id, role: 'OWNER' },
            include: { user: { select: { id: true, email: true, name: true } } },
          });
          if (owner) {
            if (normalizeEmail(owner.user.email) === normalizedEmail) {
              const ensured = {
                tenant,
                user: owner.user,
                membership: owner,
                userCreated: false,
              };
              await afterEnsure?.(tx, ensured);
              return ensured;
            }
            throw new DuplicateOwnerError(tenant.id);
          }

          const userCreated = user === null;
          const ensuredUser =
            user ??
            (await tx.user.create({
              data: {
                email: normalizedEmail,
                name: userData.name,
                passwordHash: userData.passwordHash,
              },
            }));
          const membership = await tx.membership.upsert({
            where: { userId_tenantId: { userId: ensuredUser.id, tenantId: tenant.id } },
            update: { role: 'OWNER' satisfies Role },
            create: { userId: ensuredUser.id, tenantId: tenant.id, role: 'OWNER' satisfies Role },
            select: { id: true, userId: true, tenantId: true, role: true },
          });
          const ensured = { tenant, user: ensuredUser, membership, userCreated };
          await afterEnsure?.(tx, ensured);
          return ensured;
        });
      } catch (err) {
        if (isOwnerMembershipViolation(err)) {
          throw new DuplicateOwnerError(tenantIdHint ?? 'tenant-desconocido');
        }
        throw err;
      }
    },
    // Creación atómica: tenant + membresía OWNER (sin huérfanos).
    createTenantWithOwner(data: { name: string; slug: string }, ownerUserId: string) {
      return db.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({ data });
        await tx.membership.create({
          data: { userId: ownerUserId, tenantId: tenant.id, role: 'OWNER' satisfies Role },
        });
        return tenant;
      });
    },
    upsertTenant(
      where: { slug: string },
      data: { name: string; slug: string },
      tx?: Prisma.TransactionClient,
    ): Promise<Tenant> {
      return (tx ?? db).tenant.upsert({ where, update: { name: data.name }, create: data });
    },
    // Recuperación por userId para herramientas internas. Los conflictos
    // ambiguos de P2002 se propagan; solo el índice nombrado se traduce.
    async ensureOwnerMembership(tenantId: string, userId: string) {
      try {
        return await db.$transaction(async (tx) => {
          const locked = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "tenants"
            WHERE "id" = ${tenantId}
            FOR UPDATE
          `;
          if (locked.length === 0) {
            throw new Error(`Tenant inexistente: ${tenantId}`);
          }
          const owner = await tx.membership.findFirst({
            where: { tenantId, role: 'OWNER' },
            select: { id: true, userId: true, tenantId: true, role: true },
          });
          if (owner) {
            if (owner.userId === userId) {
              return owner;
            }
            throw new DuplicateOwnerError(tenantId);
          }
          return tx.membership.upsert({
            where: { userId_tenantId: { userId, tenantId } },
            update: { role: 'OWNER' satisfies Role },
            create: { userId, tenantId, role: 'OWNER' satisfies Role },
            select: { id: true, userId: true, tenantId: true, role: true },
          });
        });
      } catch (err) {
        if (isOwnerMembershipViolation(err)) {
          throw new DuplicateOwnerError(tenantId);
        }
        throw err;
      }
    },
    findOwnerMembership(tenantId: string) {
      return db.membership.findFirst({
        where: { tenantId, role: 'OWNER' },
        select: { id: true, userId: true, user: { select: { email: true } } },
      });
    },
    createStore(data: { tenantId: string; name: string; slug: string }) {
      return db.store.create({ data });
    },
    upsertStore(
      where: { tenantId: string; slug: string },
      data: { name: string },
      tx?: Prisma.TransactionClient,
    ): Promise<Store> {
      return (tx ?? db).store.upsert({
        where: { tenantId_slug: { tenantId: where.tenantId, slug: where.slug } },
        update: { name: data.name },
        create: { tenantId: where.tenantId, slug: where.slug, name: data.name },
      });
    },
    listStores(tenantId: string) {
      return db.store.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
      });
    },
    findStore(tenantId: string, storeId: string) {
      return db.store.findFirst({ where: { id: storeId, tenantId } });
    },
    updateStore(
      storeId: string,
      data: { name?: string; status?: StoreStatus; themePreset?: string },
    ) {
      return db.store.update({ where: { id: storeId }, data });
    },
    // Gestión del equipo (B8.1). Todas las consultas exigen tenantId; el panel
    // nunca opera sobre una membresía de otro comercio.
    listMemberships(tenantId: string) {
      return db.membership.findMany({
        where: { tenantId },
        include: { user: { select: { id: true, email: true, name: true } } },
        orderBy: { createdAt: 'asc' },
      });
    },
    findMembership(tenantId: string, membershipId: string) {
      return db.membership.findFirst({
        where: { id: membershipId, tenantId },
        select: { id: true, userId: true, role: true },
      });
    },
    findMembershipByUser(tenantId: string, userId: string) {
      return db.membership.findFirst({
        where: { tenantId, userId },
        select: { id: true, userId: true, role: true },
      });
    },
    // Intercambio atómico OWNER -> ADMIN y ADMIN -> OWNER dentro de la
    // transacción aportada por el servicio. No abre una segunda transacción.
    transferOwnershipTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      fromMembershipId: string,
      toMembershipId: string,
    ): Promise<void> {
      return transferOwnershipInTransaction(tx, tenantId, fromMembershipId, toMembershipId);
    },
    findMembershipWithUser(tenantId: string, membershipId: string) {
      return db.membership.findFirst({
        where: { id: membershipId, tenantId },
        include: { user: { select: { id: true, email: true, name: true } } },
      });
    },
    findMembershipWithUserTx(tx: Prisma.TransactionClient, tenantId: string, membershipId: string) {
      return tx.membership.findFirst({
        where: { id: membershipId, tenantId },
        include: { user: { select: { id: true, email: true, name: true } } },
      });
    },
    findMembershipByUserTx(tx: Prisma.TransactionClient, tenantId: string, userId: string) {
      return tx.membership.findFirst({
        where: { tenantId, userId },
        select: { id: true, userId: true, role: true },
      });
    },
    updateMembershipRole(tenantId: string, membershipId: string, role: AssignableMembershipRole) {
      // El tipo excluye OWNER; la guarda cubre callers JS (scripts, seeds).
      assertAssignableRole(role);
      // Excluye OWNER también en la escritura: si otra operación promovió la
      // membresía entre la lectura y el update, no se degrada la propiedad.
      return db.membership
        .updateMany({
          where: { id: membershipId, tenantId, role: { not: 'OWNER' } },
          data: { role },
        })
        .then((result) => result.count);
    },
    deleteMembership(tenantId: string, membershipId: string) {
      return db.membership
        .deleteMany({ where: { id: membershipId, tenantId, role: { not: 'OWNER' } } })
        .then((result) => result.count);
    },
  };
}

export type TenantsRepository = ReturnType<typeof createTenantsRepository>;
