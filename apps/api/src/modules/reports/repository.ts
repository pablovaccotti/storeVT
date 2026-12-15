import type { CartStatus, OrderStatus, PaymentStatus, Prisma, PrismaClient } from '@prisma/client';

// Agregaciones de solo lectura para B7.3f. El alcance por tenant y tienda se
// aplica siempre en el WHERE; los pedidos se filtran por creación y los
// carritos por última actividad, tal como se muestra en el panel.
export interface ReportScope {
  tenantId: string;
  storeId?: string;
  from: Date;
  to: Date;
}

export interface ReportStatusCount<TStatus extends string> {
  status: TStatus;
  count: number;
}

export type OrderStatusCount = ReportStatusCount<OrderStatus>;
export type PaymentStatusCount = ReportStatusCount<PaymentStatus>;
export type CartStatusCount = ReportStatusCount<CartStatus>;

export function orderReportWhere(scope: ReportScope): Prisma.OrderWhereInput {
  return {
    tenantId: scope.tenantId,
    ...(scope.storeId ? { storeId: scope.storeId } : {}),
    createdAt: { gte: scope.from, lte: scope.to },
  };
}

export function cartReportWhere(scope: ReportScope): Prisma.CartWhereInput {
  return {
    tenantId: scope.tenantId,
    ...(scope.storeId ? { storeId: scope.storeId } : {}),
    lastActivityAt: { gte: scope.from, lte: scope.to },
  };
}

export function createReportsRepository(db: PrismaClient) {
  return {
    async orderStatusCounts(scope: ReportScope): Promise<OrderStatusCount[]> {
      const rows = await db.order.groupBy({
        by: ['status'],
        where: orderReportWhere(scope),
        _count: { _all: true },
      });
      return rows.map((row) => ({ status: row.status, count: row._count._all }));
    },
    async orderPaymentCounts(scope: ReportScope): Promise<PaymentStatusCount[]> {
      const rows = await db.order.groupBy({
        by: ['paymentStatus'],
        where: orderReportWhere(scope),
        _count: { _all: true },
      });
      return rows.map((row) => ({ status: row.paymentStatus, count: row._count._all }));
    },
    async cartStatusCounts(scope: ReportScope): Promise<CartStatusCount[]> {
      const rows = await db.cart.groupBy({
        by: ['status'],
        where: cartReportWhere(scope),
        _count: { _all: true },
      });
      return rows.map((row) => ({ status: row.status, count: row._count._all }));
    },
  };
}

export type ReportsRepository = ReturnType<typeof createReportsRepository>;
