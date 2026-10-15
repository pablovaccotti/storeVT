import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider } from '../cart/CartContext.js';
import { ProductDetailPage } from './ProductDetailPage.js';
import * as api from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getProduct: vi.fn(),
}));

const product = {
  id: 'p1',
  slug: 'ventilador-turbo',
  name: 'Ventilador Turbo',
  description: 'Ventilador de pie',
  brand: 'Nacional',
  currency: 'ARS',
  minPrice: '1500.00',
  images: [],
  variants: [
    {
      id: 'v1',
      name: 'Blanco 110V',
      price: '1500.00',
      compareAtPrice: '1800.00',
      stock: 10,
      available: true,
      attributes: { voltaje: '110' },
      position: 0,
    },
    {
      id: 'v2',
      name: 'Negro 220V',
      price: '1600.00',
      compareAtPrice: null,
      stock: 0,
      available: false,
      attributes: null,
      position: 1,
    },
  ],
  categories: [{ id: 'c1', name: 'Clima', slug: 'clima' }],
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/producto/ventilador-turbo']}>
      <CartProvider>
        <Routes>
          <Route path="/producto/:productSlug" element={<ProductDetailPage />} />
        </Routes>
      </CartProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe('ProductDetailPage', () => {
  it('muestra precio de la variante y anterior si corresponde', async () => {
    vi.mocked(api.getProduct).mockResolvedValue({ product });
    renderPage();
    expect(await screen.findByText('Ventilador Turbo')).toBeInTheDocument();
    expect(screen.getByText(/1\.500/)).toBeInTheDocument();
    expect(screen.getByText(/1\.800/)).toBeInTheDocument();
  });

  it('cambia el precio al elegir variante', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getProduct).mockResolvedValue({ product });
    renderPage();
    await screen.findByText('Ventilador Turbo');
    await user.selectOptions(screen.getByLabelText('Variante'), 'v1');
    expect(screen.getByText(/1\.500/)).toBeInTheDocument();
  });

  it('no permite elegir variantes sin stock', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getProduct).mockResolvedValue({ product });
    renderPage();
    await screen.findByText('Ventilador Turbo');
    const option = screen.getByRole('option', { name: 'Negro 220V (sin stock)' });
    expect(option).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Variante'), 'v1');
    expect(screen.getByRole('button', { name: 'Agregar al carrito' })).toBeEnabled();
  });

  it('deshabilita agregar cuando la única variante no está disponible', async () => {
    vi.mocked(api.getProduct).mockResolvedValue({
      product: { ...product, variants: [product.variants[1]] },
    });
    renderPage();
    await screen.findByText('Ventilador Turbo');
    expect(screen.getByRole('button', { name: 'Agregar al carrito' })).toBeDisabled();
    expect(screen.getByText('Sin stock')).toBeInTheDocument();
  });

  it('informa producto no publicado', async () => {
    const { ApiError } = await import('../lib/api.js');
    vi.mocked(api.getProduct).mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'No'));
    renderPage();
    expect(await screen.findByText('Producto no disponible')).toBeInTheDocument();
  });
});
