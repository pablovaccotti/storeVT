import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Layout } from './Layout.js';
import * as api from '../lib/api.js';

vi.mock('../cart/CartContext.js', () => ({
  useCart: () => ({ count: 0 }),
}));

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getStore: vi.fn(),
}));

function storeInfo(overrides: Record<string, unknown> = {}) {
  return {
    store: {
      name: 'Tienda Nordeste',
      slug: 'tienda',
      currency: 'ARS',
      timezone: 'America/Argentina/Buenos_Aires',
      themePreset: 'storevt' as const,
      ...overrides,
    },
  };
}

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<p>Contenido de inicio</p>} />
          <Route path="catalogo" element={<p>Catálogo</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getStore).mockResolvedValue(storeInfo());
});

describe('Layout', () => {
  it('aplica la apariencia controlada de la tienda y actualiza el título', async () => {
    vi.mocked(api.getStore).mockResolvedValue(
      storeInfo({ themePreset: 'amber', name: 'Tienda Ámbar' }),
    );
    const { container } = renderLayout();

    expect(container.querySelector('[data-theme]')).toHaveAttribute('data-theme', 'storevt');
    await waitFor(() =>
      expect(container.querySelector('[data-theme]')).toHaveAttribute('data-theme', 'amber'),
    );
    expect(document.title).toBe('Tienda Ámbar · StoreVT');
    expect(
      await screen.findByText(/Tienda Ámbar · Pequeños electrodomésticos/),
    ).toBeInTheDocument();
  });

  it('cae a la apariencia base ante un valor desconocido o sin conexión', async () => {
    vi.mocked(api.getStore).mockResolvedValueOnce(storeInfo({ themePreset: 'desconocida' }));
    const first = renderLayout();

    await waitFor(() => expect(document.title).toBe('Tienda Nordeste · StoreVT'));
    expect(first.container.querySelector('[data-theme]')).toHaveAttribute('data-theme', 'storevt');
    first.unmount();

    vi.mocked(api.getStore).mockRejectedValueOnce(new Error('sin red'));
    const second = renderLayout();
    expect(
      await screen.findByText(/Precios en ARS\. Checkout online con envío o retiro/),
    ).toBeInTheDocument();
    expect(second.container.querySelector('[data-theme]')).toHaveAttribute('data-theme', 'storevt');
    expect(document.title).toBe('StoreVT');
  });

  it('no anuncia el checkout como próximamente', async () => {
    renderLayout();
    expect(
      await screen.findByText(/Checkout online con envío o retiro en local\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/próximamente/i)).not.toBeInTheDocument();
  });
});
