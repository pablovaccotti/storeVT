import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderPage } from './OrderPage.js';
import * as api from '../lib/api.js';
import { ApiError } from '../lib/api.js';
import type { OrderView } from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getOrder: vi.fn(),
  cancelOrder: vi.fn(),
}));

const baseOrder: OrderView = {
  order: {
    id: 'o1',
    number: 12,
    status: 'PENDING',
    paymentStatus: 'PENDING',
    currency: 'ARS',
    subtotal: '89000.00',
    shippingTotal: '0.00',
    total: '89000.00',
    contact: null,
    address: null,
    fulfillment: 'pickup',
    shippingMethod: 'pickup',
    paymentMethod: 'cash',
    createdAt: new Date().toISOString(),
  },
  items: [
    {
      productId: 'p1',
      variantId: 'v1',
      productName: 'Tetera',
      variantName: 'Negra',
      sku: 'TE-001',
      unitPrice: '89000.00',
      quantity: 1,
      lineTotal: '89000.00',
    },
  ],
  reservation: {
    status: 'ACTIVE',
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    isActive: true,
  },
  payment: {
    cashEnabled: true,
    transferEnabled: true,
    transferAlias: null,
    transferHolder: null,
    transferInstructions: null,
  },
};

function renderOrder(number = '12') {
  return render(
    <MemoryRouter initialEntries={[`/pedido/${number}`]}>
      <Routes>
        <Route path="/pedido/:number" element={<OrderPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getOrder).mockResolvedValue(structuredClone(baseOrder));
});

describe('OrderPage', () => {
  it('muestra pedido pendiente sin presentarlo como pagado', async () => {
    renderOrder();
    expect(await screen.findByText('Pedido #12')).toBeInTheDocument();
    expect(screen.getByText('Tetera · Negra × 1')).toBeInTheDocument();
    expect(screen.getByText(/todavía no pagado/)).toBeInTheDocument();
    expect(screen.getByText(/Reserva activa/)).toBeInTheDocument();
    expect(
      screen.queryByText(/pagado con éxito|pago confirmado|pago aprobado/i),
    ).not.toBeInTheDocument();
    expect(api.getOrder).toHaveBeenCalledWith('tienda', 12);
  });

  it('muestra los datos para transferir mientras el pago está pendiente', async () => {
    vi.mocked(api.getOrder).mockResolvedValue({
      ...structuredClone(baseOrder),
      order: { ...baseOrder.order, paymentMethod: 'transfer' },
      payment: {
        cashEnabled: true,
        transferEnabled: true,
        transferAlias: 'negocio.alias',
        transferHolder: 'Comercio Demo',
        transferInstructions: 'Enviá el comprobante por WhatsApp.',
      },
    });
    renderOrder();
    const section = await screen.findByRole('region', { name: 'Datos para pagar' });
    expect(section).toHaveTextContent('negocio.alias');
    expect(section).toHaveTextContent('Comercio Demo');
    expect(section).toHaveTextContent('Enviá el comprobante por WhatsApp.');
    expect(screen.getByText(/todavía no pagado/)).toBeInTheDocument();
  });

  it('indica el pago en efectivo pendiente sin inventar cobro', async () => {
    renderOrder();
    const section = await screen.findByRole('region', { name: 'Pago en efectivo' });
    expect(section).toHaveTextContent('Pagás el total en efectivo al recibir el pedido');
    expect(screen.queryByRole('region', { name: 'Datos para pagar' })).not.toBeInTheDocument();
  });

  it('no muestra instrucciones de pago de un pedido cancelado', async () => {
    vi.mocked(api.getOrder).mockResolvedValue({
      ...structuredClone(baseOrder),
      order: { ...baseOrder.order, status: 'CANCELLED' as const },
      reservation: { status: 'RELEASED' as const, expiresAt: null, isActive: false },
    });
    renderOrder();
    expect(await screen.findByText('Pedido #12')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Pago en efectivo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Datos para pagar' })).not.toBeInTheDocument();
  });

  it('muestra reserva vencida sin acciones de pago', async () => {
    vi.mocked(api.getOrder).mockResolvedValue({
      ...structuredClone(baseOrder),
      order: { ...baseOrder.order, status: 'CANCELLED' as const },
      reservation: { status: 'EXPIRED' as const, expiresAt: null, isActive: false },
    });
    renderOrder();
    expect(await screen.findByText('Reserva vencida')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar pedido' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver catálogo' })).toBeInTheDocument();
  });

  it('pedido inexistente o ajeno muestra error sin datos', async () => {
    vi.mocked(api.getOrder).mockRejectedValue(new ApiError(404, 'ORDER_NOT_FOUND', 'No'));
    renderOrder('9999');
    expect(await screen.findByText('Pedido no encontrado.')).toBeInTheDocument();
    expect(screen.queryByText('Tetera · Negra × 1')).not.toBeInTheDocument();
  });

  it('cancela con confirmación y actualiza la vista', async () => {
    const user = userEvent.setup();
    const cancelled = {
      ...structuredClone(baseOrder),
      order: { ...baseOrder.order, status: 'CANCELLED' as const },
      reservation: { status: 'RELEASED' as const, expiresAt: null, isActive: false },
    };
    vi.mocked(api.cancelOrder).mockResolvedValue(cancelled);
    renderOrder();
    await user.click(await screen.findByRole('button', { name: 'Cancelar pedido' }));
    await user.click(await screen.findByRole('button', { name: 'Sí, cancelar pedido' }));
    expect(api.cancelOrder).toHaveBeenCalledWith('tienda', 12);
    expect(await screen.findByText('Cancelado')).toBeInTheDocument();
    expect(api.cancelOrder).toHaveBeenCalledTimes(1);
  });

  it('cancelación no permitida muestra mensaje sin romper la vista', async () => {
    const user = userEvent.setup();
    vi.mocked(api.cancelOrder).mockRejectedValue(new ApiError(422, 'ORDER_NOT_CANCELLABLE', 'No'));
    renderOrder();
    await user.click(await screen.findByRole('button', { name: 'Cancelar pedido' }));
    await user.click(await screen.findByRole('button', { name: 'Sí, cancelar pedido' }));
    expect(await screen.findByText('Este pedido ya no se puede cancelar.')).toBeInTheDocument();
    expect(screen.getByText('Tetera · Negra × 1')).toBeInTheDocument();
  });
});
