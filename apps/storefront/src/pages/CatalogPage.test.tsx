import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider } from '../cart/CartContext.js';
import { CatalogPage } from './CatalogPage.js';
import * as api from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  listCategories: vi.fn(),
  listProducts: vi.fn(),
}));

const product = {
  id: 'p1',
  slug: 'ventilador-turbo',
  name: 'Ventilador Turbo',
  description: null,
  brand: 'Nacional',
  currency: 'ARS',
  minPrice: '1500.00',
  images: [],
  variants: [],
  categories: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCategories).mockResolvedValue({ categories: [] });
});

function renderPage(path = '/catalogo') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CartProvider>
        <CatalogPage />
      </CartProvider>
    </MemoryRouter>,
  );
}

describe('CatalogPage', () => {
  it('muestra productos con precio', async () => {
    vi.mocked(api.listProducts).mockResolvedValue({
      items: [product],
      total: 1,
      page: 1,
      pageSize: 12,
    });
    renderPage();
    expect(await screen.findByText('Ventilador Turbo')).toBeInTheDocument();
    expect(screen.getByText(/1\.500/)).toBeInTheDocument();
  });

  it('muestra vacío sin resultados', async () => {
    vi.mocked(api.listProducts).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 12 });
    renderPage();
    expect(await screen.findByText('Sin resultados')).toBeInTheDocument();
  });

  it('muestra error con reintento', async () => {
    vi.mocked(api.listProducts).mockRejectedValue(new Error('caído'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el catálogo');
  });

  it('filtra por categoría desde la URL', async () => {
    vi.mocked(api.listCategories).mockResolvedValue({
      categories: [{ id: 'c1', name: 'Clima', slug: 'clima', parentId: null, position: 0 }],
    });
    vi.mocked(api.listProducts).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 12 });
    renderPage('/catalogo?categoria=clima');
    await screen.findByText('Sin resultados');
    expect(api.listProducts).toHaveBeenCalledWith(
      'tienda',
      expect.objectContaining({ category: 'clima' }),
    );
  });

  it('pagina resultados', async () => {
    const user = (await import('@testing-library/user-event')).userEvent.setup();
    vi.mocked(api.listProducts).mockResolvedValue({
      items: [product],
      total: 25,
      page: 1,
      pageSize: 12,
    });
    renderPage();
    await screen.findByText('Ventilador Turbo');
    await user.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(api.listProducts).toHaveBeenLastCalledWith(
      'tienda',
      expect.objectContaining({ page: 2 }),
    );
  });
});
