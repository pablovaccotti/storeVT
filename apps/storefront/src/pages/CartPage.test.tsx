import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider } from '../cart/CartContext.js';
import { CartPage } from './CartPage.js';
import * as api from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  validateCart: vi.fn(),
}));

const validated = {
  items: [
    {
      variantId: 'v1',
      quantity: 2,
      ok: true,
      reason: null,
      name: 'Ventilador · Blanco',
      productSlug: 'ventilador-turbo',
      variantName: 'Blanco',
      sku: 'VT-B-001',
      image: { path: 'uploads/t/foto.jpg', alt: 'Foto' },
      price: '1500.00',
      compareAtPrice: null,
      stock: 10,
    },
  ],
  subtotal: '3000.00',
  currency: 'ARS',
  okCount: 1,
  totalCount: 1,
};

function renderPage() {
  return render(
    <MemoryRouter>
      <CartProvider>
        <CartPage />
      </CartProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api.validateCart).mockResolvedValue(validated);
});

describe('CartPage', () => {
  it('muestra vacío sin líneas', async () => {
    renderPage();
    expect(await screen.findByText('Tu carrito está vacío')).toBeInTheDocument();
  });

  it('persiste líneas y muestra subtotal validado', async () => {
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'v1', quantity: 2 }]),
    );
    renderPage();
    expect(await screen.findByText('Ventilador · Blanco')).toBeInTheDocument();
    expect(screen.getAllByText(/3\.000/).length).toBeGreaterThanOrEqual(1);
    expect(api.validateCart).toHaveBeenCalledWith('tienda', [{ variantId: 'v1', quantity: 2 }]);
  });

  it('muestra imagen, variante, SKU y enlace al producto', async () => {
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'v1', quantity: 2 }]),
    );
    renderPage();
    const img = await screen.findByAltText('Foto');
    expect(img.getAttribute('src')).toBe('/uploads/t/foto.jpg');
    expect(screen.getByText(/Variante:/)).toHaveTextContent('Blanco');
    expect(screen.getByText(/SKU VT-B-001/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ventilador · Blanco' })).toHaveAttribute(
      'href',
      '/producto/ventilador-turbo',
    );
  });

  it('cambia cantidades y quita líneas', async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'v1', quantity: 1 }]),
    );
    renderPage();
    await screen.findByText('Ventilador · Blanco');
    const input = screen.getByLabelText('Cantidad de Ventilador · Blanco');
    await user.dblClick(input);
    await user.keyboard('3');
    expect(api.validateCart).toHaveBeenLastCalledWith('tienda', [{ variantId: 'v1', quantity: 3 }]);
    await user.click(screen.getByRole('button', { name: 'Quitar' }));
    expect(await screen.findByText('Tu carrito está vacío')).toBeInTheDocument();
  });

  it('marca inválidos y permite quitarlos', async () => {
    const user = userEvent.setup();
    vi.mocked(api.validateCart).mockResolvedValue({
      items: [
        {
          variantId: 'v9',
          quantity: 1,
          ok: false,
          reason: 'OUT_OF_STOCK',
          name: 'Pava · Única',
          productSlug: 'pava-electrica',
          variantName: 'Única',
          sku: 'PV-001',
          image: null,
          price: '900.00',
          compareAtPrice: null,
          stock: 0,
        },
      ],
      subtotal: '0.00',
      currency: 'ARS',
      okCount: 0,
      totalCount: 1,
    });
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'v9', quantity: 1 }]),
    );
    renderPage();
    expect(await screen.findByText('Sin stock')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Quitar no disponibles' }));
    expect(await screen.findByText('Tu carrito está vacío')).toBeInTheDocument();
  });

  it('muestra error de API con reintento', async () => {
    vi.mocked(api.validateCart).mockRejectedValue(new Error('caído'));
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'v1', quantity: 1 }]),
    );
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('caído');
  });
});
