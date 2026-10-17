import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider } from '../cart/CartContext.js';
import { CartPage } from './CartPage.js';
import * as api from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getServerCart: vi.fn(),
  syncServerCart: vi.fn(),
  addServerItem: vi.fn(),
  updateServerItem: vi.fn(),
  removeServerItem: vi.fn(),
  clearServerCart: vi.fn(),
}));

const validatedItem = {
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
};

const emptyView = {
  cart: null,
  items: [],
  subtotal: '0.00',
  currency: 'ARS',
  okCount: 0,
  totalCount: 0,
};

const validatedView = {
  cart: { status: 'ACTIVE', currency: 'ARS', lastActivityAt: new Date().toISOString() },
  items: [validatedItem],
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
  vi.mocked(api.getServerCart).mockResolvedValue(emptyView);
  vi.mocked(api.syncServerCart).mockResolvedValue(validatedView);
});

describe('CartPage', () => {
  it('muestra vacío sin líneas', async () => {
    renderPage();
    expect(await screen.findByText('Tu carrito está vacío')).toBeInTheDocument();
    expect(api.syncServerCart).not.toHaveBeenCalled();
  });

  it('sube la caché local al servidor y muestra el subtotal canónico', async () => {
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'v1', quantity: 2 }]),
    );
    renderPage();
    expect(await screen.findByText('Ventilador · Blanco')).toBeInTheDocument();
    expect(screen.getAllByText(/3\.000/).length).toBeGreaterThanOrEqual(1);
    expect(api.syncServerCart).toHaveBeenCalledWith('tienda', [{ variantId: 'v1', quantity: 2 }]);
  });

  it('adopta el carrito del servidor sin pisarlo con la caché', async () => {
    vi.mocked(api.getServerCart).mockResolvedValue(validatedView);
    localStorage.setItem(
      'storefront:cart:tienda',
      JSON.stringify([{ variantId: 'otra', quantity: 9 }]),
    );
    renderPage();
    expect(await screen.findByText('Ventilador · Blanco')).toBeInTheDocument();
    expect(api.syncServerCart).not.toHaveBeenCalled();
  });

  it('muestra imagen, variante, SKU y enlace al producto', async () => {
    vi.mocked(api.getServerCart).mockResolvedValue(validatedView);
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

  it('cambia cantidades y quita líneas contra el servidor', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getServerCart).mockResolvedValue({
      ...validatedView,
      items: [{ ...validatedItem, quantity: 1 }],
    });
    vi.mocked(api.updateServerItem).mockImplementation(async (_slug, _id, quantity) => ({
      ...validatedView,
      items: [{ ...validatedItem, quantity }],
      subtotal: `${1500 * quantity}.00`,
    }));
    vi.mocked(api.removeServerItem).mockResolvedValue(emptyView);
    renderPage();
    await screen.findByText('Ventilador · Blanco');
    const input = screen.getByLabelText('Cantidad de Ventilador · Blanco');
    await user.dblClick(input);
    await user.keyboard('3');
    expect(api.updateServerItem).toHaveBeenLastCalledWith('tienda', 'v1', 3);
    await user.click(screen.getByRole('button', { name: 'Quitar' }));
    expect(api.removeServerItem).toHaveBeenCalledWith('tienda', 'v1');
    expect(await screen.findByText('Tu carrito está vacío')).toBeInTheDocument();
  });

  it('marca inválidos y permite quitarlos del servidor', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getServerCart).mockResolvedValue({
      cart: { status: 'ACTIVE', currency: 'ARS', lastActivityAt: new Date().toISOString() },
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
    vi.mocked(api.syncServerCart).mockResolvedValue(emptyView);
    renderPage();
    expect(await screen.findByText('Sin stock')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Quitar no disponibles' }));
    expect(api.syncServerCart).toHaveBeenCalledWith('tienda', []);
    expect(await screen.findByText('Tu carrito está vacío')).toBeInTheDocument();
  });

  it('muestra error de API con reintento', async () => {
    vi.mocked(api.getServerCart).mockRejectedValue(new Error('caído'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('caído');
  });
});
