import type { OrderStatus, PaymentStatus } from '@prisma/client';
import type { ShipmentStatus } from '@tienda-saas/validation';
import { allowedNextShipmentStatuses, isShipmentDispatchedStatus } from './shipment-status.js';

export interface OrderPaymentPolicyState {
  paymentStatus: PaymentStatus;
  paymentMethod: string | null;
}

export interface OrderShipmentPolicyState extends OrderPaymentPolicyState {
  status: OrderStatus;
  fulfillmentType: string | null;
  shippingMethod: string | null;
}

export interface ShipmentPolicyState {
  status: string;
}

// Condición única para confirmar un pedido:
// - efectivo se cobra al retirar/entregar, por lo que no exige aprobación anticipada;
// - cualquier otro medio exige un pago ya APPROVED;
// - un pago PENDING de transferencia/Mercado Pago o de un método desconocido no
//   habilita la confirmación ni el consumo de reservas.
export function paymentAllowsOrderConfirmation(
  row: Pick<OrderPaymentPolicyState, 'paymentMethod' | 'paymentStatus'>,
): boolean {
  if (row.paymentStatus === 'APPROVED') {
    return true;
  }
  return row.paymentMethod === 'cash' && row.paymentStatus === 'PENDING';
}

// El despacho y la entrega usan la misma regla de medio de pago que la
// confirmación: efectivo pendiente es cobrable al recibir, el resto debe estar
// aprobado por su mecanismo real. Nunca se infiere pago por crear un envío.
export function paymentAllowsFulfillment(
  row: Pick<OrderPaymentPolicyState, 'paymentMethod' | 'paymentStatus'>,
): boolean {
  return paymentAllowsOrderConfirmation(row);
}

export function isPickupOrder(
  row: Pick<OrderShipmentPolicyState, 'fulfillmentType' | 'shippingMethod'>,
): boolean {
  return row.fulfillmentType === 'PICKUP' || row.shippingMethod === 'pickup';
}

const TRACKABLE_STATUSES: readonly OrderStatus[] = [
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
];

// DELIVERED es terminal e inmutable: conserva visibilidad de seguimiento pero
// ya no admite ninguna gestión de envío. El cobro pendiente en efectivo sí se
// registra al entregar (se evalúa por separado en `canCollectCashFor`).
const MANAGEABLE_STATUSES: readonly OrderStatus[] = ['CONFIRMED', 'PREPARING', 'SHIPPED'];

export function orderAllowsShipmentManagement(
  row: Pick<OrderShipmentPolicyState, 'status' | 'paymentStatus' | 'paymentMethod'>,
): boolean {
  return MANAGEABLE_STATUSES.includes(row.status) && paymentAllowsFulfillment(row);
}

export function orderAllowsShipmentTracking(
  row: Pick<OrderShipmentPolicyState, 'status' | 'paymentStatus' | 'paymentMethod'>,
): boolean {
  return TRACKABLE_STATUSES.includes(row.status) && paymentAllowsFulfillment(row);
}

const PICKUP_SHIPMENT_STATUSES: readonly ShipmentStatus[] = [
  'PENDING_PREPARATION',
  'PREPARING',
  'READY_TO_DISPATCH',
  'DELIVERED',
  'INCIDENT',
  'CANCELLED',
];

// El retiro no inventa un transportista ni un recorrido de tránsito: se prepara
// y, desde listo para retirar, se entrega al cliente. El resto de estados sigue
// la máquina de envíos existente.
export function allowedShipmentNextStatusesForOrder(
  row: Pick<
    OrderShipmentPolicyState,
    'status' | 'paymentStatus' | 'paymentMethod' | 'fulfillmentType' | 'shippingMethod'
  >,
  current: string,
): ShipmentStatus[] {
  if (!orderAllowsShipmentManagement(row)) {
    return [];
  }
  const base = allowedNextShipmentStatuses(current);
  if (!isPickupOrder(row)) {
    return base;
  }
  const filtered = base.filter((status) => PICKUP_SHIPMENT_STATUSES.includes(status));
  if (current === 'READY_TO_DISPATCH' && !filtered.includes('DELIVERED')) {
    return ['DELIVERED', ...filtered];
  }
  return filtered;
}

export function canTransitionShipmentForOrder(
  row: Pick<
    OrderShipmentPolicyState,
    'status' | 'paymentStatus' | 'paymentMethod' | 'fulfillmentType' | 'shippingMethod'
  >,
  from: string,
  to: ShipmentStatus,
): boolean {
  return allowedShipmentNextStatusesForOrder(row, from).includes(to);
}

// Efecto atómico de un evento de envío sobre el estado del pedido. Es la única
// tabla que decide cuándo un avance del envío mueve también el pedido:
// - despacho/tránsito de entrega => pedido SHIPPED;
// - entrega final (entrega o retiro) => pedido DELIVERED.
// Un pedido ya terminal no se toca y nunca se infiere pago.
export function orderStatusSyncForShipment(
  row: Pick<
    OrderShipmentPolicyState,
    'status' | 'paymentStatus' | 'paymentMethod' | 'fulfillmentType' | 'shippingMethod'
  >,
  shipmentStatus: string,
): OrderStatus | null {
  if (!paymentAllowsFulfillment(row)) {
    return null;
  }
  if (row.status !== 'CONFIRMED' && row.status !== 'PREPARING' && row.status !== 'SHIPPED') {
    return null;
  }
  if (isPickupOrder(row)) {
    if (shipmentStatus === 'DELIVERED') {
      return 'DELIVERED';
    }
    return null;
  }
  if (
    (shipmentStatus === 'DISPATCHED' ||
      shipmentStatus === 'IN_TRANSIT' ||
      shipmentStatus === 'OUT_FOR_DELIVERY') &&
    row.status !== 'SHIPPED'
  ) {
    return 'SHIPPED';
  }
  if (shipmentStatus === 'DELIVERED') {
    return 'DELIVERED';
  }
  return null;
}

const DELIVERY_DISPATCHED_SHIPMENT_STATUSES: readonly string[] = [
  'DISPATCHED',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
];

const DELIVERY_DELIVERABLE_SHIPMENT_STATUSES: readonly string[] = [
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

// Transiciones manuales de estado del pedido (panel). El segundo argumento es
// la coherencia con el envío:
// - `undefined`: no se consultó el envío (compatibilidad con llamadas de solo
//   lectura); aplica la máquina base de un paso.
// - `null`: se confirmó que el pedido no tiene envío.
// - `{status}`: estado real del envío; solo se habilitan destinos coherentes.
export function orderStatusTransitionsForPolicy(
  row: Pick<
    OrderShipmentPolicyState,
    'status' | 'paymentStatus' | 'paymentMethod' | 'fulfillmentType' | 'shippingMethod'
  >,
  shipment: ShipmentPolicyState | null | undefined,
): OrderStatus[] {
  if (row.status === 'PENDING') {
    return paymentAllowsOrderConfirmation(row) ? ['CONFIRMED'] : [];
  }
  if (!paymentAllowsFulfillment(row)) {
    return [];
  }
  if (shipment === undefined) {
    if (row.status === 'CONFIRMED') return ['PREPARING'];
    if (row.status === 'PREPARING') return ['SHIPPED'];
    if (row.status === 'SHIPPED') return ['DELIVERED'];
    return [];
  }
  const pickup = isPickupOrder(row);
  if (row.status === 'CONFIRMED') {
    if (
      shipment &&
      !['PENDING_PREPARATION', 'PREPARING', 'READY_TO_DISPATCH'].includes(shipment.status)
    ) {
      return [];
    }
    return ['PREPARING'];
  }
  if (row.status === 'PREPARING') {
    if (!shipment) return [];
    if (pickup) {
      return shipment.status === 'READY_TO_DISPATCH' || shipment.status === 'DELIVERED'
        ? ['DELIVERED']
        : [];
    }
    return shipment.status === 'READY_TO_DISPATCH' ||
      DELIVERY_DISPATCHED_SHIPMENT_STATUSES.includes(shipment.status)
      ? ['SHIPPED']
      : [];
  }
  if (row.status === 'SHIPPED') {
    if (pickup || !shipment) return [];
    return DELIVERY_DELIVERABLE_SHIPMENT_STATUSES.includes(shipment.status) ? ['DELIVERED'] : [];
  }
  return [];
}

// Un avance manual del pedido a SHIPPED/DELIVERED debe reflejarse en el envío
// dentro de la misma transacción; si falta el envío o su estado no lo permite,
// la transición se rechaza en lugar de dejar pedido y envío incoherentes.
export function shipmentTargetForOrderTransition(
  row: Pick<OrderShipmentPolicyState, 'status' | 'fulfillmentType' | 'shippingMethod'>,
  shipment: ShipmentPolicyState | null,
  target: OrderStatus,
): { allowed: boolean; shipmentTarget?: 'DISPATCHED' | 'DELIVERED' } {
  const pickup = isPickupOrder(row);
  if (target === 'SHIPPED') {
    if (pickup || !shipment) return { allowed: false };
    if (shipment.status === 'READY_TO_DISPATCH') {
      return { allowed: true, shipmentTarget: 'DISPATCHED' };
    }
    return { allowed: DELIVERY_DISPATCHED_SHIPMENT_STATUSES.includes(shipment.status) };
  }
  if (target === 'DELIVERED') {
    if (!shipment) return { allowed: false };
    if (shipment.status === 'DELIVERED') return { allowed: true };
    if (pickup) {
      return shipment.status === 'READY_TO_DISPATCH'
        ? { allowed: true, shipmentTarget: 'DELIVERED' }
        : { allowed: false };
    }
    return DELIVERY_DELIVERABLE_SHIPMENT_STATUSES.includes(shipment.status)
      ? { allowed: true, shipmentTarget: 'DELIVERED' }
      : { allowed: false };
  }
  return { allowed: true };
}

export { isShipmentDispatchedStatus };
