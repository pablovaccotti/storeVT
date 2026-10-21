import type { CartStatus, PrismaClient } from '@prisma/client';

// Acceso a datos del carrito persistido (B5.0, D31). Todo el alcance por
// tienda lo impone el servicio; aquí solo operaciones por claves exactas.

export type CartRow = {
  id: string;
  tenantId: string;
  storeId: string;
  ownerUserId: string | null;
  guestTokenHash: string | null;
  ownerKey: string;
  currency: string;
  status: CartStatus;
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export interface CartCreateInput {
  tenantId: string;
  storeId: string;
  ownerUserId?: string;
  guestTokenHash?: string;
  ownerKey: string;
  currency: string;
}

export const cartSelect = {
  id: true,
  tenantId: true,
  storeId: true,
  ownerUserId: true,
  guestTokenHash: true,
  ownerKey: true,
  currency: true,
  status: true,
  lastActivityAt: true,
  createdAt: true,
  updatedAt: true,
};

export function createCartRepository(db: PrismaClient) {
  return {
    findByOwner(storeId: string, ownerKey: string, status: CartStatus): Promise<CartRow | null> {
      // findFirst: la unicidad de ACTIVE la garantiza un índice parcial
      // (ver migración), no una restricción Prisma.
      return db.cart.findFirst({
        where: { storeId, ownerKey, status },
        orderBy: { updatedAt: 'desc' },
        select: cartSelect,
      });
    },
    findById(id: string): Promise<CartRow | null> {
      return db.cart.findUnique({ where: { id }, select: cartSelect });
    },
    findByIdForTenant(tenantId: string, id: string): Promise<CartRow | null> {
      return db.cart.findFirst({ where: { id, tenantId }, select: cartSelect });
    },
    create(input: CartCreateInput): Promise<CartRow> {
      return db.cart.create({
        data: {
          tenantId: input.tenantId,
          storeId: input.storeId,
          ownerUserId: input.ownerUserId ?? null,
          guestTokenHash: input.guestTokenHash ?? null,
          ownerKey: input.ownerKey,
          currency: input.currency,
        },
        select: cartSelect,
      });
    },
    touch(id: string, now: Date): Promise<CartRow> {
      return db.cart.update({
        where: { id },
        data: { lastActivityAt: now },
        select: cartSelect,
      });
    },
    setStatus(id: string, status: CartStatus, now: Date): Promise<CartRow> {
      return db.cart.update({
        where: { id },
        data: { status, lastActivityAt: now },
        select: cartSelect,
      });
    },
    async remove(id: string): Promise<void> {
      // Los ítems se eliminan en cascada (CartItem.cartId, onDelete Cascade).
      await db.cart.delete({ where: { id }, select: { id: true } });
    },
    listItems(cartId: string) {
      return db.cartItem.findMany({
        where: { cartId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, cartId: true, productId: true, variantId: true, quantity: true },
      });
    },
    countItems(cartId: string): Promise<number> {
      return db.cartItem.count({ where: { cartId } });
    },
  };
}

export type CartRepository = ReturnType<typeof createCartRepository>;
