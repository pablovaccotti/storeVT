import type { OrderStatus, PaymentStatus, Prisma, PrismaClient } from '@prisma/client';

// Lectura administrativa de pedidos (B7.3a). Todas las consultas exigen
// `tenantId`; el store y el dueño no se usan como alcance porque el panel
// opera sobre el comercio completo. El detalle se busca por id + tenant.

export interface AdminOrderListFilter {
  tenantId: string;
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  number?: number;
  // B7.3c: búsqueda por cliente y período. Las fechas ya llegan resueltas a
  // instantes ISO por la validación; el repositorio no interpreta husos.
  search?: string;
  from?: Date;
  to?: Date;
}

const listSelect = {
  id: true,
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
  paymentMethod: true,
  createdAt: true,
  store: { select: { id: true, name: true, slug: true } },
  _count: { select: { items: true } },
} satisfies Prisma.OrderSelect;

const detailSelect = {
  ...listSelect,
  updatedAt: true,
  items: {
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
  },
  events: {
    orderBy: { createdAt: 'desc' },
    select: { id: true, action: true, metadata: true, createdAt: true },
  },
  reservations: {
    orderBy: { createdAt: 'asc' },
    select: { id: true, variantId: true, quantity: true, status: true, expiresAt: true },
  },
  shipment: {
    select: {
      id: true,
      orderId: true,
      method: true,
      carrierProvider: true,
      trackingCode: true,
      trackingUrl: true,
      status: true,
      isManual: true,
      estimatedDeliveryDate: true,
      shippedAt: true,
      deliveredAt: true,
      createdAt: true,
      updatedAt: true,
      events: {
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          status: true,
          source: true,
          description: true,
          externalEventId: true,
          occurredAt: true,
          createdAt: true,
        },
      },
    },
  },
} satisfies Prisma.OrderSelect;

export const shipmentSelect = {
  id: true,
  tenantId: true,
  storeId: true,
  orderId: true,
  method: true,
  carrierProvider: true,
  trackingCode: true,
  trackingUrl: true,
  status: true,
  isManual: true,
  estimatedDeliveryDate: true,
  shippedAt: true,
  deliveredAt: true,
  createdAt: true,
  updatedAt: true,
  events: {
    orderBy: [{ occurredAt: 'desc' as const }, { createdAt: 'desc' as const }],
    select: {
      id: true,
      status: true,
      source: true,
      description: true,
      externalEventId: true,
      occurredAt: true,
      createdAt: true,
    },
  },
} satisfies Prisma.ShipmentSelect;

export type AdminShipmentRow = Prisma.ShipmentGetPayload<{ select: typeof shipmentSelect }>;

// Datos mínimos para decidir una mutación. La fila se bloquea con
// `FOR UPDATE` dentro de la transacción antes de leerla.
const mutationSelect = {
  id: true,
  tenantId: true,
  storeId: true,
  number: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  fulfillmentType: true,
  shippingMethod: true,
} satisfies Prisma.OrderSelect;

export type AdminOrderListRow = Prisma.OrderGetPayload<{ select: typeof listSelect }>;
export type AdminOrderDetailRow = Prisma.OrderGetPayload<{ select: typeof detailSelect }>;
export type AdminOrderMutationRow = Prisma.OrderGetPayload<{ select: typeof mutationSelect }>;

// El contacto vive en JSON porque el checkout no crea `Customer` (D34). La
// búsqueda cubre nombre, email y teléfono con `string_contains`; nombre y email
// son insensibles a mayúsculas y el teléfono se compara tal cual porque solo
// contiene dígitos y símbolos.
export function adminOrderWhereOf(filter: AdminOrderListFilter): Prisma.OrderWhereInput {
  const search = filter.search?.trim() ?? '';
  return {
    tenantId: filter.tenantId,
    ...(filter.status !== undefined ? { status: filter.status } : {}),
    ...(filter.paymentStatus !== undefined ? { paymentStatus: filter.paymentStatus } : {}),
    ...(filter.number !== undefined ? { number: filter.number } : {}),
    ...(filter.from !== undefined || filter.to !== undefined
      ? {
          createdAt: {
            ...(filter.from !== undefined ? { gte: filter.from } : {}),
            ...(filter.to !== undefined ? { lte: filter.to } : {}),
          },
        }
      : {}),
    ...(search.length > 0
      ? {
          OR: [
            { contactJson: { path: ['name'], string_contains: search, mode: 'insensitive' } },
            { contactJson: { path: ['email'], string_contains: search, mode: 'insensitive' } },
            { contactJson: { path: ['phone'], string_contains: search } },
          ],
        }
      : {}),
  };
}

export interface AdminOrderStatusCount {
  status: OrderStatus;
  _count: { _all: number };
}

export interface AdminOrderPaymentCount {
  paymentStatus: PaymentStatus;
  _count: { _all: number };
}

export function createAdminOrderRepository(db: PrismaClient) {
  return {
    count(filter: AdminOrderListFilter): Promise<number> {
      return db.order.count({ where: adminOrderWhereOf(filter) });
    },
    // Agregados por tenant para el resumen del panel: no hay importes ni
    // métricas derivadas; el servicio solo traduce los grupos a conteos.
    statusCounts(tenantId: string) {
      return db.order.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: { _all: true },
      });
    },
    paymentCounts(tenantId: string) {
      return db.order.groupBy({
        by: ['paymentStatus'],
        where: { tenantId },
        _count: { _all: true },
      });
    },
    recent(tenantId: string, take: number) {
      return db.order.findMany({
        where: { tenantId },
        select: listSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
      });
    },
    list(filter: AdminOrderListFilter & { skip: number; take: number }) {
      return db.order.findMany({
        where: adminOrderWhereOf(filter),
        select: listSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      });
    },
    findById(tenantId: string, orderId: string): Promise<AdminOrderDetailRow | null> {
      return db.order.findFirst({
        where: { id: orderId, tenantId },
        select: detailSelect,
      });
    },

    transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
      return db.$transaction(fn);
    },

    // Bloqueo pesimista por pedido + tenant. Un id ajeno no se revela: la
    // consulta devuelve vacío y el servicio responde 404.
    async lockForMutation(
      tx: Prisma.TransactionClient,
      tenantId: string,
      orderId: string,
    ): Promise<AdminOrderMutationRow | null> {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "orders"
        WHERE "id" = ${orderId} AND "tenantId" = ${tenantId}
        FOR UPDATE
      `;
      if (locked.length === 0) {
        return null;
      }
      return tx.order.findFirst({
        where: { id: orderId, tenantId },
        select: mutationSelect,
      });
    },

    listActiveReservations(tx: Prisma.TransactionClient, tenantId: string, orderId: string) {
      return tx.stockReservation.findMany({
        where: { orderId, tenantId, status: 'ACTIVE' },
        orderBy: { variantId: 'asc' },
        select: { id: true, orderId: true, variantId: true, quantity: true, expiresAt: true },
      });
    },

    // Consumo de una venta confirmada (D36): el stock ya se descontó al
    // reservar, así que solo cambia el estado de la reserva. No genera
    // movimiento de cantidad cero.
    consumeReservations(
      tx: Prisma.TransactionClient,
      tenantId: string,
      orderId: string,
    ): Promise<number> {
      return tx.stockReservation
        .updateMany({
          where: { orderId, tenantId, status: 'ACTIVE' },
          data: { status: 'CONSUMED' },
        })
        .then((result) => result.count);
    },

    updateStatus(
      tx: Prisma.TransactionClient,
      tenantId: string,
      orderId: string,
      from: OrderStatus,
      to: OrderStatus,
    ): Promise<number> {
      return tx.order
        .updateMany({
          where: { id: orderId, tenantId, status: from },
          data: { status: to },
        })
        .then((result) => result.count);
    },

    // Confirmar y rechazar exigen PENDING/PENDING en la misma condición:
    // una segunda solicitud concurrente actualiza 0 filas.
    confirmTransfer(
      tx: Prisma.TransactionClient,
      tenantId: string,
      orderId: string,
    ): Promise<number> {
      return tx.order
        .updateMany({
          where: { id: orderId, tenantId, status: 'PENDING', paymentStatus: 'PENDING' },
          data: { status: 'CONFIRMED', paymentStatus: 'APPROVED' },
        })
        .then((result) => result.count);
    },

    collectCash(tx: Prisma.TransactionClient, tenantId: string, orderId: string): Promise<number> {
      return tx.order
        .updateMany({
          where: {
            id: orderId,
            tenantId,
            paymentMethod: 'cash',
            paymentStatus: 'PENDING',
            status: { in: ['CONFIRMED', 'PREPARING', 'SHIPPED', 'DELIVERED'] },
          },
          data: { paymentStatus: 'APPROVED' },
        })
        .then((result) => result.count);
    },

    rejectTransfer(
      tx: Prisma.TransactionClient,
      tenantId: string,
      orderId: string,
    ): Promise<number> {
      return tx.order
        .updateMany({
          where: { id: orderId, tenantId, status: 'PENDING', paymentStatus: 'PENDING' },
          data: { paymentStatus: 'REJECTED' },
        })
        .then((result) => result.count);
    },

    createEvent(
      tx: Prisma.TransactionClient,
      orderId: string,
      action: string,
      metadata: Prisma.InputJsonValue,
    ) {
      return tx.orderEvent.create({ data: { orderId, action, metadata } });
    },

    findShipment(
      client: PrismaClient | Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      orderId: string,
    ): Promise<AdminShipmentRow | null> {
      return client.shipment.findFirst({
        where: { tenantId, storeId, orderId },
        select: shipmentSelect,
      });
    },

    createShipment(
      tx: Prisma.TransactionClient,
      data: {
        tenantId: string;
        storeId: string;
        orderId: string;
        method: string | null;
        isManual: boolean;
      },
    ): Promise<AdminShipmentRow> {
      return tx.shipment.create({
        data: {
          tenantId: data.tenantId,
          storeId: data.storeId,
          orderId: data.orderId,
          method: data.method,
          isManual: data.isManual,
          status: 'PENDING_PREPARATION',
        },
        select: shipmentSelect,
      });
    },

    async updateShipment(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      orderId: string,
      data: Prisma.ShipmentUpdateInput,
    ): Promise<AdminShipmentRow | null> {
      const existing = await tx.shipment.findFirst({
        where: { tenantId, storeId, orderId },
        select: { id: true },
      });
      if (!existing) {
        return null;
      }
      return tx.shipment.update({
        where: { id: existing.id },
        data,
        select: shipmentSelect,
      });
    },

    createShipmentEvent(
      tx: Prisma.TransactionClient,
      shipmentId: string,
      data: {
        status: string;
        source: string;
        description: string | null;
        externalEventId: string | null;
        occurredAt: Date;
      },
    ) {
      return tx.shipmentEvent.create({
        data: {
          shipmentId,
          status: data.status,
          source: data.source,
          description: data.description,
          externalEventId: data.externalEventId,
          occurredAt: data.occurredAt,
        },
      });
    },

    findShipmentEventByExternalId(
      tx: Prisma.TransactionClient,
      shipmentId: string,
      externalEventId: string,
    ) {
      return tx.shipmentEvent.findFirst({
        where: { shipmentId, externalEventId },
        select: { id: true },
      });
    },
  };
}

export type AdminOrderRepository = ReturnType<typeof createAdminOrderRepository>;
