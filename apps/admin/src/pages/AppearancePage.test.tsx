import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppearancePage } from './AppearancePage.js';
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
  updateStore: vi.fn(),
}));

const STORES = [
  {
    id: 's1',
    name: 'Tienda principal',
    slug: 'principal',
    status: 'ACTIVE' as const,
    themePreset: 'storevt' as const,
  },
  {
    id: 's2',
    name: 'Sucursal',
    slug: 'sucursal',
    status: 'ACTIVE' as const,
    themePreset: 'emerald' as const,
  },
];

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
  vi.mocked(api.updateStore).mockImplementation(async (_tenantId, storeId, input) => ({
    store: {
      ...(STORES.find((store) => store.id === storeId) ?? STORES[0]!),
      ...input,
    },
  }));
});

describe('AppearancePage', () => {
  it('carga tiendas y guarda la variante elegida', async () => {
    const user = userEvent.setup();
    render(<AppearancePage />);

    expect(await screen.findByLabelText('Apariencia')).toHaveValue('storevt');
    await user.selectOptions(screen.getByLabelText('Apariencia'), 'amber');
    await user.click(screen.getByRole('button', { name: 'Guardar apariencia' }));

    await waitFor(() =>
      expect(api.updateStore).toHaveBeenCalledWith('t1', 's1', { themePreset: 'amber' }),
    );
    expect(
      await screen.findByText('Apariencia guardada. Se aplica en la tienda pública.'),
    ).toBeInTheDocument();
  });

  it('cambia de tienda y conserva su variante', async () => {
    const user = userEvent.setup();
    render(<AppearancePage />);

    expect(await screen.findByLabelText('Apariencia')).toHaveValue('storevt');
    await user.selectOptions(screen.getByLabelText('Tienda de la tienda pública'), 's2');
    expect(screen.getByLabelText('Apariencia')).toHaveValue('emerald');
  });

  it('muestra el error del servidor y permite reintentar', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listStores)
      .mockRejectedValueOnce(new ApiError(500, 'LOAD_FAILED', 'Sin conexión'))
      .mockResolvedValue({ stores: STORES });

    render(<AppearancePage />);

    expect(await screen.findByText('Sin conexión')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText('Apariencia')).toHaveValue('storevt');
  });

  it('oculta la configuración a STAFF sin consultar tiendas', () => {
    authState.canManage = false;
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'STAFF',
    };

    render(<AppearancePage />);

    expect(screen.getByText('Acceso restringido')).toBeInTheDocument();
    expect(api.listStores).not.toHaveBeenCalled();
  });
});
