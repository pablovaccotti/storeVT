import type { Prisma, PrismaClient } from '@prisma/client';
import type {
  AbandonedCartFilter,
  AbandonedCartRow,
  AbandonedItemQuantity,
  AbandonedOrderRow,
  AbandonedStatusCount,
  AbandonedTokenCounts,
  AbandonedTokenRow,
} from './listing.js';

// Consultas de B5.4a. Todo el alcance por tenant y tienda se aplica en el WHERE
// del repositorio; los ids que llegan del cliente nunca se usan solos.

const cartSelect = {
  id: true,
  status: true,
  lastActivityAt: true,
} satisfies Prisma.CartSelect;

export function abandonedCartWhere(filter: AbandonedCartFilter): Prisma.CartWhereInput {
  const period =
    filter.from || filter.to
      ? {
          ...(filter.from ? { gte: filter.from } : {}),
          ...(filter.to ? { lte: filter.to } : {}),
        }
      : undefined;
  return {
    tenantId: filter.tenantId,
    storeId: filter.storeId,
    status: filter.status,
    ...(period ? { lastActivityAt: period } : {}),
  };
}

export function createAbandonedCartRepository(db: PrismaClient) {
  return {
    count(filter: AbandonedCartFilter): Promise<number> {
      return db.cart.count({ where: abandonedCartWhere(filter) });
    },
    list(
      filter: AbandonedCartFilter & { skip: number; take: number },
    ): Promise<AbandonedCartRow[]> {
      return db.cart.findMany({
        where: abandonedCartWhere(filter),
        select: cartSelect,
        // `id` desempata la misma última actividad para paginar de forma estable.
        orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      });
    },
    async itemQuantities(cartIds: string[]): Promise<AbandonedItemQuantity[]> {
      if (cartIds.length === 0) {
        return [];
      }
      const rows = await db.cartItem.groupBy({
        by: ['cartId'],
        where: { cartId: { in: cartIds } },
        _sum: { quantity: true },
      });
      return rows.map((row) => ({
        cartId: row.cartId,
        quantity: row._sum.quantity ?? 0,
      }));
    },
    async tokens(cartIds: string[]): Promise<AbandonedTokenRow[]> {
      if (cartIds.length === 0) {
        return [];
      }
      return db.abandonToken.findMany({
        where: { cartId: { in: cartIds } },
        select: { cartId: true, used: true, expiresAt: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    },
    async orders(cartIds: string[]): Promise<AbandonedOrderRow[]> {
      if (cartIds.length === 0) {
        return [];
      }
      return db.order.findMany({
        where: { cartId: { in: cartIds } },
        select: { cartId: true, id: true, status: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    },
    async statusCounts(tenantId: string, storeId: string): Promise<AbandonedStatusCount[]> {
      const rows = await db.cart.groupBy({
        by: ['status'],
        where: { tenantId, storeId },
        _count: { _all: true },
      });
      return rows.map((row) => ({ status: row.status, count: row._count._all }));
    },
    async tokenCounts(tenantId: string, storeId: string, now: Date): Promise<AbandonedTokenCounts> {
      const scope = { cart: { is: { tenantId, storeId } } } satisfies Prisma.AbandonTokenWhereInput;
      const [used, unused, expired] = await Promise.all([
        db.abandonToken.count({ where: { ...scope, used: true } }),
        db.abandonToken.count({ where: { ...scope, used: false } }),
        db.abandonToken.count({
          where: { ...scope, used: false, expiresAt: { lte: now } },
        }),
      ]);
      return { active: unused - expired, used, expired };
    },
    cartsWithOrders(tenantId: string, storeId: string): Promise<number> {
      return db.cart.count({
        where: { tenantId, storeId, orders: { some: {} } },
      });
    },
  };
}

export type AbandonedCartRepository = ReturnType<typeof createAbandonedCartRepository>;
