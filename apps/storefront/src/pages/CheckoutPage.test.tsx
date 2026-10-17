import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutPage } from './CheckoutPage.js';
import * as api from '../lib/api.js';
import { ApiError } from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getCheckout: vi.fn(),
  startCheckout: vi.fn(),
  advanceCheckout: vi.fn(),
  createOrder: vi.fn(),
}));

const item = {
  variantId: 'v1',
  quantity: 1,
  ok: true,
  reason: null,
  name: 'Tetera · Negra',
  productSlug: 'tetera-electrica',
  variantName: 'Negra',
  sku: 'TE-001',
  image: null,
  price: '89000.00',
  compareAtPrice: null,
  stock: 4,
};

function checkoutView(step: string, contact: Record<string, unknown> | null = null) {
  return {
    session: {
      status: 'ACTIVE',
      currentStep: step,
      contact,
      address: null,
      shippingMethod: null,
      paymentMethod: null,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    },
    cart: {
      cart: { status: 'ACTIVE', currency: 'ARS', lastActivityAt: new Date().toISOString() },
      items: [item],
      subtotal: '89000.00',
      currency: 'ARS',
      okCount: 1,
      totalCount: 1,
    },
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <CheckoutPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getCheckout).mockRejectedValue(new ApiError(404, 'CHECKOUT_NOT_FOUND', 'x'));
  vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('CONTACT'));
});

describe('CheckoutPage', () => {
  it('inicia la compra y muestra el resumen del servidor', async () => {
    renderPage();
    expect(await screen.findByText('Tetera · Negra × 1')).toBeInTheDocument();
    expect(screen.getAllByText(/89\.000/).length).toBeGreaterThanOrEqual(1);
    expect(api.startCheckout).toHaveBeenCalledWith('tienda');
    expect(screen.queryByText(/pago exitoso/i)).not.toBeInTheDocument();
  });

  it('avanza el paso de contacto y conserva el formulario ante errores', async () => {
    const user = userEvent.setup();
    vi.mocked(api.advanceCheckout)
      .mockRejectedValueOnce(new Error('caído'))
      .mockResolvedValueOnce(checkoutView('ADDRESS', { email: 'juan@mail.com' }));
    renderPage();
    await screen.findByLabelText('Correo');
    await user.type(screen.getByLabelText('Nombre y apellido'), 'Juan Pérez');
    await user.type(screen.getByLabelText('Correo'), 'juan@mail.com');
    await user.type(screen.getByLabelText('Teléfono'), '+5491100000000');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    // Error recuperable: el formulario conserva los datos.
    expect(await screen.findByText('caído')).toBeInTheDocument();
    expect(screen.getByLabelText('Correo')).toHaveValue('juan@mail.com');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(await screen.findByLabelText('Calle')).toBeInTheDocument();
    expect(api.advanceCheckout).toHaveBeenLastCalledWith(
      'tienda',
      'CONTACT',
      expect.objectContaining({ email: 'juan@mail.com' }),
    );
  });

  it('advierte productos no disponibles sin confirmar compra', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue({
      ...checkoutView('CONTACT'),
      cart: {
        ...checkoutView('CONTACT').cart,
        items: [{ ...item, ok: false, reason: 'OUT_OF_STOCK' }],
        okCount: 0,
      },
    });
    renderPage();
    expect(await screen.findByText(/ya no están disponibles/)).toBeInTheDocument();
  });

  it('precarga el contacto guardado al reanudar', async () => {
    vi.mocked(api.getCheckout).mockResolvedValue(
      checkoutView('CONTACT', { name: 'Ana Gómez', email: 'ana@mail.com', phone: '1100000000' }),
    );
    renderPage();
    // findByDisplayValue espera a que el efecto de precarga aplique el valor
    // (evita la carrera entre presencia del input y actualización del form).
    expect(await screen.findByDisplayValue('ana@mail.com')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Ana Gómez')).toBeInTheDocument();
    expect(api.startCheckout).not.toHaveBeenCalled();
  });

  it('confirma la compra desde REVIEW y navega al pedido', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.createOrder).mockResolvedValue({
      order: { number: 7 },
    } as unknown as Awaited<ReturnType<typeof api.createOrder>>);
    render(
      <MemoryRouter initialEntries={['/checkout']}>
        <Routes>
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/pedido/:number" element={<p>Pedido confirmado</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('button', { name: 'Confirmar compra' }));
    expect(api.createOrder).toHaveBeenCalledWith('tienda');
    expect(await screen.findByText('Pedido confirmado')).toBeInTheDocument();
  });

  it('el doble clic confirma una sola vez', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.createOrder).mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ order: { number: 8 } }), 50);
        }) as unknown as Promise<Awaited<ReturnType<typeof api.createOrder>>>,
    );
    renderPage();
    const button = await screen.findByRole('button', { name: 'Confirmar compra' });
    await user.click(button);
    await user.click(button);
    await vi.waitFor(() => {
      expect(api.createOrder).toHaveBeenCalledTimes(1);
    });
  });

  it('muestra CART_CHANGED sin perder el resumen', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.createOrder).mockRejectedValue(new ApiError(422, 'CART_CHANGED', 'Cambió'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Confirmar compra' }));
    expect(await screen.findByText(/precios cambiaron desde tu revisión/)).toBeInTheDocument();
    expect(screen.getByText('Tetera · Negra × 1')).toBeInTheDocument();
  });
});
