import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportsPage } from './ImportsPage.js';
import * as api from '../lib/resources.js';
import type { ImportJob } from '../lib/resources.js';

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
  listImports: vi.fn(),
  getImport: vi.fn(),
  previewImport: vi.fn(),
  confirmImport: vi.fn(),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <ImportsPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listImports).mockResolvedValue({ imports: [] });
});

describe('ImportsPage', () => {
  it('muestra errores por fila tras previsualizar', async () => {
    const user = userEvent.setup();
    const job: ImportJob = {
      id: 'j1',
      status: 'PENDING',
      filename: 'lista.csv',
      rowCount: 2,
      validCount: 1,
      invalidCount: 1,
      skippedCount: 0,
      expiresAt: new Date().toISOString(),
      confirmedAt: null,
      createdAt: new Date().toISOString(),
    };
    vi.mocked(api.previewImport).mockResolvedValue({
      job,
      rows: [],
      skippedExisting: [],
      errors: [{ row: 3, column: 'price', code: 'INVALID_VALUE', message: 'Importe inválido' }],
      truncated: false,
    });
    vi.mocked(api.getImport).mockResolvedValue({
      import: {
        ...job,
        errors: [{ row: 3, column: 'price', code: 'X', message: 'Importe inválido' }],
      },
    });
    renderPage();
    const file = new File(['a,b'], 'lista.csv', { type: 'text/csv' });
    await user.upload(screen.getByLabelText(/Archivo CSV/), file);
    expect(await screen.findByText('Importe inválido')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar importación' })).toBeInTheDocument();
  });

  it('confirma y muestra el resultado', async () => {
    const user = userEvent.setup();
    const job: ImportJob = {
      id: 'j1',
      status: 'PENDING',
      filename: 'lista.csv',
      rowCount: 1,
      validCount: 1,
      invalidCount: 0,
      skippedCount: 0,
      expiresAt: new Date().toISOString(),
      confirmedAt: null,
      createdAt: new Date().toISOString(),
      errors: [],
    };
    vi.mocked(api.listImports).mockResolvedValue({ imports: [job] });
    vi.mocked(api.getImport).mockResolvedValue({ import: job });
    vi.mocked(api.confirmImport).mockResolvedValue({
      importId: 'j1',
      result: { createdProducts: 1, createdVariants: 1, movementsCreated: 1, skippedExisting: [] },
    });
    renderPage();
    await user.click(await screen.findByText('lista.csv'));
    await user.click(screen.getByRole('button', { name: 'Confirmar importación' }));
    expect(await screen.findByText(/Importación confirmada: 1 productos/)).toBeInTheDocument();
    expect(api.confirmImport).toHaveBeenCalledWith('t1', 'j1');
  });

  it('no ofrece confirmar una importación expirada', async () => {
    const job: ImportJob = {
      id: 'j9',
      status: 'EXPIRED',
      filename: 'vieja.csv',
      rowCount: 1,
      validCount: 1,
      invalidCount: 0,
      skippedCount: 0,
      expiresAt: new Date().toISOString(),
      confirmedAt: null,
      createdAt: new Date().toISOString(),
      errors: [],
    };
    vi.mocked(api.listImports).mockResolvedValue({ imports: [job] });
    vi.mocked(api.getImport).mockResolvedValue({ import: job });
    renderPage();
    await userEvent.setup().click(await screen.findByText('vieja.csv'));
    expect(screen.queryByRole('button', { name: 'Confirmar importación' })).not.toBeInTheDocument();
  });
});
