import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductsPage } from './ProductsPage.js';
import * as api from '../lib/resources.js';
import type { Product } from '../lib/resources.js';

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
  listCategories: vi.fn(),
  updateProduct: vi.fn(),
  deleteProduct: vi.fn(),
}));

const product: Product = {
  id: 'p1',
  tenantId: 't1',
  name: 'Ventilador Turbo',
  slug: 'ventilador-turbo',
  description: null,
  brand: 'Nacional',
  status: 'DRAFT',
  currency: 'ARS',
  minPrice: '1500.00',
  variants: [
    {
      id: 'v1',
      productId: 'p1',
      name: 'Blanco',
      sku: 'VT-B',
      price: '1500.00',
      compareAtPrice: null,
      stock: 10,
      lowStockThreshold: null,
      attributes: null,
      position: 0,
      isActive: true,
    },
  ],
  images: [],
  categories: [],
};

function renderPage() {
  return render(
    <MemoryRouter>
      <ProductsPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.canManage = true;
  vi.mocked(api.listCategories).mockResolvedValue({ categories: [] });
});

describe('ProductsPage', () => {
  it('lista productos con precio y estado', async () => {
    vi.mocked(api.listProducts).mockResolvedValue({
      items: [product],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    renderPage();
    expect(await screen.findByText('Ventilador Turbo')).toBeInTheDocument();
    expect(screen.getByText(/1\.500/)).toBeInTheDocument();
    expect(screen.getAllByText('Borrador').length).toBeGreaterThanOrEqual(1);
  });

  it('muestra estado vacío sin productos', async () => {
    vi.mocked(api.listProducts).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    renderPage();
    expect(await screen.findByText('Sin productos')).toBeInTheDocument();
  });

  it('muestra error con reintento ante fallo de API', async () => {
    vi.mocked(api.listProducts).mockRejectedValue(new Error('caído'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar');
    vi.mocked(api.listProducts).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reintentar' }));
    await waitFor(() => expect(screen.getByText('Sin productos')).toBeInTheDocument());
  });

  it('oculta crear y publicar sin permisos de gestión', async () => {
    authState.canManage = false;
    vi.mocked(api.listProducts).mockResolvedValue({
      items: [product],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    renderPage();
    await screen.findByText('Ventilador Turbo');
    expect(screen.queryByText('Crear producto')).not.toBeInTheDocument();
    expect(screen.queryByText('Publicar')).not.toBeInTheDocument();
  });
});
