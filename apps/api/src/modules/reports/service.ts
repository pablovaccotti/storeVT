import type { CartStatus, OrderStatus, PaymentStatus } from '@prisma/client';
import type { OperationsReportQuery } from '@tienda-saas/validation';
import type {
  CartStatusCount,
  OrderStatusCount,
  PaymentStatusCount,
  ReportScope,
} from './repository.js';

// Reporte operativo (B7.3f): solo conteos. No incluye importes, conversión,
// ticket promedio ni datos de compradores; el alcance lo fija el controlador
// con el tenant autenticado y la tienda validada.
export interface ReportStore {
  id: string;
  name: string;
}

export interface ReportsDeps {
  orderStatusCounts(scope: ReportScope): Promise<OrderStatusCount[]>;
  orderPaymentCounts(scope: ReportScope): Promise<PaymentStatusCount[]>;
  cartStatusCounts(scope: ReportScope): Promise<CartStatusCount[]>;
}

export interface OperationsReportScopeView {
  storeId: string | null;
  storeName: string | null;
  allStores: boolean;
}

export interface OperationsReport {
  period: { from: string; to: string };
  generatedAt: string;
  scope: OperationsReportScopeView;
  orders: {
    total: number;
    byStatus: Record<OrderStatus, number>;
    byPaymentStatus: Record<PaymentStatus, number>;
  };
  carts: {
    total: number;
    byStatus: Record<CartStatus, number>;
  };
}

const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
] as const satisfies readonly OrderStatus[];

const PAYMENT_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'REFUNDED',
] as const satisfies readonly PaymentStatus[];

const CART_STATUSES = [
  'ACTIVE',
  'ABANDONED',
  'CONVERTED',
  'EXPIRED',
] as const satisfies readonly CartStatus[];

function emptyCounts<TStatus extends string>(
  statuses: readonly TStatus[],
): Record<TStatus, number> {
  return Object.fromEntries(statuses.map((status) => [status, 0])) as Record<TStatus, number>;
}

function fillCounts<TStatus extends string>(
  target: Record<TStatus, number>,
  rows: Array<{ status: TStatus; count: number }>,
): number {
  let total = 0;
  for (const row of rows) {
    target[row.status] = row.count;
    total += row.count;
  }
  return total;
}

export async function getOperationsReport(
  deps: ReportsDeps,
  tenantId: string,
  query: OperationsReportQuery,
  store: ReportStore | null,
  now: Date = new Date(),
): Promise<OperationsReport> {
  const scope: ReportScope = {
    tenantId,
    from: query.from,
    to: query.to,
    ...(store ? { storeId: store.id } : {}),
  };

  // Tres agregaciones fijas, resueltas en paralelo: no se consulta por fila
  // ni se hacen consultas adicionales para calcular los totales.
  const [orderStatusRows, paymentStatusRows, cartStatusRows] = await Promise.all([
    deps.orderStatusCounts(scope),
    deps.orderPaymentCounts(scope),
    deps.cartStatusCounts(scope),
  ]);

  const byOrderStatus = emptyCounts(ORDER_STATUSES);
  const orderTotal = fillCounts(byOrderStatus, orderStatusRows);

  const byPaymentStatus = emptyCounts(PAYMENT_STATUSES);
  fillCounts(byPaymentStatus, paymentStatusRows);

  const byCartStatus = emptyCounts(CART_STATUSES);
  const cartTotal = fillCounts(byCartStatus, cartStatusRows);

  return {
    period: {
      from: query.from.toISOString(),
      to: query.to.toISOString(),
    },
    generatedAt: now.toISOString(),
    scope: {
      storeId: store?.id ?? null,
      storeName: store?.name ?? null,
      allStores: store === null,
    },
    orders: {
      total: orderTotal,
      byStatus: byOrderStatus,
      byPaymentStatus,
    },
    carts: {
      total: cartTotal,
      byStatus: byCartStatus,
    },
  };
}
