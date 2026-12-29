import type { ShipmentStatus } from '@tienda-saas/validation';

// Transiciones controladas del envío. No se infiere "entregado": solo se
// alcanza DELIVERED por una acción explícita administrativa o un evento
// externo validado del transportista.
const TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  PENDING_PREPARATION: ['PREPARING', 'READY_TO_DISPATCH', 'CANCELLED'],
  PREPARING: ['READY_TO_DISPATCH', 'INCIDENT', 'CANCELLED'],
  READY_TO_DISPATCH: ['DISPATCHED', 'INCIDENT', 'CANCELLED'],
  DISPATCHED: ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'INCIDENT', 'RETURNED'],
  IN_TRANSIT: ['OUT_FOR_DELIVERY', 'DELIVERED', 'INCIDENT', 'RETURNED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'INCIDENT', 'RETURNED'],
  INCIDENT: ['READY_TO_DISPATCH', 'DISPATCHED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'RETURNED'],
  DELIVERED: [],
  CANCELLED: [],
  RETURNED: [],
};

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  PENDING_PREPARATION: 'Pendiente de preparación',
  PREPARING: 'En preparación',
  READY_TO_DISPATCH: 'Listo para despachar',
  DISPATCHED: 'Despachado',
  IN_TRANSIT: 'En tránsito',
  OUT_FOR_DELIVERY: 'En distribución',
  DELIVERED: 'Entregado',
  INCIDENT: 'Incidencia',
  CANCELLED: 'Cancelado',
  RETURNED: 'Devuelto',
};

export const SHIPMENT_SOURCE_LABELS: Record<string, string> = {
  MANUAL: 'Gestión manual',
  PROVIDER: 'Actualización del transportista',
  WEBHOOK: 'Webhook del transportista',
};

export const SHIPMENT_STATUSES: ShipmentStatus[] = Object.keys(TRANSITIONS) as ShipmentStatus[];

export function allowedNextShipmentStatuses(current: string): ShipmentStatus[] {
  if (!(current in TRANSITIONS)) {
    return [];
  }
  return [...TRANSITIONS[current as ShipmentStatus]];
}

export function canTransitionShipment(from: string, to: ShipmentStatus): boolean {
  return allowedNextShipmentStatuses(from).includes(to);
}

// Un envío despachado ya no puede volver atrás ni habilitar cancelación o
// vencimiento de reservas. RETURNED también atravesó el despacho.
const DISPATCHED_SHIPMENT_STATUSES = new Set<string>([
  'DISPATCHED',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'RETURNED',
]);

export function isShipmentDispatchedStatus(status: string): boolean {
  return DISPATCHED_SHIPMENT_STATUSES.has(status);
}
