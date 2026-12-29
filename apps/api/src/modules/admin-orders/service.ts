import { Prisma, type OrderStatus, type PaymentStatus } from '@prisma/client';
import type {
  AdminOrderCancelInput,
  AdminOrderFilterQuery,
  AdminOrderQuery,
  AdminOrderStatusChangeInput,
  AdminOrderStatusTarget,
  AdminOrderTransferRejectInput,
  ShipmentEventInput,
  ShipmentStatus,
  ShipmentUpdateInput,
} from '@tienda-saas/validation';
import { csvCell } from '../../lib/csv.js';
import { AppError } from '../../lib/errors.js';
import { expireOrderReservationsLocked, releaseReservation } from '../storefront/order-service.js';
import {
  allowedShipmentNextStatusesForOrder,
  canTransitionShipmentForOrder,
  isPickupOrder,
  orderAllowsShipmentManagement,
  orderStatusSyncForShipment,
  orderStatusTransitionsForPolicy,
  paymentAllowsFulfillment,
  paymentAllowsOrderConfirmation,
  shipmentTargetForOrderTransition,
} from '../shipping/shipment-policy.js';
import {
  isShipmentDispatchedStatus,
  SHIPMENT_SOURCE_LABELS,
  SHIPMENT_STATUS_LABELS,
} from '../shipping/shipment-status.js';
import type {
  AdminOrderDetailRow,
  AdminOrderListRow,
  AdminOrderMutationRow,
  AdminOrderPaymentCount,
  AdminOrderRepository,
  AdminOrderStatusCount,
  AdminShipmentRow,
} from './repository.js';

export interface AdminOrderContact {
  name: string | null;
  email: string | null;
  phone: string | null;
}

export type AdminOrderFulfillment = 'pickup' | 'delivery' | null;

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

// El checkout guarda el contacto como JSON validado por Zod. El panel no
// confía en la forma persistida: extrae solo los campos que muestra.
export function contactSummary(value: unknown): AdminOrderContact {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { name: null, email: null, phone: null };
  }
  const record = value as Record<string, unknown>;
  return {
    name: textOf(record['name']),
    email: textOf(record['email']),
    phone: textOf(record['phone']),
  };
}

export function fulfillmentOf(row: {
  fulfillmentType: 'PICKUP' | 'DELIVERY' | null;
  addressJson: unknown;
}): AdminOrderFulfillment {
  if (row.fulfillmentType === 'PICKUP') {
    return 'pickup';
  }
  if (row.fulfillmentType === 'DELIVERY') {
    return 'delivery';
  }
  // Pedidos anteriores a B5.2c: dirección presente equivale a entrega.
  return row.addressJson === null || row.addressJson === undefined ? null : 'delivery';
}

const moneyOf = (amount: { toFixed(digits: number): string }): string => amount.toFixed(2);

export function serializeAdminOrderListRow(row: AdminOrderListRow) {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    paymentStatus: row.paymentStatus,
    currency: row.currency,
    subtotal: moneyOf(row.subtotal),
    shippingTotal: moneyOf(row.shippingTotal),
    total: moneyOf(row.total),
    contact: contactSummary(row.contactJson),
    fulfillment: fulfillmentOf(row),
    shippingMethod: row.shippingMethod,
    paymentMethod: row.paymentMethod,
    store: row.store,
    itemCount: row._count.items,
    createdAt: row.createdAt.toISOString(),
  };
}

export type AdminReservationStatus = 'NONE' | 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONSUMED';

export interface AdminReservationView {
  status: AdminReservationStatus;
  expiresAt: string | null;
  isActive: boolean;
}

// Mismo criterio que la vista pública: ACTIVE manda, luego EXPIRED, luego
// CONSUMED. Una reserva vencida no se presenta como activa.
export function summarizeAdminReservations(
  reservations: Array<{ status: string; expiresAt: Date }>,
  now: Date = new Date(),
): AdminReservationView {
  if (reservations.length === 0) {
    return { status: 'NONE', expiresAt: null, isActive: false };
  }
  const active = reservations
    .filter((reservation) => reservation.status === 'ACTIVE')
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
  const first = active[0];
  if (first) {
    const live = first.expiresAt.getTime() > now.getTime();
    return {
      status: live ? 'ACTIVE' : 'EXPIRED',
      expiresAt: first.expiresAt.toISOString(),
      isActive: live,
    };
  }
  if (reservations.some((reservation) => reservation.status === 'EXPIRED')) {
    return { status: 'EXPIRED', expiresAt: null, isActive: false };
  }
  if (reservations.some((reservation) => reservation.status === 'CONSUMED')) {
    return { status: 'CONSUMED', expiresAt: null, isActive: false };
  }
  return { status: 'RELEASED', expiresAt: null, isActive: false };
}

export async function listAdminOrders(
  repo: AdminOrderRepository,
  tenantId: string,
  query: AdminOrderQuery,
) {
  const take = Math.min(query.pageSize, 100);
  const skip = (query.page - 1) * take;
  const filter = {
    tenantId,
    status: query.status,
    paymentStatus: query.paymentStatus,
    number: query.number,
    search: query.search,
    from: query.from,
    to: query.to,
  };
  const [total, rows] = await Promise.all([
    repo.count(filter),
    repo.list({ ...filter, skip, take }),
  ]);
  return {
    items: rows.map(serializeAdminOrderListRow),
    total,
    page: query.page,
    pageSize: take,
  };
}

// Exportación CSV (B7.3d): mismas filas que el listado, sin paginar.
export interface AdminOrderExport {
  csv: string;
  rows: number;
  truncated: boolean;
}

export const ADMIN_ORDER_EXPORT_LIMIT = 5000;

const CSV_HEADER = [
  'order_number',
  'created_at',
  'status',
  'payment_status',
  'currency',
  'subtotal',
  'shipping_total',
  'total',
  'customer_name',
  'customer_email',
  'customer_phone',
  'store',
  'fulfillment',
  'shipping_method',
  'payment_method',
  'item_count',
] as const;

// Exporta solo datos que el panel ya muestra. Las fechas van en ISO-8601 UTC y
// los estados conservan el código canónico de la API para no duplicar las
// etiquetas de presentación del frontend.
export function serializeAdminOrdersCsv(rows: AdminOrderListRow[]): string {
  const lines = rows.map((row) => {
    const contact = contactSummary(row.contactJson);
    return [
      row.number,
      row.createdAt.toISOString(),
      row.status,
      row.paymentStatus,
      row.currency,
      moneyOf(row.subtotal),
      moneyOf(row.shippingTotal),
      moneyOf(row.total),
      contact.name,
      contact.email,
      contact.phone,
      row.store.name,
      fulfillmentOf(row),
      row.shippingMethod,
      row.paymentMethod,
      row._count.items,
    ]
      .map(csvCell)
      .join(',');
  });
  // BOM para que Excel abra el UTF-8 con acentos correctamente.
  return `\ufeff${CSV_HEADER.map(csvCell).join(',')}\r\n${lines.join('\r\n')}${
    lines.length > 0 ? '\r\n' : ''
  }`;
}

// Metadatos de auditoría sin PII: `search` puede ser un email o teléfono, así
// que solo se registra si existió, nunca su contenido.
export function exportAuditMetadata(
  filter: AdminOrderFilterQuery,
  result: AdminOrderExport,
): Prisma.InputJsonValue {
  return {
    rows: result.rows,
    truncated: result.truncated,
    status: filter.status ?? null,
    paymentStatus: filter.paymentStatus ?? null,
    filters: {
      search: filter.search !== undefined,
      number: filter.number !== undefined,
      from: filter.from !== undefined,
      to: filter.to !== undefined,
    },
  };
}

export async function exportAdminOrders(
  repo: AdminOrderRepository,
  tenantId: string,
  filter: AdminOrderFilterQuery,
): Promise<AdminOrderExport> {
  const rows = await repo.list({
    tenantId,
    ...filter,
    skip: 0,
    // Se pide una fila extra para informar el truncamiento sin una segunda
    // consulta de conteo.
    take: ADMIN_ORDER_EXPORT_LIMIT + 1,
  });
  const truncated = rows.length > ADMIN_ORDER_EXPORT_LIMIT;
  const selected = truncated ? rows.slice(0, ADMIN_ORDER_EXPORT_LIMIT) : rows;
  return {
    csv: serializeAdminOrdersCsv(selected),
    rows: selected.length,
    truncated,
  };
}

export interface AdminOrderCounts {
  total: number;
  pending: number;
  confirmed: number;
  preparing: number;
  shipped: number;
  delivered: number;
  cancelled: number;
  refunded: number;
}

export interface AdminPaymentCounts {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  cancelled: number;
  refunded: number;
}

// Traduce los grupos de Prisma a conteos con claves estables para el panel.
// No calcula importes ni tasas: esas métricas requieren una definición
// comercial que todavía no está aprobada.
export function summarizeAdminOrderCounts(rows: AdminOrderStatusCount[]): AdminOrderCounts {
  const counts: AdminOrderCounts = {
    total: 0,
    pending: 0,
    confirmed: 0,
    preparing: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    refunded: 0,
  };
  for (const row of rows) {
    const count = row._count._all;
    counts.total += count;
    switch (row.status) {
      case 'PENDING':
        counts.pending += count;
        break;
      case 'CONFIRMED':
        counts.confirmed += count;
        break;
      case 'PREPARING':
        counts.preparing += count;
        break;
      case 'SHIPPED':
        counts.shipped += count;
        break;
      case 'DELIVERED':
        counts.delivered += count;
        break;
      case 'CANCELLED':
        counts.cancelled += count;
        break;
      case 'REFUNDED':
        counts.refunded += count;
        break;
    }
  }
  return counts;
}

export function summarizeAdminPaymentCounts(rows: AdminOrderPaymentCount[]): AdminPaymentCounts {
  const counts: AdminPaymentCounts = {
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    cancelled: 0,
    refunded: 0,
  };
  for (const row of rows) {
    const count = row._count._all;
    counts.total += count;
    switch (row.paymentStatus) {
      case 'PENDING':
        counts.pending += count;
        break;
      case 'APPROVED':
        counts.approved += count;
        break;
      case 'REJECTED':
        counts.rejected += count;
        break;
      case 'CANCELLED':
        counts.cancelled += count;
        break;
      case 'REFUNDED':
        counts.refunded += count;
        break;
    }
  }
  return counts;
}

export async function getAdminOrderSummary(repo: AdminOrderRepository, tenantId: string) {
  const [statusRows, paymentRows, latest] = await Promise.all([
    repo.statusCounts(tenantId),
    repo.paymentCounts(tenantId),
    repo.recent(tenantId, 5),
  ]);
  return {
    counts: summarizeAdminOrderCounts(statusRows),
    payments: summarizeAdminPaymentCounts(paymentRows),
    latest: latest.map(serializeAdminOrderListRow),
  };
}

export interface AdminOrderActions {
  canCancel: boolean;
  canConfirmTransfer: boolean;
  canRejectTransfer: boolean;
  canCollectCash: boolean;
  statusTransitions: AdminOrderStatusTarget[];
}

type ActionableOrder = Pick<AdminOrderMutationRow, 'status' | 'paymentStatus' | 'paymentMethod'> &
  Partial<Pick<AdminOrderMutationRow, 'fulfillmentType' | 'shippingMethod'>>;

export { paymentAllowsOrderConfirmation };

// Máquina de estados administrativa (B7.3b/B7.3b-R1 + A1). Solo avanza un paso
// y nunca retrocede. La matriz central de shipment-policy decide además la
// coherencia con el envío y el pago real requerido para cumplimiento.
export function statusTransitionsFor(
  row: ActionableOrder,
  shipment?: { status: string } | null,
): AdminOrderStatusTarget[] {
  return orderStatusTransitionsForPolicy(
    {
      ...row,
      fulfillmentType: row.fulfillmentType ?? null,
      shippingMethod: row.shippingMethod ?? null,
    },
    shipment,
  ) as AdminOrderStatusTarget[];
}

const CASH_COLLECTABLE_STATUSES: readonly ActionableOrder['status'][] = [
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
];

export function canCollectCashFor(row: ActionableOrder): boolean {
  return (
    row.paymentMethod === 'cash' &&
    row.paymentStatus === 'PENDING' &&
    CASH_COLLECTABLE_STATUSES.includes(row.status)
  );
}

// El panel consume estas banderas en lugar de replicar reglas en React.
export function adminOrderActionsFor(
  row: ActionableOrder,
  shipment?: { status: string } | null,
): AdminOrderActions {
  const transferPending =
    row.status === 'PENDING' && row.paymentStatus === 'PENDING' && row.paymentMethod === 'transfer';
  return {
    canCancel: row.status === 'PENDING' && row.paymentStatus !== 'APPROVED',
    canConfirmTransfer: transferPending,
    canRejectTransfer: transferPending,
    canCollectCash: canCollectCashFor(row),
    statusTransitions: statusTransitionsFor(row, shipment),
  };
}

function notFound(): never {
  throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
}

function staleOrder(): never {
  throw new AppError(409, 'ORDER_CONFLICT', 'El pedido cambió; volvé a intentar');
}

// Un pedido PENDING solo puede confirmarse con un hold vigente. Las reservas
// vencidas se liberan (y el pedido se cancela si no queda ninguna activa) en
// la misma transacción; el servicio aborta después del commit para no revertir
// esa liberación. Si el pedido no tiene reservas activas, no se confirma ni se
// consume nada.
async function claimReservationsForConfirmation(
  repo: AdminOrderRepository,
  tx: Prisma.TransactionClient,
  row: AdminOrderMutationRow,
  now: Date,
): Promise<'OK' | 'EXPIRED'> {
  const expiry = await expireOrderReservationsLocked(tx, row, now);
  if (expiry.expired) {
    return 'EXPIRED';
  }
  if (expiry.active.length === 0) {
    throw new AppError(
      422,
      'RESERVATION_REQUIRED',
      'El pedido no tiene una reserva activa que permita confirmarlo',
    );
  }
  const consumed = await repo.consumeReservations(tx, row.tenantId, row.id);
  if (consumed !== expiry.active.length) {
    staleOrder();
  }
  return 'OK';
}

function reservationExpired(): never {
  throw new AppError(
    409,
    'ORDER_RESERVATION_EXPIRED',
    'La reserva de stock venció; el pedido no se puede confirmar. Revisá el estado actual.',
  );
}

function paymentRequiredMessage(paymentMethod: string | null): string {
  if (paymentMethod === 'transfer') {
    return 'Confirmá la transferencia antes de confirmar el pedido';
  }
  if (paymentMethod === 'mercadopago') {
    return 'Mercado Pago requiere verificación del proveedor; no se puede confirmar manualmente';
  }
  return 'El pedido no tiene un pago confirmado que permita confirmarlo';
}

type ShipmentSerializable = Pick<
  AdminShipmentRow,
  | 'id'
  | 'orderId'
  | 'method'
  | 'carrierProvider'
  | 'trackingCode'
  | 'trackingUrl'
  | 'status'
  | 'isManual'
  | 'estimatedDeliveryDate'
  | 'shippedAt'
  | 'deliveredAt'
  | 'createdAt'
  | 'updatedAt'
  | 'events'
>;

function serializeShipment(
  order: Pick<
    AdminOrderDetailRow,
    'status' | 'paymentStatus' | 'paymentMethod' | 'fulfillmentType' | 'shippingMethod'
  >,
  shipment: ShipmentSerializable | null | undefined,
) {
  if (!shipment) {
    return null;
  }
  const pickup = isPickupOrder(order);
  return {
    id: shipment.id,
    orderId: shipment.orderId,
    method: shipment.method,
    // Un retiro nunca debe mostrar un transportista o seguimiento externo
    // aunque una fila histórica los hubiera tenido cargados.
    carrierProvider: pickup ? null : shipment.carrierProvider,
    trackingCode: pickup ? null : shipment.trackingCode,
    trackingUrl: pickup ? null : shipment.trackingUrl,
    status: shipment.status,
    statusLabel: SHIPMENT_STATUS_LABELS[shipment.status as ShipmentStatus] ?? shipment.status,
    isManual: shipment.isManual,
    estimatedDeliveryDate: shipment.estimatedDeliveryDate
      ? shipment.estimatedDeliveryDate.toISOString()
      : null,
    shippedAt: shipment.shippedAt ? shipment.shippedAt.toISOString() : null,
    deliveredAt: shipment.deliveredAt ? shipment.deliveredAt.toISOString() : null,
    createdAt: shipment.createdAt.toISOString(),
    updatedAt: shipment.updatedAt.toISOString(),
    allowedNextStatuses: allowedShipmentNextStatusesForOrder(order, shipment.status),
    events: shipment.events.map((event) => ({
      id: event.id,
      status: event.status,
      statusLabel: SHIPMENT_STATUS_LABELS[event.status as ShipmentStatus] ?? event.status,
      source: event.source,
      sourceLabel: SHIPMENT_SOURCE_LABELS[event.source] ?? event.source,
      description: event.description,
      externalEventId: event.externalEventId,
      occurredAt: event.occurredAt.toISOString(),
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

function serializeDetail(row: AdminOrderDetailRow) {
  return {
    order: {
      id: row.id,
      number: row.number,
      status: row.status,
      paymentStatus: row.paymentStatus,
      currency: row.currency,
      subtotal: moneyOf(row.subtotal),
      shippingTotal: moneyOf(row.shippingTotal),
      total: moneyOf(row.total),
      contact: contactSummary(row.contactJson),
      address: row.addressJson,
      fulfillment: fulfillmentOf(row),
      shippingMethod: row.shippingMethod,
      paymentMethod: row.paymentMethod,
      store: row.store,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantName: item.variantName,
      sku: item.sku,
      unitPrice: moneyOf(item.unitPrice),
      quantity: item.quantity,
      lineTotal: moneyOf(item.lineTotal),
    })),
    events: row.events.map((event) => ({
      id: event.id,
      action: event.action,
      metadata: event.metadata,
      createdAt: event.createdAt.toISOString(),
    })),
    reservation: summarizeAdminReservations(row.reservations),
    shipment: serializeShipment(row, row.shipment),
    actions: adminOrderActionsFor(row, row.shipment ?? null),
  };
}

export async function getAdminOrder(repo: AdminOrderRepository, tenantId: string, orderId: string) {
  const row = await repo.findById(tenantId, orderId);
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return serializeDetail(row);
}

// Cancelación administrativa: mismo mecanismo de liberación que la
// cancelación del dueño, con motivo y actor en el evento. Solo PENDING y sin
// pago aprobado (no hay reembolsos en el dominio actual).
export async function cancelAdminOrder(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
  input: AdminOrderCancelInput,
) {
  await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    if (row.status !== 'PENDING') {
      throw new AppError(
        422,
        'ORDER_NOT_CANCELLABLE',
        'Solo se pueden cancelar pedidos pendientes',
      );
    }
    if (row.paymentStatus === 'APPROVED') {
      throw new AppError(
        422,
        'ORDER_HAS_PAYMENT',
        'El pedido tiene un pago aprobado; no se cancela sin reembolso',
      );
    }
    const shipment = await repo.findShipment(tx, tenantId, row.storeId, row.id);
    if (shipment && isShipmentDispatchedStatus(shipment.status)) {
      throw new AppError(
        422,
        'ORDER_NOT_CANCELLABLE',
        'El pedido ya fue despachado; no se puede cancelar por el flujo ordinario',
      );
    }
    const changed = await repo.updateStatus(tx, tenantId, row.id, 'PENDING', 'CANCELLED');
    if (changed !== 1) {
      staleOrder();
    }
    const reservations = await repo.listActiveReservations(tx, tenantId, row.id);
    for (const reservation of reservations) {
      await releaseReservation(
        tx,
        tenantId,
        reservation,
        'RELEASED',
        `Cancelación administrativa pedido ${row.number}: ${input.reason}`,
      );
    }
    await repo.createEvent(tx, row.id, 'order.cancelled', {
      actorUserId,
      source: 'admin',
      previousStatus: 'PENDING',
      status: 'CANCELLED',
      reason: input.reason,
    });
  });
  return getAdminOrder(repo, tenantId, orderId);
}

export async function changeAdminOrderStatus(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
  input: AdminOrderStatusChangeInput,
) {
  const outcome = await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    const shipment = await repo.findShipment(tx, tenantId, row.storeId, row.id);
    const allowed = statusTransitionsFor(row, shipment);
    if (!allowed.includes(input.status)) {
      if (
        input.status === 'CONFIRMED' &&
        row.status === 'PENDING' &&
        !paymentAllowsOrderConfirmation(row)
      ) {
        throw new AppError(422, 'PAYMENT_REQUIRED', paymentRequiredMessage(row.paymentMethod));
      }
      if (
        ['CONFIRMED', 'PREPARING', 'SHIPPED'].includes(row.status) &&
        !paymentAllowsFulfillment(row)
      ) {
        throw new AppError(
          422,
          'PAYMENT_REQUIRED',
          'El pago del pedido no permite avanzar su cumplimiento',
        );
      }
      throw new AppError(
        422,
        'ORDER_TRANSITION_INVALID',
        `El pedido no puede pasar de ${row.status} a ${input.status}`,
      );
    }
    if (row.status === 'PENDING' && input.status === 'CONFIRMED') {
      const reservations = await claimReservationsForConfirmation(repo, tx, row, new Date());
      if (reservations === 'EXPIRED') {
        return { reservationExpired: true as const };
      }
    }
    const effect = shipmentTargetForOrderTransition(
      {
        ...row,
        fulfillmentType: row.fulfillmentType ?? null,
        shippingMethod: row.shippingMethod ?? null,
      },
      shipment,
      input.status,
    );
    if (!effect.allowed) {
      throw new AppError(
        422,
        'ORDER_TRANSITION_INVALID',
        'El estado del envío no permite avanzar el pedido a ese estado',
      );
    }
    const changed = await repo.updateStatus(tx, tenantId, row.id, row.status, input.status);
    if (changed !== 1) {
      staleOrder();
    }
    if (effect.shipmentTarget && shipment) {
      const now = new Date();
      const updatedShipment = await repo.updateShipment(tx, tenantId, row.storeId, row.id, {
        status: effect.shipmentTarget,
        ...(effect.shipmentTarget === 'DISPATCHED' ? { shippedAt: now } : {}),
        ...(effect.shipmentTarget === 'DELIVERED' ? { deliveredAt: now } : {}),
      });
      if (!updatedShipment) {
        staleOrder();
      }
      await repo.createShipmentEvent(tx, shipment.id, {
        status: effect.shipmentTarget,
        source: 'MANUAL',
        description: 'Estado sincronizado con el avance manual del pedido.',
        externalEventId: null,
        occurredAt: now,
      });
    }
    const reason = input.reason && input.reason.length > 0 ? input.reason : null;
    await repo.createEvent(tx, row.id, 'order.status_changed', {
      actorUserId,
      source: 'admin',
      previousStatus: row.status,
      status: input.status,
      ...(reason ? { reason } : {}),
    });
    return { reservationExpired: false as const };
  });
  if (outcome.reservationExpired) {
    reservationExpired();
  }
  return getAdminOrder(repo, tenantId, orderId);
}

// Confirmación manual de una transferencia ya verificada fuera del sistema.
// No hay integración de pagos: la acción deja constancia del actor y mueve el
// pedido a CONFIRMED en la misma transacción.
export async function confirmAdminTransfer(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
) {
  const outcome = await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    if (row.paymentMethod !== 'transfer') {
      throw new AppError(
        422,
        'PAYMENT_METHOD_INVALID',
        'Solo se confirman pagos por transferencia',
      );
    }
    if (row.status !== 'PENDING' || row.paymentStatus !== 'PENDING') {
      throw new AppError(
        422,
        'PAYMENT_NOT_CONFIRMABLE',
        'El pedido ya no admite confirmación de transferencia',
      );
    }
    const reservations = await claimReservationsForConfirmation(repo, tx, row, new Date());
    if (reservations === 'EXPIRED') {
      return { reservationExpired: true as const };
    }
    const changed = await repo.confirmTransfer(tx, tenantId, row.id);
    if (changed !== 1) {
      staleOrder();
    }
    await repo.createEvent(tx, row.id, 'payment.transfer_confirmed', {
      actorUserId,
      source: 'admin',
      previousStatus: 'PENDING',
      status: 'CONFIRMED',
      previousPaymentStatus: 'PENDING',
      paymentStatus: 'APPROVED',
    });
    return { reservationExpired: false as const };
  });
  if (outcome.reservationExpired) {
    reservationExpired();
  }
  return getAdminOrder(repo, tenantId, orderId);
}

// Rechazo de transferencia: no libera stock por sí solo. El pedido sigue
// PENDING con pago rechazado hasta que se cancele o venza la reserva.
// Registro manual del cobro en efectivo (retiro o entrega). Solo se admite un
// pedido ya confirmado (la reserva se consumió) y con el pago pendiente; la
// aprobación del pago queda registrada en el mismo evento/transacción.
export async function collectAdminCash(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
) {
  await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    if (row.paymentMethod !== 'cash') {
      throw new AppError(
        422,
        'PAYMENT_METHOD_INVALID',
        'Solo se registra el cobro de pedidos en efectivo',
      );
    }
    if (row.paymentStatus !== 'PENDING') {
      throw new AppError(
        422,
        'PAYMENT_NOT_COLLECTABLE',
        'El pago del pedido ya no está pendiente de cobro',
      );
    }
    if (!CASH_COLLECTABLE_STATUSES.includes(row.status)) {
      throw new AppError(
        422,
        'PAYMENT_NOT_COLLECTABLE',
        row.status === 'PENDING'
          ? 'Confirmá el pedido antes de registrar el cobro en efectivo'
          : 'El pedido ya no admite el registro del cobro en efectivo',
      );
    }
    const changed = await repo.collectCash(tx, tenantId, row.id);
    if (changed !== 1) {
      staleOrder();
    }
    await repo.createEvent(tx, row.id, 'payment.cash_collected', {
      actorUserId,
      source: 'admin',
      previousStatus: row.status,
      status: row.status,
      previousPaymentStatus: 'PENDING',
      paymentStatus: 'APPROVED',
    });
  });
  return getAdminOrder(repo, tenantId, orderId);
}

export async function rejectAdminTransfer(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
  input: AdminOrderTransferRejectInput,
) {
  await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    if (row.paymentMethod !== 'transfer') {
      throw new AppError(422, 'PAYMENT_METHOD_INVALID', 'Solo se rechazan pagos por transferencia');
    }
    if (row.status !== 'PENDING' || row.paymentStatus !== 'PENDING') {
      throw new AppError(
        422,
        'PAYMENT_NOT_REJECTABLE',
        'El pedido ya no admite rechazo de transferencia',
      );
    }
    const changed = await repo.rejectTransfer(tx, tenantId, row.id);
    if (changed !== 1) {
      staleOrder();
    }
    await repo.createEvent(tx, row.id, 'payment.transfer_rejected', {
      actorUserId,
      source: 'admin',
      previousStatus: 'PENDING',
      status: 'PENDING',
      previousPaymentStatus: 'PENDING',
      paymentStatus: 'REJECTED',
      reason: input.reason,
    });
  });
  return getAdminOrder(repo, tenantId, orderId);
}

function shipmentNotEditable(row: AdminOrderMutationRow): void {
  if (row.status === 'DELIVERED') {
    throw new AppError(
      422,
      'ORDER_NOT_SHIPPABLE',
      'El pedido ya fue entregado; su envío es inmutable',
    );
  }
  if (row.status === 'CANCELLED' || row.status === 'REFUNDED') {
    throw new AppError(
      422,
      'ORDER_NOT_SHIPPABLE',
      'El pedido está cancelado o reembolsado; no admite gestión de envío',
    );
  }
  if (row.status === 'PENDING') {
    throw new AppError(
      422,
      'ORDER_NOT_SHIPPABLE',
      'Confirmá el pedido antes de gestionar su envío o seguimiento',
    );
  }
  if (!orderAllowsShipmentManagement(row)) {
    throw new AppError(
      422,
      'PAYMENT_REQUIRED',
      'El pago del pedido no habilita la gestión de su envío o entrega',
    );
  }
}

// Sincroniza el pedido con el avance del envío dentro de la misma transacción
// y bajo el lock del pedido. Si el envío no implica avance, no escribe nada.
async function syncOrderStatusFromShipment(
  repo: AdminOrderRepository,
  tx: Prisma.TransactionClient,
  row: AdminOrderMutationRow,
  shipmentStatus: string,
  actorUserId: string,
): Promise<void> {
  const nextStatus = orderStatusSyncForShipment(row, shipmentStatus);
  if (!nextStatus) {
    return;
  }
  const changed = await repo.updateStatus(tx, row.tenantId, row.id, row.status, nextStatus);
  if (changed !== 1) {
    staleOrder();
  }
  await repo.createEvent(tx, row.id, 'order.status_changed', {
    actorUserId,
    source: 'shipment',
    previousStatus: row.status,
    status: nextStatus,
    shipmentStatus,
  });
}

async function ensureShipmentForMutation(
  repo: AdminOrderRepository,
  tx: Prisma.TransactionClient,
  row: AdminOrderMutationRow,
  actorUserId: string,
) {
  const existing = await repo.findShipment(tx, row.tenantId, row.storeId, row.id);
  if (existing) {
    return existing;
  }
  const created = await repo.createShipment(tx, {
    tenantId: row.tenantId,
    storeId: row.storeId,
    orderId: row.id,
    method: row.shippingMethod,
    isManual: true,
  });
  await repo.createShipmentEvent(tx, created.id, {
    status: 'PENDING_PREPARATION',
    source: 'MANUAL',
    description: 'Envío creado para gestión administrativa manual.',
    externalEventId: null,
    occurredAt: new Date(),
  });
  await repo.createEvent(tx, row.id, 'shipment.created', {
    actorUserId,
    source: 'admin',
    method: row.shippingMethod,
  });
  return repo
    .findShipment(tx, row.tenantId, row.storeId, row.id)
    .then((current) => current ?? created);
}

// Gestión administrativa manual del envío: datos de despacho y seguimiento.
// El origen de las actualizaciones queda marcado como MANUAL; los eventos
// externos del transportista se ingresan solo por el camino validado.
export async function updateAdminShipment(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
  input: ShipmentUpdateInput,
) {
  await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    shipmentNotEditable(row);
    const data: Prisma.ShipmentUpdateInput = {};
    if (input.trackingCode !== undefined) {
      data.trackingCode = input.trackingCode;
    }
    if (input.carrierProvider !== undefined) {
      data.carrierProvider = input.carrierProvider;
    }
    if (input.trackingUrl !== undefined) {
      data.trackingUrl = input.trackingUrl;
    }
    if (input.estimatedDeliveryDate !== undefined) {
      data.estimatedDeliveryDate = input.estimatedDeliveryDate;
    }
    if (isPickupOrder(row) && (data.carrierProvider || data.trackingCode || data.trackingUrl)) {
      throw new AppError(
        422,
        'SHIPMENT_CARRIER_NOT_ALLOWED',
        'Los pedidos con retiro no admiten transportista, código ni URL de seguimiento',
      );
    }
    const shipment = await ensureShipmentForMutation(repo, tx, row, actorUserId);
    const hasFieldUpdate = Object.keys(data).length > 0;
    if (hasFieldUpdate) {
      const updated = await repo.updateShipment(tx, tenantId, row.storeId, row.id, data);
      if (!updated) {
        staleOrder();
      }
    }
    if (input.description !== undefined && input.description !== null) {
      await repo.createShipmentEvent(tx, shipment.id, {
        status: shipment.status,
        source: 'MANUAL',
        description: input.description,
        externalEventId: null,
        occurredAt: new Date(),
      });
    }
    if (hasFieldUpdate || (input.description !== undefined && input.description !== null)) {
      await repo.createEvent(tx, row.id, 'shipment.updated', {
        actorUserId,
        source: 'admin',
        fields: Object.keys(data),
      });
    }
  });
  return getAdminOrder(repo, tenantId, orderId);
}

export async function addAdminShipmentEvent(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  actorUserId: string,
  input: ShipmentEventInput,
) {
  if (input.source !== 'MANUAL') {
    throw new AppError(
      422,
      'SHIPMENT_SOURCE_INVALID',
      'Los eventos de transportista solo se registran mediante integración validada',
    );
  }
  if (input.externalEventId !== undefined && input.externalEventId !== null) {
    throw new AppError(
      422,
      'SHIPMENT_EXTERNAL_ID_INVALID',
      'Los eventos manuales no admiten identificador externo de transportista',
    );
  }
  await repo.transaction(async (tx) => {
    const row = await repo.lockForMutation(tx, tenantId, orderId);
    if (!row) {
      notFound();
    }
    shipmentNotEditable(row);
    const shipment = await ensureShipmentForMutation(repo, tx, row, actorUserId);
    if (!canTransitionShipmentForOrder(row, shipment.status, input.status)) {
      throw new AppError(
        422,
        'SHIPMENT_TRANSITION_INVALID',
        `El envío no puede pasar de ${shipment.status} a ${input.status}`,
      );
    }
    const occurredAt = input.occurredAt;
    const updated = await repo.updateShipment(tx, tenantId, row.storeId, row.id, {
      status: input.status,
      ...(input.status === 'DISPATCHED' ? { shippedAt: occurredAt } : {}),
      ...(input.status === 'DELIVERED' ? { deliveredAt: occurredAt } : {}),
    });
    if (!updated) {
      staleOrder();
    }
    await repo.createShipmentEvent(tx, shipment.id, {
      status: input.status,
      source: 'MANUAL',
      description: input.description ?? null,
      externalEventId: input.externalEventId ?? null,
      occurredAt,
    });
    await repo.createEvent(tx, row.id, 'shipment.status_changed', {
      actorUserId,
      source: 'manual',
      previousStatus: shipment.status,
      status: input.status,
    });
    await syncOrderStatusFromShipment(repo, tx, row, input.status, actorUserId);
  });
  return getAdminOrder(repo, tenantId, orderId);
}

// Punto de ingesta para eventos de un transportista real. Solo debe invocarse
// después de validar la autenticidad del webhook/consulta con el adaptador
// correspondiente (hoy pendiente de documentación oficial). Deduplica por
// externalEventId y no modifica el estado si la transición no es válida.
export async function ingestShipmentEvent(
  repo: AdminOrderRepository,
  tenantId: string,
  orderId: string,
  input: ShipmentEventInput & { source: 'PROVIDER' | 'WEBHOOK' },
): Promise<{ duplicate: boolean }> {
  if (input.source !== 'PROVIDER' && input.source !== 'WEBHOOK') {
    throw new AppError(422, 'SHIPMENT_SOURCE_INVALID', 'El origen del evento no es válido');
  }
  try {
    return await repo.transaction(async (tx) => {
      const row = await repo.lockForMutation(tx, tenantId, orderId);
      if (!row) {
        notFound();
      }
      const shipment = await repo.findShipment(tx, tenantId, row.storeId, row.id);
      if (!shipment) {
        throw new AppError(404, 'SHIPMENT_NOT_FOUND', 'El pedido todavía no tiene un envío');
      }
      if (input.externalEventId) {
        const duplicate = await repo.findShipmentEventByExternalId(
          tx,
          shipment.id,
          input.externalEventId,
        );
        if (duplicate) {
          return { duplicate: true };
        }
      }
      shipmentNotEditable(row);
      if (isPickupOrder(row)) {
        throw new AppError(
          422,
          'SHIPMENT_SOURCE_INVALID',
          'Los pedidos con retiro no admiten eventos de transportista',
        );
      }
      const sameStatus = shipment.status === input.status;
      if (!sameStatus && !canTransitionShipmentForOrder(row, shipment.status, input.status)) {
        throw new AppError(
          422,
          'SHIPMENT_TRANSITION_INVALID',
          `El envío no puede pasar de ${shipment.status} a ${input.status}`,
        );
      }
      const occurredAt = input.occurredAt;
      await repo.updateShipment(tx, tenantId, row.storeId, row.id, {
        status: input.status,
        isManual: false,
        ...(input.status === 'DISPATCHED' && !shipment.shippedAt ? { shippedAt: occurredAt } : {}),
        ...(input.status === 'DELIVERED' && !shipment.deliveredAt
          ? { deliveredAt: occurredAt }
          : {}),
      });
      await repo.createShipmentEvent(tx, shipment.id, {
        status: input.status,
        source: input.source,
        description: input.description ?? null,
        externalEventId: input.externalEventId ?? null,
        occurredAt,
      });
      await repo.createEvent(tx, row.id, 'shipment.external_status', {
        source: input.source,
        previousStatus: shipment.status,
        status: input.status,
        externalEventId: input.externalEventId ?? null,
      });
      await syncOrderStatusFromShipment(repo, tx, row, input.status, 'system');
      return { duplicate: false };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return { duplicate: true };
    }
    throw err;
  }
}
