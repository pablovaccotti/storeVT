import { StrictMode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CartProvider } from '../cart/CartContext.js';
import { RecoveryPage } from './RecoveryPage.js';
import * as api from '../lib/api.js';
import { STORE_SLUG } from '../lib/config.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getServerCart: vi.fn(),
  recoverCart: vi.fn(),
}));

const TOKEN = 'a'.repeat(64);

const emptyView = {
  cart: null,
  items: [],
  subtotal: '0.00',
  currency: 'ARS',
  okCount: 0,
  totalCount: 0,
};

function renderPage(strict = false) {
  const page = (
    <MemoryRouter initialEntries={['/recuperar']}>
      <CartProvider>
        <Routes>
          <Route path="/recuperar" element={<RecoveryPage />} />
          <Route path="/carrito" element={<p>carrito destino</p>} />
          <Route path="/catalogo" element={<p>catalogo destino</p>} />
        </Routes>
      </CartProvider>
    </MemoryRouter>
  );
  return render(
    strict ? <StrictMode>{page}</StrictMode> : page,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  window.history.replaceState(null, '', '/recuperar');
  vi.mocked(api.getServerCart).mockResolvedValue(emptyView);
});

describe('RecoveryPage', () => {
  it('muestra un error si el enlace no trae token', async () => {
    renderPage();

    expect(await screen.findByText(/no incluye un código válido/i)).toBeInTheDocument();
    expect(api.recoverCart).not.toHaveBeenCalled();
  });

  it('envía el token del fragmento y navega al carrito', async () => {
    window.history.replaceState(null, '', `/recuperar#${TOKEN}`);
    vi.mocked(api.recoverCart).mockResolvedValue({
      recovered: true,
      authRequired: false,
      ...emptyView,
    });

    renderPage();

    await waitFor(() => expect(api.recoverCart).toHaveBeenCalledWith(STORE_SLUG, TOKEN));
    expect(await screen.findByText('carrito destino')).toBeInTheDocument();
  });

  it('StrictMode no duplica el consumo del token', async () => {
    window.history.replaceState(null, '', `/recuperar#${TOKEN}`);
    vi.mocked(api.recoverCart).mockResolvedValue({
      recovered: true,
      authRequired: false,
      ...emptyView,
    });

    renderPage(true);

    await waitFor(() => expect(api.recoverCart).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('carrito destino')).toBeInTheDocument();
  });

  it('navega al carrito aunque falle la relectura local', async () => {
    window.history.replaceState(null, '', `/recuperar#${TOKEN}`);
    vi.mocked(api.recoverCart).mockResolvedValue({
      recovered: true,
      authRequired: false,
      ...emptyView,
    });
    vi.mocked(api.getServerCart).mockRejectedValue(new Error('sin red'));

    renderPage();

    await waitFor(() => expect(api.recoverCart).toHaveBeenCalledWith(STORE_SLUG, TOKEN));
    expect(await screen.findByText('carrito destino')).toBeInTheDocument();
    expect(screen.queryByText(/No pudimos recuperar el carrito/)).not.toBeInTheDocument();
  });

  it('informa cuando el carrito pertenece a una cuenta', async () => {
    window.history.replaceState(null, '', `/recuperar#${TOKEN}`);
    vi.mocked(api.recoverCart).mockResolvedValue({
      recovered: false,
      authRequired: true,
      cart: null,
    });

    renderPage();

    expect(await screen.findByText(/asociado a una cuenta/i)).toBeInTheDocument();
  });

  it('muestra el mensaje de enlace vencido', async () => {
    window.history.replaceState(null, '', `/recuperar#${TOKEN}`);
    vi.mocked(api.recoverCart).mockRejectedValue(
      new api.ApiError(410, 'RECOVERY_EXPIRED', 'El enlace venció'),
    );

    renderPage();

    expect(await screen.findByText(/el enlace venció/i)).toBeInTheDocument();
  });
});
