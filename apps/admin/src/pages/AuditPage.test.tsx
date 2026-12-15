import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditPage } from './AuditPage.js';
import { ApiError } from '../lib/api.js';
import { downloadFile } from '../lib/download.js';
import * as api from '../lib/resources.js';
import type { AuditLogEntry } from '../lib/resources.js';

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
  listAuditLogs: vi.fn(),
  exportAuditCsv: vi.fn(),
}));

function entry(overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    id: 'a1',
    action: 'order.exported',
    entity: 'Order',
    entityId: null,
    metadata: { rows: 3, truncated: false },
    ipAddress: '127.0.0.1',
    createdAt: '2026-11-18T12:00:00.000Z',
    actor: { id: 'u1', name: 'Ana', email: 'ana@mail.com' },
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.search}</p>;
}

function renderPage(path = '/auditoria') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuditPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(api.listAuditLogs).mockReset();
  vi.mocked(api.exportAuditCsv).mockReset();
  vi.mocked(downloadFile).mockClear();
  authState.canManage = true;
  authState.activeTenant = {
    id: 't1',
    name: 'Negocio',
    slug: 'negocio',
    status: 'ACTIVE',
    role: 'OWNER',
  };
});

describe('AuditPage', () => {
  it('muestra las acciones reales con actor, entidad y metadatos', async () => {
    vi.mocked(api.listAuditLogs).mockResolvedValue({
      items: [entry()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage();

    expect(await screen.findByText('Pedidos exportados')).toBeInTheDocument();
    expect(screen.getByText('order.exported')).toBeInTheDocument();
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('Order')).toBeInTheDocument();
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    expect(screen.getByText(/2026/)).toBeInTheDocument();
    expect(screen.getByText(/"rows": 3/)).toBeInTheDocument();
    expect(api.listAuditLogs).toHaveBeenCalledWith('t1', {
      action: undefined,
      from: undefined,
      to: undefined,
      page: 1,
      pageSize: 20,
    });
  });

  it('toma acción, fechas y página de la URL y las envía a la API', async () => {
    vi.mocked(api.listAuditLogs).mockResolvedValue({
      items: [entry()],
      total: 45,
      page: 2,
      pageSize: 20,
    });

    renderPage('/auditoria?action=order.exported&from=2026-11-01&to=2026-11-30&page=2');

    await screen.findByText('Pedidos exportados');
    expect(screen.getByLabelText('Filtrar por acción')).toHaveValue('order.exported');
    expect(screen.getByLabelText('Fecha desde')).toHaveValue('2026-11-01');
    expect(api.listAuditLogs).toHaveBeenCalledWith('t1', {
      action: 'order.exported',
      from: new Date(2026, 10, 1, 0, 0, 0, 0).toISOString(),
      to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
      page: 2,
      pageSize: 20,
    });
    expect(screen.getByText('Página 2 de 3 (45 resultados)')).toBeInTheDocument();
  });

  it('refleja el filtro de acción en la URL y vuelve a la página 1', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listAuditLogs).mockResolvedValue({
      items: [entry()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage('/auditoria?page=3');
    await screen.findByText('Pedidos exportados');
    fireEvent.change(screen.getByLabelText('Filtrar por acción'), {
      target: { value: 'shipping.zone_created' },
    });

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('action=shipping.zone_created'),
    );
    expect(screen.getByTestId('location')).not.toHaveTextContent('page=3');
    await waitFor(() =>
      expect(api.listAuditLogs).toHaveBeenLastCalledWith(
        't1',
        expect.objectContaining({ action: 'shipping.zone_created', page: 1 }),
      ),
    );
  });

  it('exporta el CSV con los filtros activos y avisa el truncamiento', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listAuditLogs).mockResolvedValue({
      items: [entry()],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.mocked(api.exportAuditCsv).mockResolvedValue({
      blob: new Blob(['csv']),
      filename: 'auditoria.csv',
      rows: 5000,
      truncated: true,
    });

    renderPage('/auditoria?action=order.exported&from=2026-11-01&to=2026-11-30');
    await screen.findByText('Pedidos exportados');
    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }));

    await waitFor(() =>
      expect(api.exportAuditCsv).toHaveBeenCalledWith('t1', {
        action: 'order.exported',
        from: new Date(2026, 10, 1, 0, 0, 0, 0).toISOString(),
        to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
        page: 1,
        pageSize: 20,
      }),
    );
    expect(downloadFile).toHaveBeenCalledWith(expect.any(Blob), 'auditoria.csv');
    expect(
      await screen.findByText(/El archivo incluye los primeros 5000 eventos/),
    ).toBeInTheDocument();
  });

  it('no consulta la API con un rango invertido', async () => {
    vi.mocked(api.listAuditLogs).mockResolvedValue({
      items: [entry()],
      total: 1,
      page: 1,
      pageSize: 20,
    });

    renderPage('/auditoria?from=2026-11-30&to=2026-11-01');

    expect(
      await screen.findByText('La fecha desde no puede ser posterior a la fecha hasta.'),
    ).toBeInTheDocument();
    expect(api.listAuditLogs).not.toHaveBeenCalled();
  });

  it('avisa cuando la API falla y permite reintentar', async () => {
    vi.mocked(api.listAuditLogs).mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'No tenés permiso para ver la auditoría'),
    );

    renderPage();

    expect(await screen.findByText('No tenés permiso para ver la auditoría')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it('oculta la auditoría a STAFF sin llamar a la API', () => {
    authState.canManage = false;
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'STAFF',
    };

    renderPage();

    expect(screen.getByText('Acceso restringido')).toBeInTheDocument();
    expect(api.listAuditLogs).not.toHaveBeenCalled();
  });
});
