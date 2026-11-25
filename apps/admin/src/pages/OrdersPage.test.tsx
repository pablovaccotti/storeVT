import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersPage } from './OrdersPage.js';
import { ApiError } from '../lib/api.js';
import { downloadFile } from '../lib/download.js';
import * as api from '../lib/resources.js';
import type { OrderListItem } from '../lib/resources.js';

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
vi.mock('../lib/download.js', () => ({ downloadFile: vi.fn() }));
vi.mock('../lib/resources.js', async (original) => ({
  ...((await original()) as object),
  listOrders: vi.fn(),
  exportOrdersCsv: vi.fn(),
}));

function order(overrides: Partial<OrderListItem> = {}): OrderListItem {
  return {
    id: 'o1',
    number: 7,
    status: 'PENDING',
    paymentStatus: 'PENDING',
    currency: 'ARS',
    subtotal: '240000.00',
    shippingTotal: '0.00',
    total: '240000.00',
    contact: { name: 'Ana Gómez', email: 'ana@mail.com', phone: '+5491100000011' },
    fulfillment: 'pickup',
    shippingMethod: 'pickup',
    paymentMethod: 'cash',
    store: { id: 's1', name: 'Tienda Centro', slug: 'tienda-centro' },
    itemCount: 1,
    createdAt: '2026-11-18T12:00:00.000Z',
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.search}</p>;
}

function renderPage(path = '/pedidos') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <OrdersPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OrdersPage', () => {
  it('muestra los pedidos con cliente, tienda y estados', async () => {
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();

    expect(await screen.findByText('#7')).toBeInTheDocument();
    expect(screen.getByText('Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('ana@mail.com')).toBeInTheDocument();
    expect(screen.getByText('Tienda Centro')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Pendiente' })).toBeInTheDocument();
    expect(screen.getByText('Pago pendiente')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver detalle' })).toHaveAttribute(
      'href',
      '/pedidos/o1',
    );
  });

  it('muestra el estado vacío cuando no hay pedidos', async () => {
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });

    renderPage();

    expect(await screen.findByText('Sin pedidos')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Los pedidos aparecen acá cuando un comprador confirma el checkout o cuando los filtros no coinciden con ninguno.',
      ),
    ).toBeInTheDocument();
  });

  it('muestra el error de la API y permite reintentar', async () => {
    vi.mocked(api.listOrders).mockRejectedValue(new ApiError(500, 'LOAD_FAILED', 'Sin conexión'));

    renderPage();

    expect(await screen.findByText('Sin conexión')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it('envía el filtro de estado al servidor', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();
    await screen.findByText('#7');
    await user.selectOptions(screen.getByLabelText('Estado del pedido'), 'CANCELLED');

    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({ status: 'CANCELLED', page: 1 }),
      ),
    );
  });

  it('envía la búsqueda por cliente y el rango de fechas en ISO', async () => {
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();
    await screen.findByText('#7');

    fireEvent.change(screen.getByLabelText('Buscar por cliente'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Fecha desde'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Fecha hasta'), { target: { value: '2026-11-30' } });

    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({
          search: 'Ana',
          from: new Date(2026, 10, 1, 0, 0, 0, 0).toISOString(),
          to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
          page: 1,
        }),
      ),
    );
  });

  it('no consulta con un rango de fechas invertido', async () => {
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();
    await screen.findByText('#7');

    fireEvent.change(screen.getByLabelText('Fecha desde'), { target: { value: '2026-11-30' } });
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({
          from: new Date(2026, 10, 30, 0, 0, 0, 0).toISOString(),
        }),
      ),
    );
    const callsBefore = vi.mocked(api.listOrders).mock.calls.length;

    fireEvent.change(screen.getByLabelText('Fecha hasta'), { target: { value: '2026-11-01' } });

    expect(
      await screen.findByText('La fecha desde no puede ser posterior a la fecha hasta.'),
    ).toBeInTheDocument();
    expect(vi.mocked(api.listOrders).mock.calls.length).toBe(callsBefore);
  });

  it('exporta el CSV con los filtros activos', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.mocked(api.exportOrdersCsv).mockResolvedValue({
      blob: new Blob(['order_number\r\n7\r\n']),
      filename: 'pedidos-20261118.csv',
      rows: 1,
      truncated: false,
    });

    renderPage();
    await screen.findByText('#7');
    fireEvent.change(screen.getByLabelText('Buscar por cliente'), { target: { value: 'Ana' } });
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({ search: 'Ana' }),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }));

    await waitFor(() =>
      expect(api.exportOrdersCsv).toHaveBeenCalledWith(
        't1',
        expect.objectContaining({ search: 'Ana' }),
      ),
    );
    expect(downloadFile).toHaveBeenCalledWith(expect.any(Blob), 'pedidos-20261118.csv');
    expect(await screen.findByRole('status')).toHaveTextContent('Se exportaron 1 pedidos.');
  });

  it('avisa cuando el servidor no pudo exportar', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.mocked(api.exportOrdersCsv).mockRejectedValue(
      new ApiError(503, 'EXPORT_FAILED', 'No se pudo generar el archivo'),
    );

    renderPage();
    await screen.findByText('#7');
    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }));

    expect(await screen.findByText('No se pudo generar el archivo')).toBeInTheDocument();
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it('limpia todos los filtros', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();
    await screen.findByText('#7');
    fireEvent.change(screen.getByLabelText('Buscar por cliente'), { target: { value: 'Ana' } });
    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({ search: 'Ana' }),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));

    await waitFor(() =>
      expect(api.listOrders).toHaveBeenLastCalledWith(
        't1',
        expect.not.objectContaining({ search: expect.anything() }),
      ),
    );
    expect(screen.getByLabelText('Buscar por cliente')).toHaveValue('');
    expect(screen.getByLabelText('Fecha desde')).toHaveValue('');
  });

  it('toma los filtros de la URL y los aplica al listado', async () => {
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 2,
      pageSize: 20,
    });

    renderPage(
      '/pedidos?status=CANCELLED&paymentStatus=APPROVED&search=Ana&number=7&from=2026-11-01&to=2026-11-30&page=2',
    );

    await screen.findByText('#7');
    expect(screen.getByLabelText('Estado del pedido')).toHaveValue('CANCELLED');
    expect(screen.getByLabelText('Estado del pago')).toHaveValue('APPROVED');
    expect(screen.getByLabelText('Buscar por cliente')).toHaveValue('Ana');
    expect(screen.getByLabelText('Buscar por número de pedido')).toHaveValue('7');
    expect(screen.getByLabelText('Fecha desde')).toHaveValue('2026-11-01');

    await waitFor(() =>
      expect(api.listOrders).toHaveBeenCalledWith(
        't1',
        expect.objectContaining({
          status: 'CANCELLED',
          paymentStatus: 'APPROVED',
          search: 'Ana',
          number: 7,
          from: new Date(2026, 10, 1, 0, 0, 0, 0).toISOString(),
          to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
          page: 2,
        }),
      ),
    );
  });

  it('refleja los filtros en la URL para poder compartirlos', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listOrders).mockResolvedValue({
      items: [order()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();
    await screen.findByText('#7');
    await user.selectOptions(screen.getByLabelText('Estado del pedido'), 'CANCELLED');

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('status=CANCELLED'),
    );
  });
});
