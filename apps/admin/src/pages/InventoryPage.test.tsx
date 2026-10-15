import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryPage } from './InventoryPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';

const { authState } = vi.hoisted(() => ({
  authState: {
    ready: true,
    user: { id: 'u1', email: 'dueño@n.local', name: 'Dueño' },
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
  listMovements: vi.fn(),
  stockAlerts: vi.fn(),
  inboundStock: vi.fn(),
  outboundStock: vi.fn(),
  adjustStock: vi.fn(),
}));

const variant = { id: 'v1', sku: 'VT-B', name: 'Blanco' };

function mockBaseline() {
  vi.mocked(api.listProducts).mockResolvedValue({
    items: [
      {
        id: 'p1',
        variants: [{ ...variant, price: '1500.00', stock: 10 }],
      },
    ],
    total: 1,
    page: 1,
    pageSize: 20,
  } as never);
  vi.mocked(api.listMovements).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  vi.mocked(api.stockAlerts).mockResolvedValue({ outOfStock: [], lowStock: [] });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <InventoryPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockBaseline();
});

describe('InventoryPage', () => {
  it('registra una entrada y muestra confirmación', async () => {
    const user = userEvent.setup();
    vi.mocked(api.inboundStock).mockResolvedValue({
      movement: { id: 'm1' },
      replayed: false,
    } as never);
    renderPage();
    await user.type(await screen.findByLabelText('SKU de variante'), 'VT-B');
    await user.type(screen.getByLabelText('Cantidad (entrada/salida)'), '5');
    await user.click(screen.getByRole('button', { name: 'Entrada' }));
    expect(await screen.findByText('Entrada de 5 registrada.')).toBeInTheDocument();
    expect(api.inboundStock).toHaveBeenCalledWith('t1', { variantId: 'v1', quantity: 5 });
  });

  it('muestra reintento seguro ante STOCK_CONFLICT', async () => {
    const user = userEvent.setup();
    vi.mocked(api.adjustStock).mockRejectedValue(new ApiError(409, 'STOCK_CONFLICT', 'cambió'));
    renderPage();
    await user.type(await screen.findByLabelText('SKU de variante'), 'VT-B');
    await user.type(screen.getByLabelText('Objetivo (solo ajuste)'), '20');
    await user.type(screen.getByLabelText('Motivo (salida/ajuste)'), 'Conteo');
    await user.click(screen.getByRole('button', { name: 'Ajustar a objetivo' }));
    expect(await screen.findByText(/El stock cambió mientras ajustabas/)).toBeInTheDocument();
  });

  it('lista alertas de sin stock', async () => {
    vi.mocked(api.stockAlerts).mockResolvedValue({
      outOfStock: [
        {
          id: 'v9',
          sku: 'PV-0',
          name: 'Única',
          stock: 0,
          lowStockThreshold: null,
          productId: 'p9',
          productName: 'Pava',
        },
      ],
      lowStock: [],
    });
    renderPage();
    expect(await screen.findByText('PV-0')).toBeInTheDocument();
  });
});
