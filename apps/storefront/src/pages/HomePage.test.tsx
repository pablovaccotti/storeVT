import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider } from '../cart/CartContext.js';
import { HomePage } from './HomePage.js';
import * as api from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  listCategories: vi.fn(),
  listProducts: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCategories).mockResolvedValue({
    categories: [{ id: 'c1', name: 'Clima', slug: 'clima', parentId: null, position: 0 }],
  });
  vi.mocked(api.listProducts).mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 8 });
});

describe('HomePage', () => {
  function makeProduct(id: string, name: string) {
    return {
      id,
      slug: `prod-${id}`,
      name,
      description: `Descripción de ${name}`,
      brand: null,
      currency: 'ARS',
      minPrice: '1500.00',
      images: [],
      variants: [
        {
          id: `v-${id}`,
          name: 'Única',
          price: '1500.00',
          compareAtPrice: null,
          stock: 5,
          available: true,
          attributes: null,
          position: 0,
        },
      ],
      categories: [],
    };
  }

  function renderHome() {
    return render(
      <MemoryRouter>
        <CartProvider>
          <HomePage />
        </CartProvider>
      </MemoryRouter>,
    );
  }

  it('muestra categorías y estado vacío', async () => {
    renderHome();
    expect(await screen.findByText('Clima')).toBeInTheDocument();
    expect(screen.getByText('Todavía no hay productos publicados')).toBeInTheDocument();
    expect(screen.getByText('Todavía no hay productos destacados.')).toBeInTheDocument();
  });

  it('muestra error con reintento', async () => {
    vi.mocked(api.listProducts).mockRejectedValue(new Error('caído'));
    renderHome();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la tienda');
  });

  it('presenta carrusel con productos reales y enlaces válidos', async () => {
    vi.mocked(api.listProducts).mockResolvedValue({
      items: [makeProduct('a', 'Ventilador Turbo')],
      total: 1,
      page: 1,
      pageSize: 8,
    });
    renderHome();
    const carousel = await screen.findByRole('region', {
      name: 'Carrusel de productos destacados',
    });
    const { within } = await import('@testing-library/react');
    expect(within(carousel).getByRole('heading', { name: 'Ventilador Turbo' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver producto' })).toHaveAttribute(
      'href',
      '/producto/prod-a',
    );
    const bentoLink = screen.getByRole('link', { name: /Clima/ });
    expect(bentoLink).toHaveAttribute('href', '/catalogo?categoria=clima');
  });

  it('mantiene beneficios sin afirmaciones comerciales', async () => {
    renderHome();
    expect(await screen.findByText('Precios en pesos')).toBeInTheDocument();
    expect(screen.queryByText(/envío gratis/i)).not.toBeInTheDocument();
  });
});
