import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderActionsPanel } from './OrderActionsPanel.js';
import * as api from '../lib/resources.js';
import type { OrderActions, OrderDetail } from '../lib/resources.js';

vi.mock('../lib/resources.js', async (original) => ({
  ...((await original()) as object),
  cancelAdminOrder: vi.fn(),
  changeAdminOrderStatus: vi.fn(),
  collectOrderCash: vi.fn(),
  confirmOrderTransfer: vi.fn(),
  rejectOrderTransfer: vi.fn(),
}));

function detail(actions: Partial<OrderActions> = {}): OrderDetail {
  return {
    order: {
      id: 'o1',
      number: 7,
      status: 'PENDING',
      paymentStatus: 'PENDING',
      currency: 'ARS',
      subtotal: '240000.00',
      shippingTotal: '0.00',
      total: '240000.00',
      contact: { name: 'Ana Gómez', email: 'ana@mail.com', phone: '+5491100000011' },
      address: null,
      fulfillment: 'pickup',
      shippingMethod: 'pickup',
      paymentMethod: 'transfer',
      store: { id: 's1', name: 'Tienda Centro', slug: 'tienda-centro' },
      createdAt: '2026-11-18T12:00:00.000Z',
      updatedAt: '2026-11-18T12:05:00.000Z',
    },
    items: [],
    events: [],
    reservation: { status: 'ACTIVE', expiresAt: null, isActive: true },
    actions: {
      canCancel: false,
      canConfirmTransfer: false,
      canRejectTransfer: false,
      canCollectCash: false,
      statusTransitions: [],
      ...actions,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OrderActionsPanel', () => {
  it('cancela con motivo y confirmación previa', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    const current = detail({ canCancel: true });
    vi.mocked(api.cancelAdminOrder).mockResolvedValue(detail());

    render(<OrderActionsPanel tenantId="t1" detail={current} onUpdated={onUpdated} />);

    const cancelButton = screen.getByRole('button', { name: 'Cancelar pedido' });
    expect(cancelButton).toBeDisabled();

    await user.type(screen.getByLabelText('Motivo de cancelación'), 'Pago no recibido');
    expect(cancelButton).toBeEnabled();
    await user.click(cancelButton);
    expect(
      screen.getByText('¿Confirmás la cancelación? Se liberará el stock reservado.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sí, cancelar' }));

    await waitFor(() =>
      expect(api.cancelAdminOrder).toHaveBeenCalledWith('t1', 'o1', 'Pago no recibido'),
    );
    expect(onUpdated).toHaveBeenCalled();
    expect(await screen.findByText('Pedido cancelado y stock liberado.')).toBeInTheDocument();
  });

  it('ejecuta la transición de estado indicada por el backend', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    vi.mocked(api.changeAdminOrderStatus).mockResolvedValue(detail());

    render(
      <OrderActionsPanel
        tenantId="t1"
        detail={detail({ statusTransitions: ['CONFIRMED'] })}
        onUpdated={onUpdated}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Marcar como Confirmado' }));

    await waitFor(() =>
      expect(api.changeAdminOrderStatus).toHaveBeenCalledWith('t1', 'o1', 'CONFIRMED'),
    );
    expect(onUpdated).toHaveBeenCalled();
    expect(await screen.findByText('Pedido actualizado a Confirmado.')).toBeInTheDocument();
  });

  it('pide confirmación explícita antes de aprobar una transferencia', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    vi.mocked(api.confirmOrderTransfer).mockResolvedValue(detail());

    render(
      <OrderActionsPanel
        tenantId="t1"
        detail={detail({ canConfirmTransfer: true })}
        onUpdated={onUpdated}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Confirmar transferencia' }));
    expect(screen.getByText('¿Confirmás que la transferencia fue acreditada?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sí, confirmar' }));

    await waitFor(() => expect(api.confirmOrderTransfer).toHaveBeenCalledWith('t1', 'o1'));
    expect(onUpdated).toHaveBeenCalled();
    expect(
      await screen.findByText('Transferencia confirmada y pedido confirmado.'),
    ).toBeInTheDocument();
  });

  it('rechaza una transferencia solo con motivo y confirmación', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    vi.mocked(api.rejectOrderTransfer).mockResolvedValue(detail());

    render(
      <OrderActionsPanel
        tenantId="t1"
        detail={detail({ canRejectTransfer: true })}
        onUpdated={onUpdated}
      />,
    );

    const rejectButton = screen.getByRole('button', { name: 'Rechazar transferencia' });
    expect(rejectButton).toBeDisabled();

    await user.type(screen.getByLabelText('Motivo del rechazo'), 'Comprobante inválido');
    await user.click(rejectButton);
    await user.click(screen.getByRole('button', { name: 'Sí, rechazar' }));

    await waitFor(() =>
      expect(api.rejectOrderTransfer).toHaveBeenCalledWith('t1', 'o1', 'Comprobante inválido'),
    );
    expect(onUpdated).toHaveBeenCalled();
    expect(await screen.findByText('Transferencia rechazada.')).toBeInTheDocument();
  });

  it('registra el cobro en efectivo solo tras confirmaci\u00f3n expl\u00edcita', async () => {
    const user = userEvent.setup();
    const onUpdated = vi.fn();
    vi.mocked(api.collectOrderCash).mockResolvedValue(detail());

    render(
      <OrderActionsPanel
        tenantId="t1"
        detail={detail({ canCollectCash: true })}
        onUpdated={onUpdated}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Registrar cobro en efectivo' }));
    expect(screen.getByText('\u00bfConfirm\u00e1s que recibiste el efectivo?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'S\u00ed, registrar cobro' }));

    await waitFor(() => expect(api.collectOrderCash).toHaveBeenCalledWith('t1', 'o1'));
    expect(onUpdated).toHaveBeenCalled();
    expect(await screen.findByText('Cobro en efectivo registrado.')).toBeInTheDocument();
  });
});
