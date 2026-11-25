import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from './DashboardPage.js';
import * as api from '../lib/resources.js';
import type { AdminOrderSummary, OrderListItem } from '../lib/resources.js';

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
  listProducts: vi.fn(),
  stockAlerts: vi.fn(),
  getOrderSummary: vi.fn(),
  listImports: vi.fn(),
  listMovements: vi.fn(),
}));

function order(overrides: Partial<OrderListItem> = {}): OrderListItem {
  return {
    id: 'o1',
    number: 7,
    status: 'PENDING',
    paymentStatus: 'PENDING',
    currency: 'ARS',
    subtotal: '240000.00',
    shippingTotal: '0.00',
    total: '240000.00',
    contact: { name: 'Ana Gómez', email: 'ana@mail.com', phone: '+5491100000011' },
    fulfillment: 'pickup',
    shippingMethod: 'pickup',
    paymentMethod: 'cash',
    store: { id: 's1', name: 'Tienda Centro', slug: 'tienda-centro' },
    itemCount: 1,
    createdAt: '2026-11-18T12:00:00.000Z',
    ...overrides,
  };
}

function summary(overrides: Partial<AdminOrderSummary> = {}): AdminOrderSummary {
  return {
    counts: {
      total: 12,
      pending: 3,
      confirmed: 2,
      preparing: 1,
      shipped: 1,
      delivered: 4,
      cancelled: 1,
      refunded: 0,
    },
    payments: {
      total: 12,
      pending: 5,
      approved: 6,
      rejected: 1,
      cancelled: 0,
      refunded: 0,
    },
    latest: [order()],
    ...overrides,
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listProducts).mockImplementation((_tenantId, filters) =>
    Promise.resolve({
      items: [],
      total: filters?.status === 'PUBLISHED' ? 4 : 10,
      page: 1,
      pageSize: 1,
    }),
  );
  vi.mocked(api.stockAlerts).mockResolvedValue({ outOfStock: [], lowStock: [] });
  vi.mocked(api.getOrderSummary).mockResolvedValue(summary());
  vi.mocked(api.listImports).mockResolvedValue({ imports: [] });
  vi.mocked(api.listMovements).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 5,
  });
});

describe('DashboardPage', () => {
  it('muestra los conteos reales de pedidos y los últimos pedidos', async () => {
    renderPage();

    expect(await screen.findByText('Resumen del comercio')).toBeInTheDocument();
    expect(screen.getByText('Pedidos totales').previousSibling).toHaveTextContent('12');
    expect(screen.getByText('Pedidos pendientes').previousSibling).toHaveTextContent('3');
    expect(screen.getByText('Pagos aprobados').previousSibling).toHaveTextContent('6');
    expect(screen.getByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('Pendiente')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '#7' })).toHaveAttribute('href', '/pedidos/o1');
    expect(screen.getByRole('link', { name: /Pedidos pendientes/ })).toHaveAttribute(
      'href',
      '/pedidos?status=PENDING',
    );
    expect(screen.getByRole('link', { name: /Pagos pendientes/ })).toHaveAttribute(
      'href',
      '/pedidos?paymentStatus=PENDING',
    );
    expect(screen.queryByText(/Ventas del día/)).not.toBeInTheDocument();
  });

  it('muestra un estado vacío cuando todavía no hay pedidos', async () => {
    vi.mocked(api.getOrderSummary).mockResolvedValue(
      summary({
        counts: {
          total: 0,
          pending: 0,
          confirmed: 0,
          preparing: 0,
          shipped: 0,
          delivered: 0,
          cancelled: 0,
          refunded: 0,
        },
        payments: {
          total: 0,
          pending: 0,
          approved: 0,
          rejected: 0,
          cancelled: 0,
          refunded: 0,
        },
        latest: [],
      }),
    );

    renderPage();

    expect(await screen.findByText('Sin pedidos todavía')).toBeInTheDocument();
  });
});
