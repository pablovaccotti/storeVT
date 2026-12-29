import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutPage } from './CheckoutPage.js';
import * as api from '../lib/api.js';
import { ApiError, type CheckoutView } from '../lib/api.js';

vi.mock('../lib/api.js', async (original) => ({
  ...((await original()) as object),
  getCheckout: vi.fn(),
  getShippingGeography: vi.fn(),
  startCheckout: vi.fn(),
  advanceCheckout: vi.fn(),
  createOrder: vi.fn(),
  requestCheckoutManualQuote: vi.fn(),
  resolveCheckoutManualQuote: vi.fn(),
  acceptCheckoutManualQuote: vi.fn(),
}));

const geography: api.GeorefCatalog = {
  version: 'georef-2026-12-25',
  source: 'Georef API v2.0',
  consultedAt: '2026-12-25',
  provinces: [
    {
      id: '06',
      name: 'Buenos Aires',
      municipalities: [
        {
          id: '060434',
          name: 'Lanús',
          localities: [{ id: '0643401003', name: 'Lanús Oeste', zone: 'ZONA_1' }],
        },
        {
          id: '060343',
          name: 'General Paz',
          localities: [{ id: '06343020', name: 'Loma Verde', zone: 'ZONA_4' }],
        },
      ],
    },
    {
      id: '02',
      name: 'Ciudad Autónoma de Buenos Aires',
      municipalities: [],
      localities: [{ id: '0208401002', name: 'Saavedra', zone: 'ZONA_3' }],
    },
  ],
};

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

function checkoutView(step: string, contact: Record<string, unknown> | null = null): CheckoutView {
  const reviewed = step === 'REVIEW';
  const hasDelivery = step !== 'CONTACT';
  return {
    session: {
      status: 'ACTIVE',
      currentStep: step,
      fulfillment: hasDelivery ? 'delivery' : null,
      contact,
      address: null,
      shippingMethod: reviewed ? 'local_delivery' : null,
      paymentMethod: reviewed ? 'cash' : null,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      review: reviewed
        ? {
            subtotal: '89000.00',
            shippingTotal: '5000.00',
            shippingMethod: 'local_delivery',
            total: '94000.00',
          }
        : {
            subtotal: null,
            shippingTotal: null,
            shippingMethod: null,
            total: null,
          },
    },
    cart: {
      cart: { status: 'ACTIVE', currency: 'ARS', lastActivityAt: new Date().toISOString() },
      items: [item],
      subtotal: '89000.00',
      currency: 'ARS',
      okCount: 1,
      totalCount: 1,
    },
    shipping: {
      fulfillment: hasDelivery ? 'delivery' : null,
      coverage: hasDelivery ? 'COVERED' : 'ADDRESS_REQUIRED',
      methods: hasDelivery
        ? [
            {
              method: 'local_delivery',
              label: 'Entrega local',
              total: '5000.00',
              baseTotal: '5000.00',
              freeShippingApplied: false,
              zoneId: 'zone-1',
            },
            {
              method: 'standard_shipping',
              label: 'Envío estándar',
              total: '10000.00',
              baseTotal: '10000.00',
              freeShippingApplied: false,
              zoneId: 'zone-1',
            },
          ]
        : [],
      pickup: {
        address: 'Molinedo 2502, Lanús Oeste',
        hours: 'Lunes a sábado, de 10:00 a 17:00',
        coordinationNote: 'Coordinamos la entrega por teléfono antes de despachar.',
      },
      freeShipping: { enabled: false, threshold: null, applied: false },
    },
    payment: {
      cashEnabled: true,
      transferEnabled: true,
      transferAlias: null,
      transferHolder: null,
      transferInstructions: null,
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
  window.history.replaceState(null, '', '/');
  vi.mocked(api.getCheckout).mockRejectedValue(new ApiError(404, 'CHECKOUT_NOT_FOUND', 'x'));
  vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('CONTACT'));
  vi.mocked(api.getShippingGeography).mockResolvedValue(geography);
  vi.mocked(api.resolveCheckoutManualQuote).mockRejectedValue(
    new ApiError(404, 'MANUAL_QUOTE_NOT_FOUND', 'x'),
  );
});

function manualShippingView(): CheckoutView {
  const view = checkoutView('SHIPPING');
  view.shipping = {
    ...view.shipping!,
    coverage: 'MANUAL_QUOTE_REQUIRED',
    methods: [],
    manualQuote: {
      reason: 'ZONE_4_MANUAL_QUOTE',
      distanceMeters: null,
      whatsappUrl: 'https://wa.me/5491100000000',
      contactEmail: null,
      message: 'Tu dirección está en Zona 4 (interior de Buenos Aires).',
    },
  };
  return view;
}

describe('CheckoutPage', () => {
  it('inicia la compra y muestra el resumen del servidor', async () => {
    renderPage();
    expect(await screen.findByText('Tetera · Negra × 1')).toBeInTheDocument();
    expect(screen.getAllByText(/89\.000/).length).toBeGreaterThanOrEqual(1);
    expect(api.startCheckout).toHaveBeenCalledWith('tienda');
    expect(screen.queryByText(/pago exitoso/i)).not.toBeInTheDocument();
  });

  it('envía el consentimiento de recuperación solo si se marca', async () => {
    const user = userEvent.setup();
    vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('ADDRESS'));
    renderPage();
    await screen.findByLabelText('Correo');
    await user.click(screen.getByRole('checkbox', { name: /recordatorio/i }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(api.advanceCheckout).toHaveBeenLastCalledWith(
      'tienda',
      'CONTACT',
      expect.objectContaining({ recoveryOptIn: true }),
    );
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

  it('oculta el efectivo deshabilitado y muestra los datos para transferir', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue({
      ...checkoutView('PAYMENT'),
      payment: {
        cashEnabled: false,
        transferEnabled: true,
        transferAlias: 'negocio.alias',
        transferHolder: 'Comercio Demo',
        transferInstructions: 'Enviá el comprobante por WhatsApp.',
      },
    });
    vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('REVIEW'));
    renderPage();

    const select = await screen.findByRole('combobox', { name: 'Método de pago' });
    expect(select).toHaveValue('transfer');
    expect(screen.queryByRole('option', { name: 'Efectivo al retirar' })).not.toBeInTheDocument();
    expect(screen.getAllByText('negocio.alias').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Comercio Demo').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Enviá el comprobante por WhatsApp.').length).toBeGreaterThanOrEqual(
      1,
    );
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(api.advanceCheckout).toHaveBeenCalledWith('tienda', 'PAYMENT', { method: 'transfer' });
  });

  it('bloquea el pago si la tienda no tiene métodos habilitados', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue({
      ...checkoutView('PAYMENT'),
      payment: {
        cashEnabled: false,
        transferEnabled: false,
        transferAlias: null,
        transferHolder: null,
        transferInstructions: null,
      },
    });
    renderPage();
    expect(
      await screen.findByText('La tienda no tiene métodos de pago habilitados en este momento.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Método de pago' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('muestra el método y los datos de transferencia al revisar', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue({
      ...checkoutView('REVIEW'),
      session: { ...checkoutView('REVIEW').session, paymentMethod: 'transfer' },
      payment: {
        cashEnabled: true,
        transferEnabled: true,
        transferAlias: 'negocio.alias',
        transferHolder: 'Comercio Demo',
        transferInstructions: 'Enviá el comprobante.',
      },
    });
    renderPage();
    expect(await screen.findByText('Transferencia bancaria')).toBeInTheDocument();
    expect(screen.getByText('negocio.alias')).toBeInTheDocument();
    expect(screen.getByText('Comercio Demo')).toBeInTheDocument();
    expect(screen.getByText('Enviá el comprobante.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pagar ahora' })).not.toBeInTheDocument();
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

  it('muestra los totales revisados y no confirma sin tarifa de envío', async () => {
    vi.mocked(api.startCheckout).mockResolvedValue({
      ...checkoutView('REVIEW'),
      session: {
        ...checkoutView('REVIEW').session,
        review: {
          subtotal: '89000.00',
          shippingTotal: null,
          shippingMethod: 'local_delivery',
          total: null,
        },
      },
    });
    renderPage();
    expect(await screen.findByLabelText('Totales revisados')).toBeInTheDocument();
    expect(screen.getAllByText(/A confirmar/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeDisabled();
  });

  it('bloquea la confirmación ante SHIPPING_CHANGED hasta verificar el resumen', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.createOrder)
      .mockRejectedValueOnce(new ApiError(422, 'SHIPPING_CHANGED', 'Cambió el envío'))
      .mockResolvedValueOnce({
        order: { number: 9 },
      } as unknown as Awaited<ReturnType<typeof api.createOrder>>);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Confirmar compra' }));
    expect(await screen.findByText(/tarifa o el método de envío cambió/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Verificar resumen' }));
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeEnabled();
    });
    await user.click(screen.getByRole('button', { name: 'Confirmar compra' }));
    expect(api.createOrder).toHaveBeenCalledTimes(2);
  });

  it('un fallo al reverificar no desbloquea la confirmación', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.createOrder).mockRejectedValue(
      new ApiError(422, 'SHIPPING_CHANGED', 'Cambió el envío'),
    );
    vi.mocked(api.advanceCheckout).mockRejectedValue(
      new ApiError(422, 'CART_CHANGED', 'Cambió el carrito'),
    );
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Confirmar compra' }));
    expect(await screen.findByText(/tarifa o el método de envío cambió/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Verificar resumen' }));
    expect(await screen.findByText(/precios cambiaron desde tu revisión/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeDisabled();
  });

  it('ofrece volver a entrega o elegir retiro si no hay tarifas de envío', async () => {
    const user = userEvent.setup();
    const blocked = checkoutView('SHIPPING');
    blocked.session.address = {
      street: 'Av. Siempre Viva',
      number: '742',
      city: 'CABA',
      province: 'Buenos Aires',
      postalCode: 'C1414',
    };
    blocked.shipping = {
      ...blocked.shipping!,
      coverage: 'NOT_COVERED',
      methods: [],
    };
    vi.mocked(api.startCheckout).mockResolvedValue(blocked);
    vi.mocked(api.advanceCheckout).mockResolvedValue({
      ...checkoutView('ADDRESS'),
      session: { ...checkoutView('ADDRESS').session, fulfillment: 'pickup' },
    });

    renderPage();
    expect(await screen.findByRole('button', { name: 'Volver a entrega' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Elegir retiro en local' }));
    expect(api.advanceCheckout).toHaveBeenCalledWith('tienda', 'ADDRESS', {
      fulfillment: 'pickup',
    });
    expect(await screen.findByLabelText('Forma de entrega')).toHaveValue('pickup');
  });

  it.each([
    ['SHIPPING_UNAVAILABLE', 'Revisar entrega', /No hay una tarifa de envío confirmada/],
    [
      'SHIPPING_NOT_COVERED',
      'Cambiar dirección o retirar',
      /no está dentro de una zona de entrega habilitada/,
    ],
    ['SHIPPING_ADDRESS_REQUIRED', 'Completar dirección', /Completá la dirección/],
  ])(
    'bloquea la confirmación ante %s y permite corregir la entrega',
    async (code, actionLabel, message) => {
      const user = userEvent.setup();
      vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
      vi.mocked(api.createOrder).mockRejectedValue(new ApiError(422, code, 'Sin tarifa'));
      vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('ADDRESS'));
      renderPage();

      await user.click(await screen.findByRole('button', { name: 'Confirmar compra' }));
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: actionLabel }));
      expect(api.advanceCheckout).toHaveBeenCalledWith(
        'tienda',
        'ADDRESS',
        expect.objectContaining({ fulfillment: 'delivery' }),
      );
      expect(await screen.findByLabelText('Forma de entrega')).toBeInTheDocument();
    },
  );

  it('permite volver a elegir el método ante SHIPPING_METHOD_INVALID', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('REVIEW'));
    vi.mocked(api.createOrder).mockRejectedValue(
      new ApiError(422, 'SHIPPING_METHOD_INVALID', 'Método inválido'),
    );
    vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('SHIPPING'));
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Confirmar compra' }));
    expect(await screen.findByText(/El método de envío no es válido/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar compra' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Elegir otro método' }));
    expect(api.advanceCheckout).toHaveBeenCalledWith('tienda', 'SHIPPING', {
      method: 'local_delivery',
    });
    expect(await screen.findByLabelText('Método de envío')).toBeInTheDocument();
  });

  it('envía IDs oficiales de provincia, partido y localidad al cotizar una entrega', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('ADDRESS'));
    vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('SHIPPING'));
    renderPage();

    await user.selectOptions(await screen.findByLabelText('Provincia'), '06');
    const locality = screen.getByLabelText('Localidad');
    expect(locality).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Partido o municipio'), '060434');
    await user.selectOptions(locality, '0643401003');
    await user.type(screen.getByLabelText('Calle'), 'Av. Hipólito Yrigoyen');
    await user.type(screen.getByLabelText('Altura'), '1234');
    await user.type(screen.getByLabelText('Código postal'), '1824');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));

    await vi.waitFor(() => {
      expect(api.advanceCheckout).toHaveBeenCalledWith(
        'tienda',
        'ADDRESS',
        expect.objectContaining({
          fulfillment: 'delivery',
          street: 'Av. Hipólito Yrigoyen',
          number: '1234',
          city: 'Lanús Oeste',
          province: 'Buenos Aires',
          postalCode: '1824',
          provinceId: '06',
          municipalityId: '060434',
          localityId: '0643401003',
        }),
      );
    });
  });

  it('en CABA omite municipio y valida solo provincia y localidad', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('ADDRESS'));
    vi.mocked(api.advanceCheckout).mockResolvedValue(checkoutView('SHIPPING'));
    renderPage();

    await user.selectOptions(await screen.findByLabelText('Provincia'), '02');
    expect(screen.queryByLabelText('Partido o municipio')).not.toBeInTheDocument();
    expect(screen.getByText(/CABA no tiene municipios ni partidos en Georef/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Localidad'), '0208401002');
    await user.type(screen.getByLabelText('Calle'), 'Av. Cabildo');
    await user.type(screen.getByLabelText('Altura'), '2000');
    await user.type(screen.getByLabelText('Código postal'), '1428');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));

    await vi.waitFor(() => {
      expect(api.advanceCheckout).toHaveBeenCalledWith(
        'tienda',
        'ADDRESS',
        expect.objectContaining({
          city: 'Saavedra',
          province: 'Ciudad Autónoma de Buenos Aires',
          provinceId: '02',
          municipalityId: null,
          localityId: '0208401002',
        }),
      );
    });
  });

  it('no avanza la dirección si faltan los IDs del catálogo oficial', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('ADDRESS'));
    renderPage();

    await screen.findByLabelText('Provincia');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(
      await screen.findByText(
        'Elegí la provincia, el partido o municipio y la localidad oficiales para calcular el envío.',
      ),
    ).toBeInTheDocument();
    expect(api.advanceCheckout).not.toHaveBeenCalled();
  });

  it('permite reintentar la carga del catálogo geográfico', async () => {
    const user = userEvent.setup();
    vi.mocked(api.startCheckout).mockResolvedValue(checkoutView('ADDRESS'));
    vi.mocked(api.getShippingGeography)
      .mockRejectedValueOnce(new Error('sin red'))
      .mockResolvedValue(geography);
    renderPage();

    expect(await screen.findByRole('button', { name: 'Reintentar geografía' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar geografía' }));
    expect(await screen.findByLabelText('Provincia')).toBeInTheDocument();
  });

  it('muestra la cotización manual de Zona 4 con enlace a WhatsApp y sin permitir continuar', async () => {
    const manual = checkoutView('SHIPPING');
    manual.shipping = {
      ...manual.shipping!,
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: {
        reason: 'ZONE_4_MANUAL_QUOTE',
        distanceMeters: null,
        whatsappUrl: 'https://wa.me/5491100000000?text=Cotizar%20envio',
        contactEmail: null,
        message: 'Tu dirección está en Zona 4 (interior de Buenos Aires).',
      },
    };
    vi.mocked(api.startCheckout).mockResolvedValue(manual);
    renderPage();

    expect(await screen.findByText(/Zona 4 \(interior de Buenos Aires\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Coordinar envío por WhatsApp' })).toHaveAttribute(
      'href',
      'https://wa.me/5491100000000?text=Cotizar%20envio',
    );
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('usa el contacto alternativo configurado si Zona 4 no tiene WhatsApp', async () => {
    const manual = checkoutView('SHIPPING');
    manual.shipping = {
      ...manual.shipping!,
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: {
        reason: 'ZONE_4_MANUAL_QUOTE',
        distanceMeters: null,
        whatsappUrl: null,
        contactEmail: 'ventas@tienda.test',
        message: 'Tu dirección está en Zona 4 (interior de Buenos Aires).',
      },
    };
    vi.mocked(api.startCheckout).mockResolvedValue(manual);
    renderPage();

    const link = await screen.findByRole('link', { name: 'Escribinos por email' });
    expect(link).toHaveAttribute(
      'href',
      'mailto:ventas@tienda.test?subject=Cotizaci%C3%B3n%20de%20env%C3%ADo',
    );
    expect(screen.getByText(/todavía no tiene WhatsApp configurado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('indica que falta un canal de contacto si Zona 4 no tiene WhatsApp ni email', async () => {
    const manual = checkoutView('SHIPPING');
    manual.shipping = {
      ...manual.shipping!,
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: {
        reason: 'ZONE_4_MANUAL_QUOTE',
        distanceMeters: null,
        whatsappUrl: null,
        contactEmail: null,
        message: 'Tu dirección está en Zona 4 (interior de Buenos Aires).',
      },
    };
    vi.mocked(api.startCheckout).mockResolvedValue(manual);
    renderPage();

    expect(
      await screen.findByText(/no tiene un canal de contacto configurado/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('solicita cotización manual Zona 4 y refleja el estado del servidor', async () => {
    const user = userEvent.setup();
    const initial = manualShippingView();
    const requested = manualShippingView();
    const requestedQuote = {
      id: 'q1',
      status: 'REQUESTED' as const,
      amount: null,
      currency: 'ARS',
      expiresAt: null,
      acceptedAt: null,
    };
    requested.session.manualQuote = requestedQuote;
    vi.mocked(api.startCheckout).mockResolvedValue(initial);
    vi.mocked(api.requestCheckoutManualQuote).mockResolvedValue({ quote: requestedQuote });
    vi.mocked(api.getCheckout)
      .mockRejectedValueOnce(new ApiError(404, 'CHECKOUT_NOT_FOUND', 'x'))
      .mockResolvedValue(requested);
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Solicitar cotización de envío' }));
    expect(api.requestCheckoutManualQuote).toHaveBeenCalledWith('tienda');
    expect(await screen.findByText(/Solicitud de cotización enviada/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeDisabled();
  });

  it('lee el token del fragmento, muestra el precio y exige aceptación explícita', async () => {
    const user = userEvent.setup();
    const token = 'b'.repeat(64);
    window.history.replaceState(null, '', `/checkout#quote=${token}`);
    const expiresAt = new Date(Date.now() + 3600000).toISOString();
    const offer = {
      id: 'q1',
      status: 'QUOTED' as const,
      amount: '25000.00',
      currency: 'ARS',
      expiresAt,
      acceptedAt: null,
    };
    const initial = manualShippingView();
    initial.session.manualQuote = offer;
    const accepted = checkoutView('SHIPPING');
    accepted.session.manualQuote = {
      ...offer,
      status: 'ACCEPTED',
      acceptedAt: new Date().toISOString(),
    };
    accepted.shipping = {
      ...accepted.shipping!,
      coverage: 'COVERED',
      methods: [
        {
          method: 'standard_shipping',
          label: 'Envío estándar',
          total: '25000.00',
          baseTotal: '25000.00',
          freeShippingApplied: false,
          zoneId: null,
        },
      ],
      manualQuote: null,
      manualQuoteAgreement: {
        id: 'q1',
        amount: '25000.00',
        currency: 'ARS',
        acceptedAt: new Date().toISOString(),
        expiresAt,
      },
    };
    vi.mocked(api.startCheckout).mockResolvedValue(initial);
    vi.mocked(api.resolveCheckoutManualQuote).mockResolvedValue({ quote: offer });
    vi.mocked(api.acceptCheckoutManualQuote).mockResolvedValue({
      quote: accepted.session.manualQuote!,
    });
    vi.mocked(api.getCheckout)
      .mockRejectedValueOnce(new ApiError(404, 'CHECKOUT_NOT_FOUND', 'x'))
      .mockResolvedValue(accepted);
    renderPage();

    expect(await screen.findByText('Cotización manual de Zona 4')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Cotización manual de envío' })).getByText(
        /25\.000/,
      ),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(api.resolveCheckoutManualQuote).toHaveBeenCalledWith('tienda', token);
    expect(api.acceptCheckoutManualQuote).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Aceptar cotización' }));
    expect(api.acceptCheckoutManualQuote).toHaveBeenCalledWith('tienda', token);
    expect(await screen.findByText(/Cotización manual aceptada/)).toBeInTheDocument();
    expect(screen.getByText(/Envío estándar/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar' })).toBeEnabled();
  });
});
