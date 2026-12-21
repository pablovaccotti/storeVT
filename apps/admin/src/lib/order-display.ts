import type { OrderStatus, PaymentStatus } from './resources.js';

export function orderTone(status: OrderStatus): 'amber' | 'blue' | 'green' | 'red' {
  if (status === 'DELIVERED') {
    return 'green';
  }
  if (status === 'CANCELLED' || status === 'REFUNDED') {
    return 'red';
  }
  if (status === 'PENDING') {
    return 'amber';
  }
  return 'blue';
}

export function paymentTone(status: PaymentStatus): 'amber' | 'green' | 'red' {
  if (status === 'APPROVED') {
    return 'green';
  }
  if (status === 'PENDING') {
    return 'amber';
  }
  return 'red';
}

export function fulfillmentLabel(fulfillment: 'pickup' | 'delivery' | null): string {
  if (fulfillment === 'pickup') {
    return 'Retiro en local';
  }
  if (fulfillment === 'delivery') {
    return 'Entrega a domicilio';
  }
  return '—';
}

const SHIPPING_METHOD_LABELS: Record<string, string> = {
  pickup: 'Retiro en local',
  local_delivery: 'Envío local',
  standard_shipping: 'Envío estándar',
};

export function shippingMethodLabel(method: string | null): string {
  return method ? (SHIPPING_METHOD_LABELS[method] ?? method) : '—';
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
};

export function paymentMethodLabel(method: string | null): string {
  return method ? (PAYMENT_METHOD_LABELS[method] ?? method) : '—';
}

const RESERVATION_LABELS: Record<string, string> = {
  NONE: 'Sin reserva',
  ACTIVE: 'Reserva activa',
  EXPIRED: 'Reserva vencida',
  RELEASED: 'Reserva liberada',
  CONSUMED: 'Reserva consumida',
};

export function reservationLabel(status: string): string {
  return RESERVATION_LABELS[status] ?? status;
}

const EVENT_LABELS: Record<string, string> = {
  'order.created': 'Pedido creado',
  'order.cancelled': 'Pedido cancelado',
  'order.expired': 'Pedido vencido',
  'order.status_changed': 'Estado actualizado',
  'payment.transfer_confirmed': 'Transferencia confirmada',
  'payment.transfer_rejected': 'Transferencia rechazada',
  'payment.cash_collected': 'Cobro en efectivo registrado',
};

export function eventLabel(action: string): string {
  return EVENT_LABELS[action] ?? action;
}

export function eventReason(metadata: unknown): string | null {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
    return null;
  }
  return textOf((metadata as Record<string, unknown>)['reason']);
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

// Dirección JSON validada al crear el checkout. El panel no asume la forma:
// arma solo las líneas que existen y descarta valores no textuales.
export function addressLines(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [];
  }
  const record = value as Record<string, unknown>;
  const street = [textOf(record['street']), textOf(record['number'])].filter(Boolean).join(' ');
  const floor = textOf(record['floor']);
  const city = textOf(record['city']);
  const province = textOf(record['province']);
  const postalCode = textOf(record['postalCode']);
  const notes = textOf(record['notes']);
  const lines = [
    [street, floor].filter(Boolean).join(', '),
    [city, province, postalCode].filter(Boolean).join(', '),
    notes,
  ];
  return lines.filter((line): line is string => line !== null && line.length > 0);
}
