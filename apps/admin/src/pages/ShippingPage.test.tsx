import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShippingPage } from './ShippingPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { ShippingAdmin, ShippingCoverage, ShippingSettings } from '../lib/resources.js';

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
  listStores: vi.fn(),
  getShipping: vi.fn(),
  getShippingCoverage: vi.fn(),
  updateShippingSettings: vi.fn(),
  createShippingZone: vi.fn(),
  updateShippingZone: vi.fn(),
}));

const stores = [
  { id: 's1', name: 'Tienda 1', slug: 'tienda-1', status: 'ACTIVE' as const },
  { id: 's2', name: 'Tienda 2', slug: 'tienda-2', status: 'ACTIVE' as const },
];

function shippingAdmin(label: string): ShippingAdmin {
  return {
    settings: {
      pickupAddress: `Retiro ${label}`,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    },
    defaults: {
      pickupAddress: 'Molinedo 2502, Lanús Oeste',
      pickupHours: 'Lunes a sábado, de 10:00 a 17:00',
    },
    zones: [],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderPage() {
  return render(<ShippingPage />);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listStores).mockResolvedValue({ stores });
});

describe('ShippingPage', () => {
  it('descarta la respuesta vieja al cambiar de tienda y no muestra el formulario ajeno', async () => {
    const user = userEvent.setup();
    const pending = new Map<string, ReturnType<typeof deferred<ShippingAdmin>>>();
    vi.mocked(api.getShipping).mockImplementation((_tenantId, storeId) => {
      const request = deferred<ShippingAdmin>();
      pending.set(storeId, request);
      return request.promise;
    });
    renderPage();

    await waitFor(() => expect(pending.has('s1')).toBe(true));
    expect(screen.queryByText('Guardar configuración')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Tienda'), 's2');
    await waitFor(() => expect(pending.has('s2')).toBe(true));
    expect(screen.queryByText('Guardar configuración')).not.toBeInTheDocument();

    await act(async () => {
      pending.get('s2')?.resolve(shippingAdmin('Tienda 2'));
    });
    expect(await screen.findByDisplayValue('Retiro Tienda 2')).toBeInTheDocument();

    await act(async () => {
      pending.get('s1')?.resolve(shippingAdmin('Tienda 1'));
    });
    expect(screen.getByDisplayValue('Retiro Tienda 2')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Retiro Tienda 1')).not.toBeInTheDocument();
  });

  it('muestra el error de carga y no reemplaza los datos por valores por defecto', async () => {
    vi.mocked(api.getShipping).mockRejectedValue(new ApiError(500, 'LOAD_FAILED', 'Sin red'));
    renderPage();

    expect(await screen.findByText('Sin red')).toBeInTheDocument();
    expect(screen.queryByText('Guardar configuración')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Molinedo 2502, Lanús Oeste')).not.toBeInTheDocument();
  });

  it('no aplica el guardado de una tienda después de cambiar a otra', async () => {
    const user = userEvent.setup();
    const save = deferred<{ settings: ShippingSettings }>();
    vi.mocked(api.getShipping).mockImplementation(async (_tenantId, storeId) =>
      shippingAdmin(storeId === 's1' ? 'Tienda 1' : 'Tienda 2'),
    );
    vi.mocked(api.updateShippingSettings).mockReturnValue(save.promise);
    renderPage();

    const firstInput = await screen.findByDisplayValue('Retiro Tienda 1');
    await user.clear(firstInput);
    await user.type(firstInput, 'Retiro editado 1');
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    await waitFor(() =>
      expect(api.updateShippingSettings).toHaveBeenCalledWith(
        't1',
        's1',
        expect.objectContaining({ pickupAddress: 'Retiro editado 1' }),
      ),
    );

    await user.selectOptions(screen.getByLabelText('Tienda'), 's2');
    expect(await screen.findByDisplayValue('Retiro Tienda 2')).toBeInTheDocument();
    await act(async () => {
      save.resolve({
        settings: { ...shippingAdmin('Tienda 1').settings, pickupAddress: 'Guardado 1' },
      });
    });

    expect(screen.getByDisplayValue('Retiro Tienda 2')).toBeInTheDocument();
    expect(screen.queryByText('Configuración de retiro guardada.')).not.toBeInTheDocument();
  });

  it('prueba la cobertura con la dirección ingresada y muestra la zona que la cubre', async () => {
    const user = userEvent.setup();
    const admin = shippingAdmin('Tienda 1');
    admin.zones = [
      {
        id: 'zone-1',
        name: 'Lanús',
        provinceCode: 'B',
        city: 'Lanús Oeste',
        postalCodePrefix: '1824',
        isActive: true,
        createdAt: '2026-10-01T00:00:00.000Z',
        methods: [{ method: 'local_delivery', price: '5000.00', isActive: true }],
      },
    ];
    const coverage: ShippingCoverage = {
      coverage: 'COVERED',
      methods: [
        {
          method: 'local_delivery',
          label: 'Envío local',
          total: '5000.00',
          zoneId: 'zone-1',
        },
      ],
      distanceMeters: null,
      manualQuote: null,
      unavailableReason: null,
    };
    vi.mocked(api.getShipping).mockResolvedValue(admin);
    vi.mocked(api.getShippingCoverage).mockResolvedValue(coverage);
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    await user.type(screen.getByLabelText('Ciudad o localidad'), 'Lanús Oeste');
    await user.type(screen.getByLabelText('Código postal'), '1824');
    await user.click(screen.getByRole('button', { name: 'Probar' }));

    expect(await screen.findByText(/Envío local: \$5000\.00 · Zona Lanús/)).toBeInTheDocument();
    expect(api.getShippingCoverage).toHaveBeenCalledWith('t1', 's1', {
      province: 'B',
      city: 'Lanús Oeste',
      postalCode: '1824',
    });
  });

  it('envía calle y altura y muestra motivo y distancia de la cotización manual', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getShipping).mockResolvedValue(shippingAdmin('Tienda 1'));
    vi.mocked(api.getShippingCoverage).mockResolvedValue({
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      distanceMeters: 50_001,
      manualQuote: {
        reason: 'OUT_OF_RANGE',
        distanceMeters: 50_001,
        whatsappUrl: 'https://wa.me/5491100000000',
        message: 'La distancia por ruta es de 50.001 m (50,001 km).',
      },
      unavailableReason: null,
    });
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    await user.type(screen.getByLabelText('Calle (opcional)'), 'Calle Falsa');
    await user.type(screen.getByLabelText('Altura (opcional)'), '123');
    await user.type(screen.getByLabelText('Ciudad o localidad'), 'Quilmes');
    await user.type(screen.getByLabelText('Código postal'), '1878');
    await user.click(screen.getByRole('button', { name: 'Probar' }));

    expect(await screen.findByText(/Fuera del radio de entrega/)).toBeInTheDocument();
    expect(screen.getByText(/50\.001 m \(50,001 km\)/)).toBeInTheDocument();
    expect(screen.getByText(/Motivo: Fuera del radio de entrega/)).toBeInTheDocument();
    expect(api.getShippingCoverage).toHaveBeenCalledWith('t1', 's1', {
      province: 'B',
      city: 'Quilmes',
      postalCode: '1878',
      street: 'Calle Falsa',
      number: '123',
    });
  });

  it('no consulta la cobertura si se ingresa calle sin altura', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getShipping).mockResolvedValue(shippingAdmin('Tienda 1'));
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    await user.type(screen.getByLabelText('Calle (opcional)'), 'Calle Falsa');
    await user.type(screen.getByLabelText('Ciudad o localidad'), 'Quilmes');
    await user.type(screen.getByLabelText('Código postal'), '1878');
    await user.click(screen.getByRole('button', { name: 'Probar' }));

    expect(
      await screen.findByText(
        'Para probar la cobertura por distancia ingresá calle y altura juntas.',
      ),
    ).toBeInTheDocument();
    expect(api.getShippingCoverage).not.toHaveBeenCalled();
  });

  it('no consulta la cobertura sin ciudad o código postal suficiente', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getShipping).mockResolvedValue(shippingAdmin('Tienda 1'));
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    await user.click(screen.getByRole('button', { name: 'Probar' }));

    expect(
      await screen.findByText('Ingresá una ciudad y un código postal de al menos 3 caracteres.'),
    ).toBeInTheDocument();
    expect(api.getShippingCoverage).not.toHaveBeenCalled();
  });

  it('muestra el error del servidor al probar la cobertura', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getShipping).mockResolvedValue(shippingAdmin('Tienda 1'));
    vi.mocked(api.getShippingCoverage).mockRejectedValue(
      new ApiError(503, 'SHIPPING_UNAVAILABLE', 'Sin tarifas operativas'),
    );
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    await user.type(screen.getByLabelText('Ciudad o localidad'), 'Lanús Oeste');
    await user.type(screen.getByLabelText('Código postal'), '1824');
    await user.click(screen.getByRole('button', { name: 'Probar' }));

    expect(await screen.findByText('Sin tarifas operativas')).toBeInTheDocument();
  });

  it('no ofrece envío gratis y guarda la política fija aunque la API devuelva una config vieja', async () => {
    const user = userEvent.setup();
    const legacy = shippingAdmin('Tienda 1');
    vi.mocked(api.getShipping).mockResolvedValue({
      ...legacy,
      settings: {
        ...legacy.settings,
        freeShippingEnabled: true,
        freeShippingThreshold: '50000.00',
      },
    });
    vi.mocked(api.updateShippingSettings).mockResolvedValue({ settings: legacy.settings });
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    expect(
      screen.queryByLabelText('Ofrecer envío gratis por monto mínimo'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/El envío gratis no está disponible por política comercial/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    await waitFor(() =>
      expect(api.updateShippingSettings).toHaveBeenCalledWith(
        't1',
        's1',
        expect.objectContaining({
          freeShippingEnabled: false,
          freeShippingThreshold: null,
        }),
      ),
    );
  });

  it('rechaza divisor y vigencia inválidos sin reemplazarlos por valores por defecto', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getShipping).mockResolvedValue(shippingAdmin('Tienda 1'));
    renderPage();

    await screen.findByDisplayValue('Retiro Tienda 1');
    const divisor = screen.getByLabelText('Divisor de peso volumétrico (cm³/kg)');
    await user.clear(divisor);
    await user.type(divisor, 'abc');
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    expect(
      await screen.findByText('El divisor de peso volumétrico debe ser un número entero.'),
    ).toBeInTheDocument();
    expect(api.updateShippingSettings).not.toHaveBeenCalled();

    await user.clear(divisor);
    await user.type(divisor, '500');
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    expect(
      await screen.findByText('El divisor de peso volumétrico debe estar entre 1000 y 20000.'),
    ).toBeInTheDocument();
    expect(api.updateShippingSettings).not.toHaveBeenCalled();

    await user.clear(divisor);
    await user.type(divisor, '5000');
    const ttl = screen.getByLabelText('Vigencia de la cotización (minutos)');
    await user.clear(ttl);
    await user.type(ttl, '0');
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    expect(
      await screen.findByText('La vigencia de la cotización debe estar entre 1 y 240.'),
    ).toBeInTheDocument();
    expect(api.updateShippingSettings).not.toHaveBeenCalled();
  });
});
