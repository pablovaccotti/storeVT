import { describe, expect, it } from 'vitest';
import { eventLabel } from './order-display.js';

describe('etiquetas de historial de pedidos', () => {
  it('traduce el cobro en efectivo registrado', () => {
    expect(eventLabel('payment.cash_collected')).toBe('Cobro en efectivo registrado');
  });

  it('mantiene las etiquetas existentes y el código desconocido', () => {
    expect(eventLabel('order.created')).toBe('Pedido creado');
    expect(eventLabel('payment.transfer_confirmed')).toBe('Transferencia confirmada');
    expect(eventLabel('evento.desconocido')).toBe('evento.desconocido');
  });
});
