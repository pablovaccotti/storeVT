import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportsPage } from './ReportsPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';

const { authState } = vi.hoisted(() => ({
  authState: {
    ready: true,
    user: { id: 'u1', email: 'duenio@n.local', name: 'Dueño' },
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
  getOperationsReport: vi.fn(),
}));

const STORES = [
  { id: 's1', name: 'Tienda principal', slug: 'principal', status: 'ACTIVE' as const },
  { id: 's2', name: 'Sucursal', slug: 'sucursal', status: 'ACTIVE' as const },
];

function report(overrides: Partial<api.OperationsReport> = {}): api.OperationsReport {
  return {
    period: { from: '2026-11-01T03:00:00.000Z', to: '2026-11-30T02:59:59.999Z' },
    generatedAt: '2026-12-02T12:00:00.000Z',
    scope: { storeId: null, storeName: null, allStores: true },
    orders: {
      total: 5,
      byStatus: {
        PENDING: 2,
        CONFIRMED: 3,
        PREPARING: 0,
        SHIPPED: 0,
        DELIVERED: 0,
        CANCELLED: 0,
        REFUNDED: 0,
      },
      byPaymentStatus: { PENDING: 4, APPROVED: 1, REJECTED: 0, CANCELLED: 0, REFUNDED: 0 },
    },
    carts: {
      total: 6,
      byStatus: { ACTIVE: 1, ABANDONED: 5, CONVERTED: 0, EXPIRED: 0 },
    },
    ...overrides,
  };
}

function lastFilters() {
  const call = vi.mocked(api.getOperationsReport).mock.calls.at(-1);
  return call?.[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.canManage = true;
  authState.activeTenant = {
    id: 't1',
    name: 'Negocio',
    slug: 'negocio',
    status: 'ACTIVE',
    role: 'OWNER',
  };
  vi.mocked(api.listStores).mockResolvedValue({ stores: STORES });
  vi.mocked(api.getOperationsReport).mockResolvedValue(report());
});

describe('ReportsPage', () => {
  it('carga tiendas y el reporte del período por defecto', async () => {
    render(<ReportsPage />);

    expect(await screen.findByText('Pedidos creados')).toBeInTheDocument();
    expect(screen.getByText('Carritos con actividad')).toBeInTheDocument();
    expect(screen.getByText('Pedidos por estado')).toBeInTheDocument();
    expect(screen.getByText('Pagos por estado')).toBeInTheDocument();
    expect(screen.getByText('Carritos por estado')).toBeInTheDocument();
    expect(screen.getByText('Pendiente')).toBeInTheDocument();
    expect(screen.getByText('Pago aprobado')).toBeInTheDocument();
    expect(screen.getByText('Abandonado')).toBeInTheDocument();

    expect(api.listStores).toHaveBeenCalledWith('t1');
    expect(api.getOperationsReport).toHaveBeenCalledWith('t1', {
      from: expect.any(String),
      to: expect.any(String),
    });
    expect(lastFilters()?.storeId).toBeUndefined();
  });

  it('consulta la tienda elegida', async () => {
    const user = userEvent.setup();
    render(<ReportsPage />);

    await screen.findByText('Pedidos creados');
    await user.selectOptions(screen.getByLabelText('Tienda del reporte'), 's2');

    await waitFor(() =>
      expect(api.getOperationsReport).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({ storeId: 's2' }),
      ),
    );
  });

  it('envía el período local como instantes ISO inclusivos', async () => {
    render(<ReportsPage />);
    await screen.findByText('Pedidos creados');

    fireEvent.change(screen.getByLabelText('Período desde'), {
      target: { value: '2026-11-01' },
    });
    fireEvent.change(screen.getByLabelText('Período hasta'), {
      target: { value: '2026-11-30' },
    });

    await waitFor(() =>
      expect(api.getOperationsReport).toHaveBeenLastCalledWith('t1', {
        from: new Date(2026, 10, 1, 0, 0, 0, 0).toISOString(),
        to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
      }),
    );
  });

  it('muestra el estado de carga', async () => {
    vi.mocked(api.getOperationsReport).mockReturnValue(new Promise<api.OperationsReport>(() => {}));

    render(<ReportsPage />);

    expect(await screen.findByText('Cargando reporte…')).toBeInTheDocument();
  });

  it('muestra el error y permite reintentar', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getOperationsReport)
      .mockRejectedValueOnce(new ApiError(500, 'LOAD_FAILED', 'Sin conexión'))
      .mockResolvedValue(report());

    render(<ReportsPage />);

    expect(await screen.findByText('Sin conexión')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('Pedidos creados')).toBeInTheDocument();
  });

  it('muestra el estado vacío sin actividad', async () => {
    vi.mocked(api.getOperationsReport).mockResolvedValue(
      report({
        orders: {
          total: 0,
          byStatus: {
            PENDING: 0,
            CONFIRMED: 0,
            PREPARING: 0,
            SHIPPED: 0,
            DELIVERED: 0,
            CANCELLED: 0,
            REFUNDED: 0,
          },
          byPaymentStatus: { PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0, REFUNDED: 0 },
        },
        carts: { total: 0, byStatus: { ACTIVE: 0, ABANDONED: 0, CONVERTED: 0, EXPIRED: 0 } },
      }),
    );

    render(<ReportsPage />);

    expect(await screen.findByText('Sin actividad en el período')).toBeInTheDocument();
  });

  it('valida un rango invertido sin consultar el servidor', async () => {
    render(<ReportsPage />);
    await screen.findByText('Pedidos creados');
    const callsBefore = vi.mocked(api.getOperationsReport).mock.calls.length;

    // El rango por defecto termina hoy; llevar "hasta" a un año anterior
    // invierte el rango en un único cambio y evita consultas intermedias
    // válidas que dependían de la fecha real de ejecución.
    fireEvent.change(screen.getByLabelText('Período hasta'), {
      target: { value: '2000-01-01' },
    });

    expect(
      await screen.findByText('La fecha desde no puede ser posterior a la fecha hasta.'),
    ).toBeInTheDocument();
    expect(api.getOperationsReport).toHaveBeenCalledTimes(callsBefore);
  });

  it('rechaza un período mayor a 90 días', async () => {
    render(<ReportsPage />);
    await screen.findByText('Pedidos creados');
    const callsBefore = vi.mocked(api.getOperationsReport).mock.calls.length;

    fireEvent.change(screen.getByLabelText('Período desde'), {
      target: { value: '2026-01-01' },
    });
    fireEvent.change(screen.getByLabelText('Período hasta'), {
      target: { value: '2026-06-01' },
    });

    expect(
      await screen.findByText('El período no puede superar los 90 días. Ajustá las fechas.'),
    ).toBeInTheDocument();
    expect(api.getOperationsReport).toHaveBeenCalledTimes(callsBefore);
  });

  it('oculta el reporte a STAFF sin consultar tiendas ni reportes', () => {
    authState.canManage = false;
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'STAFF',
    };

    render(<ReportsPage />);

    expect(screen.getByText('Acceso restringido')).toBeInTheDocument();
    expect(api.listStores).not.toHaveBeenCalled();
    expect(api.getOperationsReport).not.toHaveBeenCalled();
  });

  it('permite el acceso a ADMIN', async () => {
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'ADMIN',
    };

    render(<ReportsPage />);

    expect(await screen.findByText('Pedidos creados')).toBeInTheDocument();
    expect(api.getOperationsReport).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ from: expect.any(String), to: expect.any(String) }),
    );
  });
});
