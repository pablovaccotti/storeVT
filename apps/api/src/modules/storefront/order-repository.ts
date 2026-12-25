import type { FulfillmentType, OrderStatus, PaymentStatus, PrismaClient } from '@prisma/client';

// Acceso a datos de pedidos PENDING (B5.2a). El alcance por tienda/dueño lo
// impone el servicio; aquí solo operaciones por claves exactas.

export type OrderRow = {
  id: string;
  tenantId: string;
  storeId: string;
  cartId: string;
  checkoutId: string;
  ownerKey: string;
  ownerUserId: string | null;
  number: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  subtotal: { toFixed(digits: number): string };
  shippingTotal: { toFixed(digits: number): string };
  total: { toFixed(digits: number): string };
  contactJson: unknown;
  addressJson: unknown;
  fulfillmentType: FulfillmentType | null;
  shippingMethod: string | null;
  shippingQuoteJson: unknown;
  shippingCarrier: string | null;
  shippingEstimatedDaysMin: number | null;
  shippingEstimatedDaysMax: number | null;
  shippingQuotedAt: Date | null;
  paymentMethod: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const orderSelect = {
  id: true,
  tenantId: true,
  storeId: true,
  cartId: true,
  checkoutId: true,
  ownerKey: true,
  ownerUserId: true,
  number: true,
  status: true,
  paymentStatus: true,
  currency: true,
  subtotal: true,
  shippingTotal: true,
  total: true,
  contactJson: true,
  addressJson: true,
  fulfillmentType: true,
  shippingMethod: true,
  shippingQuoteJson: true,
  shippingCarrier: true,
  shippingEstimatedDaysMin: true,
  shippingEstimatedDaysMax: true,
  shippingQuotedAt: true,
  paymentMethod: true,
  createdAt: true,
  updatedAt: true,
};

export function createOrderRepository(db: PrismaClient) {
  return {
    findByCheckout(checkoutId: string): Promise<OrderRow | null> {
      return db.order.findUnique({ where: { checkoutId }, select: orderSelect });
    },
    findByNumber(tenantId: string, number: number): Promise<OrderRow | null> {
      return db.order.findUnique({
        where: { tenantId_number: { tenantId, number } },
        select: orderSelect,
      });
    },
    listItems(orderId: string) {
      return db.orderItem.findMany({
        where: { orderId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          productId: true,
          variantId: true,
          productName: true,
          variantName: true,
          sku: true,
          unitPrice: true,
          quantity: true,
          lineTotal: true,
        },
      });
    },
    findShipmentSummary(orderId: string) {
      return db.shipment.findUnique({
        where: { orderId },
        select: {
          status: true,
          carrierProvider: true,
          trackingCode: true,
          trackingUrl: true,
          estimatedDeliveryDate: true,
          isManual: true,
          events: {
            orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
            select: {
              status: true,
              source: true,
              description: true,
              occurredAt: true,
            },
          },
        },
      });
    },
    listReservations(orderId: string) {
      return db.stockReservation.findMany({
        where: { orderId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, variantId: true, quantity: true, status: true, expiresAt: true },
      });
    },
  };
}

export type OrderRepository = ReturnType<typeof createOrderRepository>;
