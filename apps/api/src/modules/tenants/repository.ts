import type { PrismaClient, Role, StoreStatus } from '@prisma/client';

export function createTenantsRepository(db: PrismaClient) {
  return {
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
    upsertTenant(where: { slug: string }, data: { name: string; slug: string }) {
      return db.tenant.upsert({ where, update: { name: data.name }, create: data });
    },
    ensureOwnerMembership(tenantId: string, userId: string) {
      return db.membership.upsert({
        where: { userId_tenantId: { userId, tenantId } },
        update: {},
        create: { userId, tenantId, role: 'OWNER' satisfies Role },
      });
    },
    createStore(data: { tenantId: string; name: string; slug: string }) {
      return db.store.create({ data });
    },
    upsertStore(where: { tenantId: string; slug: string }, data: { name: string }) {
      return db.store.upsert({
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
    updateStore(storeId: string, data: { name?: string; status?: StoreStatus }) {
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
    findMembershipWithUser(tenantId: string, membershipId: string) {
      return db.membership.findFirst({
        where: { id: membershipId, tenantId },
        include: { user: { select: { id: true, email: true, name: true } } },
      });
    },
    updateMembershipRole(tenantId: string, membershipId: string, role: Role) {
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
