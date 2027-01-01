import { Prisma } from '@prisma/client';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { hashToken } from '../identity/tokens.js';
import { createCheckoutRepository, type CheckoutRepository } from './checkout-repository.js';
import { createOrderRepository, type OrderRepository, type OrderRow } from './order-repository.js';
import { cartDeps, type CartDeps, type CartOwner } from './cart-service.js';
import {
  isPaymentMethodEnabled,
  loadStorePaymentConfig,
  lockStorePaymentConfigShared,
  toStorePaymentConfigView,
  type StorePaymentConfigView,
} from './payment-config.js';
import { storefrontDeps, type ResolvedStore, type StorefrontDeps } from './service.js';
import type { ShipmentStatus } from '@tienda-saas/validation';
import { isPickupOrder, orderAllowsShipmentTracking } from '../shipping/shipment-policy.js';
import {
  acceptedManualQuoteForSessionTx,
  canonicalZ4Destination,
  expireOverdueManualQuotesForCheckout,
  invalidateStaleManualQuotesForCheckout,
} from '../shipping/manual-quote-service.js';
import { lockCartRow } from '../shipping/cart-snapshot.js';
import {
  isShipmentDispatchedStatus,
  SHIPMENT_SOURCE_LABELS,
  SHIPMENT_STATUS_LABELS,
} from '../shipping/shipment-status.js';
import {
  getShippingQuote,
  isShippingQuoteExpired,
  quoteSnapshotOf,
  readShippingQuoteSettings,
  requireShippingMethod,
  shippingTotalOf,
  type QuoteFulfillment,
} from './shipping-config.service.js';

export interface OrderDeps extends StorefrontDeps, CartDeps {
  checkout: CheckoutRepository;
  orders: OrderRepository;
}

export function orderDeps(): OrderDeps {
  const db = requireDb();
  const cart = cartDeps();
  return {
    ...storefrontDeps(),
    cart: cart.cart,
    checkout: createCheckoutRepository(db),
    orders: createOrderRepository(db),
  };
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export interface OrderItemView {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  sku: string;
  unitPrice: string;
  quantity: number;
  lineTotal: string;
}

function fulfillmentOf(order: OrderRow): QuoteFulfillment {
  if (order.fulfillmentType === 'PICKUP') {
    return 'pickup';
  }
  if (order.fulfillmentType === 'DELIVERY') {
    return 'delivery';
  }
  return order.addressJson === null || order.addressJson === undefined ? null : 'delivery';
}

export interface OrderView {
  order: {
    id: string;
    number: number;
    status: OrderRow['status'];
    paymentStatus: OrderRow['paymentStatus'];
    currency: string;
    subtotal: string;
    shippingTotal: string;
    total: string;
    contact: unknown;
    address: unknown;
    fulfillment: QuoteFulfillment;
    shippingMethod: string | null;
    shippingQuote: unknown;
    shippingCarrier: string | null;
    shippingEstimatedDaysMin: number | null;
    shippingEstimatedDaysMax: number | null;
    shippingQuotedAt: string | null;
    paymentMethod: string | null;
    createdAt: string;
  };
  items: OrderItemView[];
  reservation: ReservationView;
  payment: StorePaymentConfigView;
  shipment?: PublicShipmentView | null;
}

export interface PublicShipmentView {
  status: string;
  statusLabel: string;
  carrierProvider: string | null;
  trackingCode: string | null;
  trackingUrl: string | null;
  estimatedDeliveryDate: string | null;
  isManual: boolean;
  events: Array<{
    status: string;
    statusLabel: string;
    source: string;
    sourceLabel: string;
    description: string | null;
    occurredAt: string;
  }>;
}

export type ReservationState = 'NONE' | 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONSUMED';

export interface ReservationView {
  status: ReservationState;
  expiresAt: string | null;
  // Derivado del estado persistido + reloj del servidor (nunca del cliente).
  // Una reserva vencida no se presenta como activa aunque falte procesarla.
  isActive: boolean;
}

const moneyOf = (amount: { toFixed(digits: number): string }): string => amount.toFixed(2);

function centsOf(amount: { toString(): string }): number {
  return Math.round(Number(amount.toString()) * 100);
}

// La tarifa revisada es obligatoria: si falta (sesión anterior a B5.2c) o no
// coincide con la vigente, el comprador debe volver a confirmar REVIEW. Los
// importes se comparan en centavos para no depender de floats binarios.
export function assertShippingReviewMatches(
  session: {
    reviewShippingMethod: string | null;
    reviewShippingTotal: { toString(): string } | null;
  },
  currentMethod: string,
  currentTotal: number,
): void {
  if (session.reviewShippingMethod === null || session.reviewShippingTotal === null) {
    throw new AppError(
      422,
      'SHIPPING_CHANGED',
      'Volvé a revisar la compra: falta la tarifa de envío confirmada',
    );
  }
  if (session.reviewShippingMethod !== currentMethod) {
    throw new AppError(
      422,
      'SHIPPING_CHANGED',
      `El método de envío cambió de ${session.reviewShippingMethod} a ${currentMethod}: confirmá el nuevo importe en REVIEW`,
    );
  }
  const reviewedCents = centsOf(session.reviewShippingTotal);
  const currentCents = Math.round(currentTotal * 100);
  if (reviewedCents !== currentCents) {
    throw new AppError(
      422,
      'SHIPPING_CHANGED',
      `La tarifa de envío cambió de $${(reviewedCents / 100).toFixed(2)} a $${(currentCents / 100).toFixed(2)}: confirmá el nuevo importe en REVIEW`,
    );
  }
}

export async function toOrderView(
  deps: OrderDeps,
  order: OrderRow,
  now: Date = new Date(),
): Promise<OrderView> {
  const shipmentLoader =
    typeof deps.orders.findShipmentSummary === 'function'
      ? deps.orders.findShipmentSummary(order.id)
      : Promise.resolve(null);
  const [items, reservations, paymentConfig, shipment] = await Promise.all([
    deps.orders.listItems(order.id),
    deps.orders.listReservations(order.id),
    deps.storefront.findPaymentConfig(order.storeId),
    shipmentLoader,
  ]);
  const pickup = isPickupOrder(order);
  const shipmentView: PublicShipmentView | null =
    shipment && orderAllowsShipmentTracking(order)
      ? {
          status: shipment.status,
          statusLabel: SHIPMENT_STATUS_LABELS[shipment.status as ShipmentStatus] ?? shipment.status,
          carrierProvider: pickup ? null : shipment.carrierProvider,
          trackingCode: pickup ? null : shipment.trackingCode,
          trackingUrl: pickup ? null : shipment.trackingUrl,
          estimatedDeliveryDate: shipment.estimatedDeliveryDate
            ? shipment.estimatedDeliveryDate.toISOString()
            : null,
          isManual: shipment.isManual,
          events: shipment.events.map((event) => ({
            status: event.status,
            statusLabel: SHIPMENT_STATUS_LABELS[event.status as ShipmentStatus] ?? event.status,
            source: event.source,
            sourceLabel: SHIPMENT_SOURCE_LABELS[event.source] ?? event.source,
            description: event.description,
            occurredAt: event.occurredAt.toISOString(),
          })),
        }
      : null;
  return {
    order: {
      id: order.id,
      number: order.number,
      status: order.status,
      paymentStatus: order.paymentStatus,
      currency: order.currency,
      subtotal: moneyOf(order.subtotal),
      shippingTotal: moneyOf(order.shippingTotal),
      total: moneyOf(order.total),
      contact: order.contactJson,
      address: order.addressJson,
      fulfillment: fulfillmentOf(order),
      shippingMethod: order.shippingMethod,
      shippingQuote: order.shippingQuoteJson,
      shippingCarrier: order.shippingCarrier,
      shippingEstimatedDaysMin: order.shippingEstimatedDaysMin,
      shippingEstimatedDaysMax: order.shippingEstimatedDaysMax,
      shippingQuotedAt: order.shippingQuotedAt ? order.shippingQuotedAt.toISOString() : null,
      paymentMethod: order.paymentMethod,
      createdAt: order.createdAt.toISOString(),
    },
    items: items.map((item) => ({
      productId: item.productId,
      variantId: item.variantId,
      productName: item.productName,
      variantName: item.variantName,
      sku: item.sku,
      unitPrice: moneyOf(item.unitPrice),
      quantity: item.quantity,
      lineTotal: moneyOf(item.lineTotal),
    })),
    reservation: summarizeReservations(reservations, now),
    payment: toStorePaymentConfigView(paymentConfig),
    shipment: shipmentView,
  };
}

// Agregado determinista por pedido: ACTIVE manda (con el vencimiento más
// próximo); si no hay ACTIVE, EXPIRED sobre terminal; si no hay filas, NONE.
export function summarizeReservations(
  reservations: Array<{ status: string; expiresAt: Date }>,
  now: Date = new Date(),
): ReservationView {
  if (reservations.length === 0) {
    return { status: 'NONE', expiresAt: null, isActive: false };
  }
  const active = reservations
    .filter((r) => r.status === 'ACTIVE')
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
  if (active.length > 0) {
    const first = active[0] as { status: string; expiresAt: Date };
    const live = first.expiresAt.getTime() > now.getTime();
    return {
      status: live ? 'ACTIVE' : 'EXPIRED',
      expiresAt: first.expiresAt.toISOString(),
      isActive: live,
    };
  }
  if (reservations.some((r) => r.status === 'EXPIRED')) {
    return { status: 'EXPIRED', expiresAt: null, isActive: false };
  }
  if (reservations.some((r) => r.status === 'CONSUMED')) {
    return { status: 'CONSUMED', expiresAt: null, isActive: false };
  }
  return { status: 'RELEASED', expiresAt: null, isActive: false };
}

// TTL según el método real del checkout (el servidor calcula expiresAt;
// el cliente nunca envía el TTL).
export function reservationTtlMs(paymentMethod: string | null): number {
  const env = getEnv();
  const manual = paymentMethod === 'cash' || paymentMethod === 'transfer';
  const minutes = manual ? env.RESERVATION_TTL_MANUAL_MINUTES : env.RESERVATION_TTL_MINUTES;
  return minutes * 60 * 1000;
}

function requireReviewComplete(
  session: {
    currentStep: string;
    contactJson: unknown;
    addressJson: unknown;
    fulfillmentType: 'PICKUP' | 'DELIVERY' | null;
    shippingMethod: string | null;
    paymentMethod: string | null;
  },
  payment: StorePaymentConfigView,
): void {
  if (session.currentStep !== 'REVIEW') {
    throw new AppError(422, 'CHECKOUT_INCOMPLETE', 'La compra aún no está lista para confirmar');
  }
  const needsAddress = session.fulfillmentType !== 'PICKUP';
  const missing =
    session.contactJson === null ||
    session.contactJson === undefined ||
    (needsAddress && (session.addressJson === null || session.addressJson === undefined)) ||
    session.shippingMethod === null ||
    session.paymentMethod === null;
  if (missing) {
    throw new AppError(422, 'CHECKOUT_INCOMPLETE', 'Faltan datos de la compra');
  }
  if (session.paymentMethod === 'mercadopago') {
    throw new AppError(
      422,
      'PAYMENT_METHOD_UNAVAILABLE',
      'Mercado Pago no está disponible: elegí efectivo o transferencia',
    );
  }
  if (!isPaymentMethodEnabled(payment, session.paymentMethod)) {
    throw new AppError(
      422,
      'PAYMENT_METHOD_UNAVAILABLE',
      'El método de pago elegido ya no está disponible en esta tienda: volvé a elegirlo',
    );
  }
}

// Crea el pedido PENDING desde una sesión REVIEW válida, en una transacción:
// revalida el carrito, fotografía ítems e importes server-side, numera por
// tenant y convierte la sesión a COMPLETED (conversión, no pago). Sin
// reserva de stock (B5.2a): no garantiza disponibilidad futura.
// Idempotente: una sesión genera como máximo un pedido (`checkoutId`
// único); ante carrera o reintento se devuelve el existente.
export async function createOrder(
  deps: OrderDeps,
  store: ResolvedStore,
  owner: CartOwner,
  checkoutId: string,
): Promise<{ view: OrderView; created: boolean }> {
  const db = requireDb();
  try {
    // Expiración perezosa fuera de la transacción de compra para que el estado
    // EXPIRED y su auditoría persistan aunque la creación del pedido falle.
    const owned = await db.checkoutSession.findUnique({
      where: { id: checkoutId },
      select: { tenantId: true, storeId: true, ownerKey: true },
    });
    if (
      owned &&
      owned.tenantId === store.tenantId &&
      owned.storeId === store.id &&
      owned.ownerKey === owner.ownerKey
    ) {
      await expireOverdueManualQuotesForCheckout(
        db,
        { tenantId: store.tenantId, storeId: store.id, checkoutId },
        new Date(),
      );
    }
    const outcome = await db.$transaction(async (tx) => {
      const now = Date.now();
      const initial = await tx.checkoutSession.findUnique({ where: { id: checkoutId } });
      if (
        !initial ||
        initial.storeId !== store.id ||
        initial.tenantId !== store.tenantId ||
        initial.ownerKey !== owner.ownerKey
      ) {
        throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
      }
      if (initial.status === 'COMPLETED') {
        // La sesión ya generó su pedido (carrera o reintento tardío que
        // resolvió antes del commit): se devuelve el existente.
        const existing = await tx.order.findUnique({
          where: { checkoutId: initial.id },
          select: { id: true },
        });
        if (!existing) {
          throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
        }
        return { duplicateId: existing.id as string | null, orderId: null as string | null };
      }
      if (initial.status !== 'ACTIVE') {
        throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
      }

      // Orden canónico Cart → CheckoutSession → Quote: el lock del carrito se
      // toma antes del claim de sesión para no invertir el orden frente a
      // mutaciones, fusión, recuperación y despacho.
      await lockCartRow(tx, initial.cartId);

      // Claim atómico: la sesión pasa a COMPLETED antes de crear el pedido y
      // retiene el lock de fila hasta el commit. Cancelar/expirar solo pueden
      // ganar antes de este claim; después su transición condicional no aplica.
      const claimed = await tx.checkoutSession.updateMany({
        where: {
          id: initial.id,
          status: 'ACTIVE',
          currentStep: 'REVIEW',
          expiresAt: { gt: new Date(now) },
        },
        data: { status: 'COMPLETED' },
      });
      if (claimed.count === 0) {
        const current = await tx.checkoutSession.findUnique({ where: { id: initial.id } });
        if (!current) {
          throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
        }
        if (current.status === 'COMPLETED') {
          const existing = await tx.order.findUnique({
            where: { checkoutId: current.id },
            select: { id: true },
          });
          if (!existing) {
            throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
          }
          return { duplicateId: existing.id as string | null, orderId: null as string | null };
        }
        if (current.status === 'ACTIVE' && current.expiresAt.getTime() <= now) {
          await tx.checkoutSession.updateMany({
            where: { id: current.id, status: 'ACTIVE' },
            data: { status: 'EXPIRED' },
          });
          throw new AppError(410, 'CHECKOUT_EXPIRED', 'La compra expiró');
        }
        if (current.status === 'ACTIVE') {
          await lockStorePaymentConfigShared(tx, store.tenantId, store.id);
          requireReviewComplete(current, await loadStorePaymentConfig(tx, store.id));
        }
        throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
      }

      const session = await tx.checkoutSession.findUniqueOrThrow({
        where: { id: initial.id },
      });
      // El carrito ya quedó bloqueado antes del claim; se mantiene hasta el
      // commit para que una mutación concurrente no cambie líneas/precios
      // entre la validación de la cotización y el consumo/creación del pedido.
      await lockStorePaymentConfigShared(tx, store.tenantId, store.id);
      const payment = await loadStorePaymentConfig(tx, store.id);
      requireReviewComplete(session, payment);
      const cartRow = await tx.cart.findUnique({ where: { id: session.cartId } });
      if (!cartRow) {
        throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
      }
      // Revalidación server-side dentro de la transacción: precios, stock y
      // disponibilidad vigentes; carrito vacío o inválido → 422 controlado.
      const lines = await tx.cartItem.findMany({
        where: { cartId: cartRow.id },
        orderBy: { createdAt: 'asc' },
        select: { variantId: true, quantity: true },
      });
      if (lines.length === 0) {
        throw new AppError(422, 'CART_EMPTY', 'El carrito está vacío');
      }
      const variantIds = [...new Set(lines.map((line) => line.variantId))];
      const found = await tx.productVariant.findMany({
        where: { tenantId: store.tenantId, id: { in: variantIds } },
        select: {
          id: true,
          name: true,
          sku: true,
          price: true,
          stock: true,
          isActive: true,
          productId: true,
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
              weightGrams: true,
              heightMm: true,
              widthMm: true,
              depthMm: true,
              specialHandling: true,
            },
          },
        },
      });
      const byId = new Map(found.map((variant) => [variant.id, variant]));
      let subtotalCents = 0;
      const snapshot = lines.map((line) => {
        const variant = byId.get(line.variantId);
        if (!variant) {
          throw new AppError(422, 'CART_INVALID', 'El carrito cambió: revisá la compra');
        }
        if (variant.product.status !== 'PUBLISHED' || !variant.isActive) {
          throw new AppError(422, 'CART_INVALID', 'El carrito cambió: revisá la compra');
        }
        if (variant.stock <= 0 || line.quantity > variant.stock) {
          throw new AppError(422, 'CART_INVALID', 'El carrito cambió: revisá la compra');
        }
        const unitCents = Math.round(Number(variant.price.toString()) * 100);
        subtotalCents += unitCents * line.quantity;
        return {
          productId: variant.product.id,
          variantId: variant.id,
          productName: variant.product.name,
          variantName: variant.name,
          sku: variant.sku,
          unitPrice: variant.price,
          quantity: line.quantity,
        };
      });
      // El total debe coincidir con lo revisado en REVIEW: un cambio de
      // precio posterior requiere nueva revisión del comprador (no se cobra
      // un importe distinto del revisado).
      const reviewedCents =
        session.reviewSubtotal === null
          ? null
          : Math.round(Number(session.reviewSubtotal.toString()) * 100);
      if (reviewedCents === null || reviewedCents !== subtotalCents) {
        const current = (subtotalCents / 100).toFixed(2);
        const expected = reviewedCents === null ? '?' : (reviewedCents / 100).toFixed(2);
        throw new AppError(
          422,
          'CART_CHANGED',
          `El total cambió de ${expected} a ${current}: revisá la compra`,
        );
      }
      const shippingMethod = session.shippingMethod;
      if (!shippingMethod) {
        throw new AppError(
          422,
          'CHECKOUT_INCOMPLETE',
          'El método de envío es obligatorio: confirmá la selección en REVIEW',
        );
      }
      const fulfillment: 'pickup' | 'delivery' | null =
        session.fulfillmentType === 'PICKUP'
          ? 'pickup'
          : session.fulfillmentType === 'DELIVERY'
            ? 'delivery'
            : session.addressJson === null || session.addressJson === undefined
              ? null
              : 'delivery';
      const orderNow = new Date();
      const acceptedManualQuote =
        fulfillment === 'delivery'
          ? await acceptedManualQuoteForSessionTx(tx, session, orderNow, {
              throwOnCartMismatch: true,
            })
          : null;
      if (
        fulfillment === 'delivery' &&
        canonicalZ4Destination(session.addressJson) &&
        !acceptedManualQuote
      ) {
        throw new AppError(
          422,
          'MANUAL_QUOTE_REQUIRED',
          'La cotización manual de Zona 4 no está aceptada o venció: volvé a aceptarla',
        );
      }
      const { quoteTtlMinutes } = await readShippingQuoteSettings(tx, store.id);
      if (
        !acceptedManualQuote &&
        isShippingQuoteExpired(session.shippingQuotedAt, quoteTtlMinutes)
      ) {
        throw new AppError(
          422,
          'SHIPPING_QUOTE_EXPIRED',
          'La cotización de envío expiró: volvé a seleccionar el método de envío',
        );
      }
      const quote = await getShippingQuote(
        tx,
        {
          storeId: store.id,
          subtotal: (subtotalCents / 100).toFixed(2),
          currency: cartRow.currency,
          fulfillment,
          address: session.addressJson,
          cartId: cartRow.id,
        },
        // Sin I/O de red dentro de la transacción: la cotización por distancia
        // debe estar en caché desde REVIEW o se falla de forma segura.
        { geoCacheOnly: true, now: orderNow, acceptedManualQuote },
      );
      const selectedMethod = requireShippingMethod(quote, shippingMethod);
      if (acceptedManualQuote && quote.manualQuoteAgreement?.id !== acceptedManualQuote.id) {
        throw new AppError(
          422,
          'MANUAL_QUOTE_CONFLICT',
          'La cotización manual aceptada no coincide con la compra',
        );
      }
      const currentShippingCents = Math.round(Number(shippingTotalOf(quote, shippingMethod)) * 100);
      assertShippingReviewMatches(session, shippingMethod, currentShippingCents / 100);
      const quoteSnapshot = quoteSnapshotOf(quote, selectedMethod, {
        destination: session.addressJson,
        currency: cartRow.currency,
        now: new Date(),
      });
      const shippingCents = currentShippingCents;
      const totalCents = subtotalCents + shippingCents;

      // Numeración secuencial por tenant, atómica en la transacción.
      const tenant = await tx.tenant.update({
        where: { id: store.tenantId },
        data: { orderSequence: { increment: 1 } },
        select: { orderSequence: true },
      });

      const created = await tx.order.create({
        data: {
          tenantId: store.tenantId,
          storeId: store.id,
          cartId: cartRow.id,
          checkoutId: session.id,
          ownerKey: owner.ownerKey,
          ownerUserId: owner.kind === 'user' ? owner.userId : null,
          number: tenant.orderSequence,
          currency: cartRow.currency,
          subtotal: (subtotalCents / 100).toFixed(2),
          shippingTotal: (shippingCents / 100).toFixed(2),
          total: (totalCents / 100).toFixed(2),
          contactJson: (session.contactJson ?? undefined) as Prisma.InputJsonValue | undefined,
          addressJson: (session.addressJson ?? undefined) as Prisma.InputJsonValue | undefined,
          fulfillmentType: session.fulfillmentType ?? undefined,
          shippingMethod: session.shippingMethod,
          shippingQuoteJson: quoteSnapshot,
          shippingCarrier: selectedMethod.carrier ?? null,
          shippingEstimatedDaysMin: selectedMethod.estimatedDaysMin ?? null,
          shippingEstimatedDaysMax: selectedMethod.estimatedDaysMax ?? null,
          shippingQuotedAt: session.shippingQuotedAt ?? new Date(),
          paymentMethod: session.paymentMethod,
        },
        select: { id: true },
      });
      // Consumo de un solo uso de la cotización manual aceptada, en la misma
      // transacción y bajo los locks del checkout/pedido. Si falla el consumo,
      // toda la compra (pedido, ítems, stock, reservas) hace rollback.
      if (acceptedManualQuote) {
        const consumed = await tx.manualShippingQuote.updateMany({
          where: {
            id: acceptedManualQuote.id,
            tenantId: store.tenantId,
            storeId: store.id,
            checkoutId: session.id,
            status: 'ACCEPTED',
            expiresAt: { gt: orderNow },
          },
          data: {
            status: 'CONSUMED',
            tokenHash: null,
            consumedAt: orderNow,
            orderId: created.id,
          },
        });
        if (consumed.count !== 1) {
          throw new AppError(
            409,
            'MANUAL_QUOTE_CONFLICT',
            'La cotización manual ya fue utilizada o venció',
          );
        }
        await tx.auditLog.create({
          data: {
            action: 'shipping.manual_quote.consumed',
            actorUserId: null,
            tenantId: store.tenantId,
            entity: 'ManualShippingQuote',
            entityId: acceptedManualQuote.id,
            metadata: {
              quoteId: acceptedManualQuote.id,
              checkoutId: session.id,
              orderId: created.id,
              amount: acceptedManualQuote.amount,
              currency: 'ARS',
            },
          },
        });
      }
      await tx.orderItem.createManyAndReturn({
        data: snapshot.map((item) => ({
          ...item,
          orderId: created.id,
          lineTotal: (Math.round(Number(item.unitPrice.toString()) * 100) * item.quantity) / 100,
        })),
        select: { id: true },
      });
      await tx.orderEvent.create({
        data: { orderId: created.id, action: 'order.created' },
        select: { id: true },
      });
      // Reserva física en la misma transacción (B5.2b): descuento atómico
      // por línea en orden estable de variante (anti-deadlock) + movimiento
      // RESERVE + fila de reserva. Si una línea queda sin stock, el rollback
      // deja: sin pedido, ítems, reservas, movimientos, descuento, secuencia
      // ni sesión COMPLETED parciales. Sin reserva de stock no hay cobro.
      const expiresAt = new Date(Date.now() + reservationTtlMs(session.paymentMethod));
      const ordered = [...snapshot].sort((a, b) => (a.variantId < b.variantId ? -1 : 1));
      for (const item of ordered) {
        const updated = await tx.$queryRaw<Array<{ stock: number }>>`
          UPDATE "product_variants" SET "stock" = "stock" - ${item.quantity}, "updatedAt" = NOW()
          WHERE "id" = ${item.variantId} AND "tenantId" = ${store.tenantId} AND "stock" >= ${item.quantity}
          RETURNING "stock"`;
        const resulting = updated[0]?.stock;
        if (resulting === undefined) {
          throw new AppError(
            422,
            'INSUFFICIENT_STOCK',
            'Stock insuficiente para completar la compra',
          );
        }
        await tx.inventoryMovement.create({
          data: {
            tenantId: store.tenantId,
            variantId: item.variantId,
            type: 'RESERVE',
            quantity: -item.quantity,
            previousStock: resulting + item.quantity,
            resultingStock: resulting,
            reason: `Reserva pedido ${tenant.orderSequence}`,
            reference: `order:${created.id}`,
            idempotencyKey: `reserve:${created.id}:${item.variantId}`,
            actorUserId: null,
          },
        });
        await tx.stockReservation.create({
          data: {
            tenantId: store.tenantId,
            orderId: created.id,
            variantId: item.variantId,
            quantity: item.quantity,
            status: 'ACTIVE',
            expiresAt,
          },
        });
      }
      return { duplicateId: null as string | null, orderId: created.id as string | null };
    });
    const full = await deps.orders.findByCheckout(checkoutId);
    if (!full || (outcome.orderId !== null && full.id !== outcome.orderId)) {
      throw new AppError(500, 'ORDER_ERROR', 'No se pudo confirmar el pedido');
    }
    // Un reintento devuelve el estado real (incluida reserva vencida):
    // nunca como pagable ni como activa si ya expiró.
    return { view: await viewWithExpiry(deps, full), created: outcome.orderId !== null };
  } catch (err) {
    // La transacción de compra revirtió al detectar que el carrito cambió
    // respecto de la cotización aceptada. Persistimos la invalidación en una
    // transacción nueva para que la cotización no quede reutilizable.
    if (err instanceof AppError && err.code === 'MANUAL_QUOTE_INVALIDATED') {
      await invalidateStaleManualQuotesForCheckout(
        requireDb(),
        { tenantId: store.tenantId, storeId: store.id, checkoutId },
        new Date(),
      );
    }
    // Carrera o reintento: la sesión ya generó su pedido; se devuelve el
    // existente en lugar de duplicar (ni 500 ni parcial: el rollback de la
    // transacción perdedora no deja filas).
    if (isUniqueConflict(err)) {
      const existing = await deps.orders.findByCheckout(checkoutId);
      if (existing) {
        return { view: await viewWithExpiry(deps, existing), created: false };
      }
    }
    throw err;
  }
}

// Lectura del propio pedido por número secuencial del tenant. Dueño exacto;
// cualquier otro caso responde 404 genérico (sin enumerar). Ejecuta la
// expiración perezosa de forma explícita antes de responder.
export async function getOrderView(
  deps: OrderDeps,
  store: ResolvedStore,
  owner: CartOwner,
  number: number,
): Promise<OrderView> {
  const order = await deps.orders.findByNumber(store.tenantId, number);
  if (!order || order.storeId !== store.id || order.ownerKey !== owner.ownerKey) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
  }
  return viewWithExpiry(deps, order);
}

async function viewWithExpiry(deps: OrderDeps, order: OrderRow): Promise<OrderView> {
  if (order.status === 'PENDING') {
    await expireOrderReservations(deps, order.id);
    const fresh = await deps.orders.findByNumber(order.tenantId, order.number);
    if (fresh) {
      return toOrderView(deps, fresh);
    }
  }
  return toOrderView(deps, order);
}

// Reintento tardío: localiza el pedido ya generado por la sesión del dueño
// (aunque esté COMPLETED/EXPIRED), sin revelar sesiones ajenas.
export async function findOrderBySessionToken(
  deps: OrderDeps,
  store: ResolvedStore,
  owner: CartOwner,
  checkoutToken: string | null,
): Promise<OrderView | null> {
  if (!checkoutToken) {
    return null;
  }
  const session = await deps.checkout.findByTokenHash(hashToken(checkoutToken));
  if (
    !session ||
    session.storeId !== store.id ||
    session.tenantId !== store.tenantId ||
    session.ownerKey !== owner.ownerKey
  ) {
    return null;
  }
  const order = await deps.orders.findByCheckout(session.id);
  if (!order) {
    return null;
  }
  return viewWithExpiry(deps, order);
}

// Orden de bloqueos para operaciones sobre un pedido existente:
// pedido → reservas (por variantId) → variantes (por variantId, vía UPDATE
// condicional) → sesión/tenant. Nunca en orden inverso.
async function lockOrderForUpdate(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<OrderRow | null> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE
  `;
  if (locked.length === 0) {
    return null;
  }
  return tx.order.findUnique({ where: { id: orderId } });
}

// Libera UNA reserva con guarda de estado: solo transiciona ACTIVE→target
// una vez; reintentos concurrentes ven 0 filas y son no-op sin tocar stock.
// También la usa la cancelación administrativa (B7.3b) para no duplicar el
// mecanismo de liberación.
export async function releaseReservation(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservation: { id: string; orderId: string; variantId: string; quantity: number },
  target: 'RELEASED' | 'EXPIRED',
  reason: string,
): Promise<boolean> {
  const claimed = await tx.stockReservation.updateMany({
    where: { id: reservation.id, tenantId, status: 'ACTIVE' },
    data: { status: target },
  });
  if (claimed.count === 0) {
    return false;
  }
  const restored = await tx.$queryRaw<Array<{ stock: number }>>`
    UPDATE "product_variants" SET "stock" = "stock" + ${reservation.quantity}, "updatedAt" = NOW()
    WHERE "id" = ${reservation.variantId} AND "tenantId" = ${tenantId}
    RETURNING "stock"`;
  const stock = restored[0]?.stock;
  if (stock === undefined) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  try {
    await tx.inventoryMovement.create({
      data: {
        tenantId,
        variantId: reservation.variantId,
        type: 'RELEASE',
        quantity: reservation.quantity,
        previousStock: stock - reservation.quantity,
        resultingStock: stock,
        reason,
        reference: `order:${reservation.orderId}`,
        idempotencyKey: `release:${reservation.orderId}:${reservation.variantId}`,
        actorUserId: null,
      },
    });
  } catch (err) {
    // Movimiento ya registrado para esta liberación: inconsistencia que se
    // denuncia en voz alta en lugar de duplicar stock en silencio.
    if (isUniqueConflict(err)) {
      throw new AppError(500, 'ORDER_ERROR', 'Liberación duplicada detectada');
    }
    throw err;
  }
  return true;
}

export interface LockedReservationExpiry {
  expired: boolean;
  active: Array<{
    id: string;
    orderId: string;
    variantId: string;
    quantity: number;
    expiresAt: Date;
  }>;
}

// Núcleo de la expiración perezosa para un pedido YA bloqueado con
// `FOR UPDATE`. El llamador debe mantener el lock del pedido hasta el commit:
// así la expiración y cualquier acción administrativa se serializan. Libera
// solo las reservas vencidas y, si no queda ninguna ACTIVE, cancela el pedido
// PENDING con `order.expired`. Devuelve las reservas que siguen activas.
export async function expireOrderReservationsLocked(
  tx: Prisma.TransactionClient,
  order: Pick<OrderRow, 'id' | 'tenantId' | 'number' | 'status'>,
  now: Date = new Date(),
): Promise<LockedReservationExpiry> {
  if (order.status !== 'PENDING') {
    return { expired: false, active: [] };
  }
  const shipment = await tx.shipment.findFirst({
    where: { orderId: order.id, tenantId: order.tenantId },
    select: { status: true },
  });
  // Un pedido ya despachado no puede perder stock por vencimiento de reserva
  // aunque su estado de pedido haya quedado desalineado por datos históricos.
  if (shipment && isShipmentDispatchedStatus(shipment.status)) {
    return { expired: false, active: [] };
  }
  const actives = await tx.stockReservation.findMany({
    where: { orderId: order.id, tenantId: order.tenantId, status: 'ACTIVE' },
    orderBy: { variantId: 'asc' },
    select: {
      id: true,
      orderId: true,
      tenantId: true,
      variantId: true,
      quantity: true,
      expiresAt: true,
    },
  });
  let changed = false;
  for (const reservation of actives) {
    if (reservation.expiresAt.getTime() > now.getTime()) {
      continue;
    }
    const done = await releaseReservation(
      tx,
      order.tenantId,
      reservation,
      'EXPIRED',
      `Vencimiento reserva pedido ${order.number}`,
    );
    changed = changed || done;
  }
  if (!changed) {
    return { expired: false, active: actives };
  }
  const remaining = await tx.stockReservation.findMany({
    where: { orderId: order.id, tenantId: order.tenantId, status: 'ACTIVE' },
    orderBy: { variantId: 'asc' },
    select: {
      id: true,
      orderId: true,
      variantId: true,
      quantity: true,
      expiresAt: true,
    },
  });
  if (remaining.length === 0) {
    const cancelled = await tx.order.updateMany({
      where: { id: order.id, tenantId: order.tenantId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    if (cancelled.count === 1) {
      await tx.orderEvent.create({ data: { orderId: order.id, action: 'order.expired' } });
    }
  }
  return { expired: true, active: remaining };
}

// Expiración perezosa e idempotente (sin scheduler): las reservas ACTIVE
// vencidas (now >= expiresAt) se liberan y, si no queda ninguna ACTIVE, el
// pedido PENDING pasa a CANCELLED. Todo en una transacción; concurrentes
// colapsan en una sola liberación por guarda de estado.
export async function expireOrderReservations(
  deps: OrderDeps,
  orderId: string,
  now: Date = new Date(),
): Promise<{ expired: boolean }> {
  const db = requireDb();
  void deps;
  return db.$transaction(async (tx) => {
    const order = await lockOrderForUpdate(tx, orderId);
    if (!order || order.status !== 'PENDING') {
      return { expired: false };
    }
    const result = await expireOrderReservationsLocked(tx, order, now);
    return { expired: result.expired };
  });
}

// Cancelación por el dueño: solo PENDING; atómica con la liberación.
// Idempotente (CANCELLED → vista actual) y segura ante expiración vencida
// (primero se completa la expiración, sin segunda liberación).
export async function cancelOrder(
  deps: OrderDeps,
  store: ResolvedStore,
  owner: CartOwner,
  number: number,
): Promise<OrderView> {
  const found = await deps.orders.findByNumber(store.tenantId, number);
  if (!found || found.storeId !== store.id || found.ownerKey !== owner.ownerKey) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
  }
  if (found.status === 'CANCELLED') {
    return viewWithExpiry(deps, found);
  }
  if (found.status !== 'PENDING') {
    throw new AppError(422, 'ORDER_NOT_CANCELLABLE', 'El pedido ya no se puede cancelar');
  }
  const db = requireDb();
  await db.$transaction(async (tx) => {
    const locked = await lockOrderForUpdate(tx, found.id);
    if (!locked) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
    }
    if (locked.status === 'CANCELLED') {
      return;
    }
    if (locked.status !== 'PENDING') {
      throw new AppError(422, 'ORDER_NOT_CANCELLABLE', 'El pedido ya no se puede cancelar');
    }
    const shipment = await tx.shipment.findFirst({
      where: { orderId: locked.id, tenantId: locked.tenantId },
      select: { status: true },
    });
    if (shipment && isShipmentDispatchedStatus(shipment.status)) {
      throw new AppError(
        422,
        'ORDER_NOT_CANCELLABLE',
        'El pedido ya fue despachado; no se puede cancelar por el flujo ordinario',
      );
    }
    const claimed = await tx.order.updateMany({
      where: { id: locked.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    if (claimed.count === 0) {
      return;
    }
    const actives = await tx.stockReservation.findMany({
      where: { orderId: locked.id, status: 'ACTIVE' },
      orderBy: { variantId: 'asc' },
    });
    for (const reservation of actives) {
      await releaseReservation(
        tx,
        locked.tenantId,
        reservation,
        'RELEASED',
        `Cancelación pedido ${locked.number}`,
      );
    }
    await tx.orderEvent.create({ data: { orderId: locked.id, action: 'order.cancelled' } });
  });
  const fresh = await deps.orders.findByNumber(store.tenantId, number);
  if (!fresh) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
  }
  return toOrderView(deps, fresh);
}
