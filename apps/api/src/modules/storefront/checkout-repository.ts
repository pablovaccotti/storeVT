import type {
  CheckoutStatus,
  CheckoutStep,
  FulfillmentType,
  Prisma,
  PrismaClient,
} from '@prisma/client';

// Acceso a datos de CheckoutSession (B5.1). El alcance por tienda/carrito/
// dueño lo impone el servicio; aquí solo operaciones por claves exactas.

export type CheckoutRow = {
  id: string;
  tenantId: string;
  storeId: string;
  cartId: string;
  ownerKey: string;
  tokenHash: string;
  status: CheckoutStatus;
  currentStep: CheckoutStep;
  fulfillmentType: FulfillmentType | null;
  contactJson: unknown;
  addressJson: unknown;
  shippingMethod: string | null;
  shippingQuotedAt?: Date | null;
  shippingQuoteJson?: unknown;
  paymentMethod: string | null;
  reviewSubtotal: { toString(): string } | null;
  reviewShippingTotal: { toString(): string } | null;
  reviewShippingMethod: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export interface CheckoutCreateInput {
  tenantId: string;
  storeId: string;
  cartId: string;
  ownerKey: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface CheckoutReviewInput {
  subtotal: string;
  shippingTotal: string;
  shippingMethod: string;
}

const checkoutSelect = {
  id: true,
  tenantId: true,
  storeId: true,
  cartId: true,
  ownerKey: true,
  tokenHash: true,
  status: true,
  currentStep: true,
  fulfillmentType: true,
  contactJson: true,
  addressJson: true,
  shippingMethod: true,
  shippingQuotedAt: true,
  shippingQuoteJson: true,
  paymentMethod: true,
  reviewSubtotal: true,
  reviewShippingTotal: true,
  reviewShippingMethod: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
};

export function createCheckoutRepository(db: PrismaClient) {
  return {
    findActiveByCart(cartId: string): Promise<CheckoutRow | null> {
      // findFirst: la unicidad de ACTIVE la garantiza un índice parcial
      // (ver migración), no una restricción Prisma.
      return db.checkoutSession.findFirst({
        where: { cartId, status: 'ACTIVE' },
        orderBy: { updatedAt: 'desc' },
        select: checkoutSelect,
      });
    },
    findById(id: string): Promise<CheckoutRow | null> {
      return db.checkoutSession.findUnique({ where: { id }, select: checkoutSelect });
    },
    findByTokenHash(tokenHash: string): Promise<CheckoutRow | null> {
      return db.checkoutSession.findUnique({ where: { tokenHash }, select: checkoutSelect });
    },
    create(input: CheckoutCreateInput): Promise<CheckoutRow> {
      return db.checkoutSession.create({ data: { ...input }, select: checkoutSelect });
    },
    updateStep(
      id: string,
      step: CheckoutStep,
      data: {
        contactJson?: Prisma.InputJsonValue;
        addressJson?: Prisma.InputJsonValue;
        shippingMethod?: string;
        paymentMethod?: string;
      },
    ): Promise<CheckoutRow> {
      return db.checkoutSession.update({
        where: { id },
        data: { currentStep: step, ...data },
        select: checkoutSelect,
      });
    },
    transitionStatus(
      id: string,
      from: CheckoutStatus,
      to: CheckoutStatus,
    ): Promise<CheckoutRow | null> {
      return db.$transaction(async (tx) => {
        const changed = await tx.checkoutSession.updateMany({
          where: { id, status: from },
          data: { status: to },
        });
        if (changed.count === 0) {
          return null;
        }
        return tx.checkoutSession.findUnique({ where: { id }, select: checkoutSelect });
      });
    },
    setReview(id: string, input: CheckoutReviewInput): Promise<CheckoutRow> {
      return db.checkoutSession.update({
        where: { id },
        data: {
          reviewSubtotal: input.subtotal,
          reviewShippingTotal: input.shippingTotal,
          reviewShippingMethod: input.shippingMethod,
        },
        select: checkoutSelect,
      });
    },
    updateTokenHash(id: string, tokenHash: string): Promise<CheckoutRow> {
      return db.checkoutSession.update({
        where: { id },
        data: { tokenHash },
        select: checkoutSelect,
      });
    },
  };
}

export type CheckoutRepository = ReturnType<typeof createCheckoutRepository>;
