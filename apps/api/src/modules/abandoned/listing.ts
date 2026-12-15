import type { CartStatus, OrderStatus } from '@prisma/client';
import type { AbandonedCartQuery } from '@tienda-saas/validation';

// Lectura operativa de carritos abandonados (B5.4a). No reconstruye historia:
// usa el `status` persistido por el barrido B5.3. El servicio no conoce Prisma
// para poder probarse sin base; el repositorio implementa estas dependencias.

export interface AbandonedCartFilter {
  tenantId: string;
  storeId: string;
  status: CartStatus;
  from?: Date;
  to?: Date;
}

export interface AbandonedCartRow {
  id: string;
  status: CartStatus;
  lastActivityAt: Date;
}

export interface AbandonedItemQuantity {
  cartId: string;
  quantity: number;
}

export interface AbandonedTokenRow {
  cartId: string;
  used: boolean;
  expiresAt: Date;
  createdAt: Date;
}

export interface AbandonedOrderRow {
  cartId: string;
  id: string;
  status: OrderStatus;
  createdAt: Date;
}

export interface AbandonedCartListDeps {
  count(filter: AbandonedCartFilter): Promise<number>;
  list(filter: AbandonedCartFilter & { skip: number; take: number }): Promise<AbandonedCartRow[]>;
  itemQuantities(cartIds: string[]): Promise<AbandonedItemQuantity[]>;
  tokens(cartIds: string[]): Promise<AbandonedTokenRow[]>;
  orders(cartIds: string[]): Promise<AbandonedOrderRow[]>;
}

export interface AbandonedStatusCount {
  status: CartStatus;
  count: number;
}

export interface AbandonedTokenCounts {
  active: number;
  used: number;
  expired: number;
}

export interface AbandonedSummaryDeps {
  statusCounts(tenantId: string, storeId: string): Promise<AbandonedStatusCount[]>;
  tokenCounts(tenantId: string, storeId: string, now: Date): Promise<AbandonedTokenCounts>;
  cartsWithOrders(tenantId: string, storeId: string): Promise<number>;
}

export type AbandonedRecoveryState = 'ACTIVE' | 'USED' | 'EXPIRED' | 'NONE';

export interface AbandonedRecoveryView {
  state: AbandonedRecoveryState;
  expiresAt: string | null;
}

export interface AbandonedCartView {
  id: string;
  status: CartStatus;
  lastActivityAt: string;
  itemCount: number;
  recovery: AbandonedRecoveryView;
  order: { id: string; status: OrderStatus } | null;
}

export type AbandonedStatusBreakdown = Record<CartStatus, number>;

export interface AbandonedCartList {
  items: AbandonedCartView[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AbandonedCartSummary {
  totalAbandoned: number;
  byStatus: AbandonedStatusBreakdown;
  tokens: AbandonedTokenCounts;
  cartsWithOrders: number;
}

const NO_RECOVERY: AbandonedRecoveryView = { state: 'NONE', expiresAt: null };

// El token más relevante para el operador: uno vigente manda; si no hay,
// el último utilizado; por último, el vencido más reciente. Un carrito puede
// tener varios tokens históricos porque el barrido invalida los vigentes.
export function recoveryViewOf(
  tokens: AbandonedTokenRow[],
  now: Date = new Date(),
): AbandonedRecoveryView {
  if (tokens.length === 0) {
    return NO_RECOVERY;
  }
  const sorted = [...tokens].sort(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  );
  const active = sorted.find((token) => !token.used && token.expiresAt.getTime() > now.getTime());
  if (active) {
    return { state: 'ACTIVE', expiresAt: active.expiresAt.toISOString() };
  }
  const used = sorted.find((token) => token.used);
  if (used) {
    return { state: 'USED', expiresAt: used.expiresAt.toISOString() };
  }
  const expired = sorted.find((token) => !token.used);
  if (expired) {
    return { state: 'EXPIRED', expiresAt: expired.expiresAt.toISOString() };
  }
  return NO_RECOVERY;
}

// Solo expone identificadores operativos. Nunca incluye `contactJson`, email,
// teléfono, token ni hash: el panel B5.4a no muestra datos personales.
export function serializeAbandonedCart(
  row: AbandonedCartRow,
  itemCount: number,
  tokens: AbandonedTokenRow[],
  order: AbandonedOrderRow | null,
  now: Date = new Date(),
): AbandonedCartView {
  return {
    id: row.id,
    status: row.status,
    lastActivityAt: row.lastActivityAt.toISOString(),
    itemCount,
    recovery: recoveryViewOf(tokens, now),
    order: order ? { id: order.id, status: order.status } : null,
  };
}

export async function listAbandonedCarts(
  deps: AbandonedCartListDeps,
  tenantId: string,
  storeId: string,
  query: AbandonedCartQuery,
  now: Date = new Date(),
): Promise<AbandonedCartList> {
  const take = Math.min(query.pageSize, 100);
  const skip = (query.page - 1) * take;
  const filter: AbandonedCartFilter = {
    tenantId,
    storeId,
    status: query.status,
    ...(query.from ? { from: query.from } : {}),
    ...(query.to ? { to: query.to } : {}),
  };
  const [total, rows] = await Promise.all([
    deps.count(filter),
    deps.list({ ...filter, skip, take }),
  ]);
  const cartIds = rows.map((row) => row.id);
  const [quantities, tokens, orders] = await Promise.all([
    deps.itemQuantities(cartIds),
    deps.tokens(cartIds),
    deps.orders(cartIds),
  ]);

  // El repositorio ya agrupa por carrito; se acumula igual para que el total
  // no dependa de esa garantía (una fila repetida no debe pisar la anterior).
  const quantityByCart = new Map<string, number>();
  for (const row of quantities) {
    quantityByCart.set(row.cartId, (quantityByCart.get(row.cartId) ?? 0) + row.quantity);
  }
  const tokensByCart = new Map<string, AbandonedTokenRow[]>();
  for (const token of tokens) {
    const list = tokensByCart.get(token.cartId) ?? [];
    list.push(token);
    tokensByCart.set(token.cartId, list);
  }
  const orderByCart = new Map<string, AbandonedOrderRow>();
  for (const order of [...orders].sort(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  )) {
    if (!orderByCart.has(order.cartId)) {
      orderByCart.set(order.cartId, order);
    }
  }

  return {
    items: rows.map((row) =>
      serializeAbandonedCart(
        row,
        quantityByCart.get(row.id) ?? 0,
        tokensByCart.get(row.id) ?? [],
        orderByCart.get(row.id) ?? null,
        now,
      ),
    ),
    total,
    page: query.page,
    pageSize: take,
  };
}

export async function getAbandonedSummary(
  deps: AbandonedSummaryDeps,
  tenantId: string,
  storeId: string,
  now: Date = new Date(),
): Promise<AbandonedCartSummary> {
  const [statusCounts, tokens, cartsWithOrders] = await Promise.all([
    deps.statusCounts(tenantId, storeId),
    deps.tokenCounts(tenantId, storeId, now),
    deps.cartsWithOrders(tenantId, storeId),
  ]);
  const byStatus: AbandonedStatusBreakdown = {
    ACTIVE: 0,
    ABANDONED: 0,
    CONVERTED: 0,
    EXPIRED: 0,
  };
  for (const row of statusCounts) {
    byStatus[row.status] = row.count;
  }
  return {
    totalAbandoned: byStatus.ABANDONED,
    byStatus,
    tokens,
    cartsWithOrders,
  };
}
