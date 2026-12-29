import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  allowedShipmentNextStatusesForOrder,
  canTransitionShipmentForOrder,
  isPickupOrder,
  orderAllowsShipmentManagement,
  orderAllowsShipmentTracking,
  paymentAllowsFulfillment,
  paymentAllowsOrderConfirmation,
} from '../src/modules/shipping/shipment-policy.js';
import { isShipmentDispatchedStatus } from '../src/modules/shipping/shipment-status.js';
import {
  expireOrderReservationsLocked,
  toOrderView,
  type OrderDeps,
} from '../src/modules/storefront/order-service.js';
import type { OrderRow } from '../src/modules/storefront/order-repository.js';

const NOW = new Date('2026-12-26T12:00:00.000Z');

function money(value: string) {
  return { toFixed: () => value };
}

function orderRow(
  overrides: {
    status?: OrderRow['status'];
    paymentStatus?: OrderRow['paymentStatus'];
    paymentMethod?: string | null;
    fulfillmentType?: 'PICKUP' | 'DELIVERY' | null;
    shippingMethod?: string | null;
  } = {},
): OrderRow {
  return {
    id: 'o1',
    tenantId: 't1',
    storeId: 's1',
    cartId: 'c1',
    checkoutId: 'ck1',
    ownerKey: 'owner-key',
    ownerUserId: null,
    number: 7,
    status: overrides.status ?? 'PENDING',
    paymentStatus: overrides.paymentStatus ?? 'PENDING',
    currency: 'ARS',
    subtotal: money('100.00'),
    shippingTotal: money('0.00'),
    total: money('100.00'),
    contactJson: null,
    addressJson: null,
    fulfillmentType: overrides.fulfillmentType ?? 'DELIVERY',
    shippingMethod: overrides.shippingMethod ?? 'standard_shipping',
    shippingQuoteJson: null,
    shippingCarrier: null,
    shippingEstimatedDaysMin: null,
    shippingEstimatedDaysMax: null,
    shippingQuotedAt: null,
    paymentMethod: overrides.paymentMethod === undefined ? 'transfer' : overrides.paymentMethod,
    createdAt: new Date('2026-12-26T10:00:00.000Z'),
    updatedAt: new Date('2026-12-26T10:00:00.000Z'),
  } as unknown as OrderRow;
}

function publicShipment(status = 'DISPATCHED') {
  return {
    status,
    carrierProvider: 'andreani',
    trackingCode: 'AND-123',
    trackingUrl: 'https://seguimiento.ejemplo/AND-123',
    estimatedDeliveryDate: new Date('2026-12-30T12:00:00.000Z'),
    isManual: true,
    events: [
      {
        status: 'DISPATCHED',
        source: 'MANUAL',
        description: 'Despachado',
        occurredAt: new Date('2026-12-26T11:00:00.000Z'),
      },
    ],
  };
}

function viewDeps(shipment: ReturnType<typeof publicShipment> | null): OrderDeps {
  return {
    orders: {
      listItems: vi.fn().mockResolvedValue([]),
      listReservations: vi.fn().mockResolvedValue([]),
      findShipmentSummary: vi.fn().mockResolvedValue(shipment),
    },
    storefront: {
      findPaymentConfig: vi.fn().mockResolvedValue(null),
    },
  } as unknown as OrderDeps;
}

describe('política de pago, retiro y seguimiento', () => {
  it('efectivo pendiente solo habilita confirmación/cumplimiento; el resto exige pago aprobado', () => {
    expect(
      paymentAllowsOrderConfirmation({ paymentStatus: 'PENDING', paymentMethod: 'cash' }),
    ).toBe(true);
    expect(paymentAllowsFulfillment({ paymentStatus: 'PENDING', paymentMethod: 'cash' })).toBe(
      true,
    );
    for (const paymentMethod of ['transfer', 'mercadopago', 'credit_card', null] as const) {
      expect(paymentAllowsOrderConfirmation({ paymentStatus: 'PENDING', paymentMethod })).toBe(
        false,
      );
      expect(paymentAllowsFulfillment({ paymentStatus: 'PENDING', paymentMethod })).toBe(false);
    }
    for (const paymentStatus of ['APPROVED', 'REJECTED', 'CANCELLED', 'REFUNDED'] as const) {
      expect(paymentAllowsOrderConfirmation({ paymentStatus, paymentMethod: 'transfer' })).toBe(
        paymentStatus === 'APPROVED',
      );
      expect(paymentAllowsOrderConfirmation({ paymentStatus, paymentMethod: 'cash' })).toBe(
        paymentStatus === 'APPROVED',
      );
    }
  });

  it('solo habilita gestión/seguimiento con pedido activo y pago que permite cumplimiento', () => {
    expect(
      orderAllowsShipmentManagement({
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }),
    ).toBe(false);
    expect(
      orderAllowsShipmentManagement({
        status: 'PENDING',
        paymentStatus: 'APPROVED',
        paymentMethod: 'transfer',
      }),
    ).toBe(false);
    expect(
      orderAllowsShipmentTracking({
        status: 'CONFIRMED',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }),
    ).toBe(true);
    expect(
      orderAllowsShipmentManagement({
        status: 'CONFIRMED',
        paymentStatus: 'PENDING',
        paymentMethod: 'transfer',
      }),
    ).toBe(false);
    expect(
      orderAllowsShipmentManagement({
        status: 'PREPARING',
        paymentStatus: 'APPROVED',
        paymentMethod: 'transfer',
      }),
    ).toBe(true);
    for (const status of ['CANCELLED', 'REFUNDED'] as const) {
      expect(
        orderAllowsShipmentManagement({
          status,
          paymentStatus: 'APPROVED',
          paymentMethod: 'cash',
        }),
      ).toBe(false);
    }
  });

  it('respeta el retiro: sin transportista, sin estados de despacho y entrega directa desde listo', () => {
    expect(isPickupOrder({ fulfillmentType: 'PICKUP', shippingMethod: 'pickup' })).toBe(true);
    expect(isPickupOrder({ fulfillmentType: null, shippingMethod: 'pickup' })).toBe(true);
    expect(
      isPickupOrder({ fulfillmentType: 'DELIVERY', shippingMethod: 'standard_shipping' }),
    ).toBe(false);

    const pickupReady = {
      status: 'CONFIRMED' as const,
      paymentStatus: 'APPROVED' as const,
      paymentMethod: 'transfer',
      fulfillmentType: 'PICKUP',
      shippingMethod: 'pickup',
    };
    expect(allowedShipmentNextStatusesForOrder(pickupReady, 'PENDING_PREPARATION')).toEqual([
      'PREPARING',
      'READY_TO_DISPATCH',
      'CANCELLED',
    ]);
    expect(allowedShipmentNextStatusesForOrder(pickupReady, 'READY_TO_DISPATCH')).toEqual([
      'DELIVERED',
      'INCIDENT',
      'CANCELLED',
    ]);
    expect(canTransitionShipmentForOrder(pickupReady, 'READY_TO_DISPATCH', 'DELIVERED')).toBe(true);
    expect(canTransitionShipmentForOrder(pickupReady, 'READY_TO_DISPATCH', 'DISPATCHED')).toBe(
      false,
    );
    expect(canTransitionShipmentForOrder(pickupReady, 'DELIVERED', 'IN_TRANSIT')).toBe(false);

    const deliveryReady = {
      ...pickupReady,
      fulfillmentType: 'DELIVERY',
      shippingMethod: 'standard_shipping',
    };
    expect(allowedShipmentNextStatusesForOrder(deliveryReady, 'READY_TO_DISPATCH')).toEqual([
      'DISPATCHED',
      'INCIDENT',
      'CANCELLED',
    ]);
    expect(canTransitionShipmentForOrder(deliveryReady, 'READY_TO_DISPATCH', 'DISPATCHED')).toBe(
      true,
    );
    expect(canTransitionShipmentForOrder(deliveryReady, 'READY_TO_DISPATCH', 'DELIVERED')).toBe(
      false,
    );

    const unpaid = {
      ...deliveryReady,
      paymentStatus: 'PENDING' as const,
      paymentMethod: 'transfer',
    };
    expect(orderAllowsShipmentManagement(unpaid)).toBe(false);
    expect(allowedShipmentNextStatusesForOrder(unpaid, 'READY_TO_DISPATCH')).toEqual([]);
    expect(canTransitionShipmentForOrder(unpaid, 'READY_TO_DISPATCH', 'DISPATCHED')).toBe(false);

    for (const status of [
      'DISPATCHED',
      'IN_TRANSIT',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'RETURNED',
    ]) {
      expect(isShipmentDispatchedStatus(status)).toBe(true);
    }
    for (const status of ['PENDING_PREPARATION', 'PREPARING', 'READY_TO_DISPATCH', 'CANCELLED']) {
      expect(isShipmentDispatchedStatus(status)).toBe(false);
    }
  });

  it('oculta el seguimiento en pedidos no activos y sanea datos de transportista en retiro', async () => {
    const pending = await toOrderView(
      viewDeps(publicShipment()),
      orderRow({ status: 'PENDING', paymentStatus: 'APPROVED' }),
      NOW,
    );
    expect(pending.shipment).toBeNull();

    const cancelled = await toOrderView(
      viewDeps(publicShipment()),
      orderRow({ status: 'CANCELLED', paymentStatus: 'APPROVED' }),
      NOW,
    );
    expect(cancelled.shipment).toBeNull();

    const unpaidDelivery = await toOrderView(
      viewDeps(publicShipment()),
      orderRow({ status: 'CONFIRMED', paymentStatus: 'PENDING', paymentMethod: 'transfer' }),
      NOW,
    );
    expect(unpaidDelivery.shipment).toBeNull();

    const delivery = await toOrderView(
      viewDeps(publicShipment()),
      orderRow({ status: 'CONFIRMED', paymentStatus: 'APPROVED', paymentMethod: 'transfer' }),
      NOW,
    );
    expect(delivery.shipment).toMatchObject({
      status: 'DISPATCHED',
      carrierProvider: 'andreani',
      trackingCode: 'AND-123',
    });

    const pickup = await toOrderView(
      viewDeps(publicShipment()),
      orderRow({
        status: 'CONFIRMED',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
        fulfillmentType: 'PICKUP',
        shippingMethod: 'pickup',
      }),
      NOW,
    );
    expect(pickup.shipment).toMatchObject({
      status: 'DISPATCHED',
      carrierProvider: null,
      trackingCode: null,
      trackingUrl: null,
    });
  });

  it('no vence ni libera reservas si el envío del pedido ya fue despachado', async () => {
    const tx = {
      shipment: { findFirst: vi.fn().mockResolvedValue({ status: 'DISPATCHED' }) },
      stockReservation: {
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
      order: { updateMany: vi.fn() },
      orderEvent: { create: vi.fn() },
      inventoryMovement: { create: vi.fn() },
      $queryRaw: vi.fn(),
    };
    const result = await expireOrderReservationsLocked(
      tx as unknown as Prisma.TransactionClient,
      { id: 'o1', tenantId: 't1', number: 7, status: 'PENDING' },
      NOW,
    );

    expect(result).toEqual({ expired: false, active: [] });
    expect(tx.shipment.findFirst).toHaveBeenCalledWith({
      where: { orderId: 'o1', tenantId: 't1' },
      select: { status: true },
    });
    expect(tx.stockReservation.findMany).not.toHaveBeenCalled();
    expect(tx.stockReservation.updateMany).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.orderEvent.create).not.toHaveBeenCalled();
    expect(tx.inventoryMovement.create).not.toHaveBeenCalled();
  });
});
