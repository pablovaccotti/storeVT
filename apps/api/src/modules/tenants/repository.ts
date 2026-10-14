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
  };
}

export type TenantsRepository = ReturnType<typeof createTenantsRepository>;
