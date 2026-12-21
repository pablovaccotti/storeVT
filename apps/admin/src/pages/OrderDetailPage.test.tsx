import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderDetailPage } from './OrderDetailPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { OrderDetail } from '../lib/resources.js';

const { authState } = vi.hoisted(() => ({
  authState: {
    ready: true,
    user: { id: 'u1', email: 'duenio@n.local', name: 'Dueño' },
    tenants: [{ id: 't1', name: 'Negocio', slug: 'negocio', status: 'ACTIVE', role: 'OWNER' }],
    activeTenant: { id: 't1', name: 'Negocio', slug: 'negocio', status: 'ACTIVE', role: 'OWNER' },
    canManage: true,
    login: vi.fn(),
    logout: vi.fn(),
    selectTenant: vi.fn(),
  },
}));

vi.mock('../auth/AuthContext.js', () => ({ useAuth: () => authState }));
vi.mock('../lib/resources.js', async (original) => ({
  ...((await original()) as object),
  getOrder: vi.fn(),
}));

function detail(): OrderDetail {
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
      address: {
        street: 'Calle Falsa',
        number: '123',
        floor: null,
        city: 'Rosario',
        province: 'Santa Fe',
        postalCode: 'S2000',
        notes: null,
      },
      fulfillment: 'delivery',
      shippingMethod: 'local_delivery',
      paymentMethod: 'cash',
      store: { id: 's1', name: 'Tienda Centro', slug: 'tienda-centro' },
      createdAt: '2026-11-18T12:00:00.000Z',
      updatedAt: '2026-11-18T12:05:00.000Z',
    },
    items: [
      {
        id: 'i1',
        productId: 'p1',
        variantId: 'v1',
        productName: 'Cafetera Eléctrica',
        variantName: 'Roja 1L',
        sku: 'CF-1',
        unitPrice: '120000.00',
        quantity: 2,
        lineTotal: '240000.00',
      },
    ],
    events: [
      {
        id: 'e1',
        action: 'order.created',
        metadata: null,
        createdAt: '2026-11-18T12:00:00.000Z',
      },
    ],
    reservation: {
      status: 'ACTIVE',
      expiresAt: '2026-11-18T12:30:00.000Z',
      isActive: true,
    },
    actions: {
      canCancel: false,
      canConfirmTransfer: false,
      canRejectTransfer: false,
      canCollectCash: false,
      statusTransitions: [],
    },
  };
}

function renderPage(path = '/pedidos/o1') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/pedidos/:orderId" element={<OrderDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.canManage = true;
  authState.activeTenant.role = 'OWNER';
});

describe('OrderDetailPage', () => {
  it('muestra el detalle, la dirección, los ítems y la reserva', async () => {
    vi.mocked(api.getOrder).mockResolvedValue(detail());

    renderPage();

    expect(await screen.findByText('Pedido #7')).toBeInTheDocument();
    expect(screen.getByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('Calle Falsa 123')).toBeInTheDocument();
    expect(screen.getByText('Rosario, Santa Fe, S2000')).toBeInTheDocument();
    expect(screen.getByText('Cafetera Eléctrica')).toBeInTheDocument();
    expect(screen.getByText('CF-1')).toBeInTheDocument();
    expect(screen.getByText('Pedido creado')).toBeInTheDocument();
    expect(screen.getByText('Reserva activa')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver historial de este cliente' })).toHaveAttribute(
      'href',
      '/pedidos?search=ana%40mail.com',
    );
    expect(
      screen.getByText('El stock está reservado hasta el vencimiento o la cancelación.'),
    ).toBeInTheDocument();
  });

  it('muestra el error cuando el pedido no existe o no pertenece al tenant', async () => {
    vi.mocked(api.getOrder).mockRejectedValue(
      new ApiError(404, 'NOT_FOUND', 'Recurso no encontrado'),
    );

    renderPage();

    expect(await screen.findByText('Recurso no encontrado')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a pedidos' })).toHaveAttribute(
      'href',
      '/pedidos',
    );
  });

  it('no muestra acciones de escritura a STAFF', async () => {
    authState.canManage = false;
    authState.activeTenant.role = 'STAFF';
    const data = detail();
    data.actions.canCancel = true;
    vi.mocked(api.getOrder).mockResolvedValue(data);

    renderPage();

    expect(await screen.findByText('Pedido #7')).toBeInTheDocument();
    expect(screen.queryByText('Acciones del pedido')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar pedido' })).not.toBeInTheDocument();
  });
});
