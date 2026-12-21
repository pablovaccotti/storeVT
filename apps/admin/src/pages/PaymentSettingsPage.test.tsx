import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentSettingsPage } from './PaymentSettingsPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { PaymentSettings } from '../lib/resources.js';

const { authState } = vi.hoisted(() => ({
  authState: {
    ready: true,
    user: { id: 'u1', email: 'dueno@n.local', name: 'Dueño' },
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
  getPaymentSettings: vi.fn(),
  updatePaymentSettings: vi.fn(),
}));

const stores = [
  { id: 's1', name: 'Tienda 1', slug: 'tienda-1', status: 'ACTIVE' as const },
  { id: 's2', name: 'Tienda 2', slug: 'tienda-2', status: 'ACTIVE' as const },
];

function settings(label: string): PaymentSettings {
  return {
    cashEnabled: true,
    transferEnabled: true,
    transferAlias: `alias-${label}`,
    transferHolder: `Titular ${label}`,
    transferInstructions: `Instrucciones ${label}`,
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
  return render(<PaymentSettingsPage />);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listStores).mockResolvedValue({ stores });
});

describe('PaymentSettingsPage', () => {
  it('carga la configuración y guarda los datos normalizados', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getPaymentSettings).mockResolvedValue({ settings: settings('uno') });
    vi.mocked(api.updatePaymentSettings).mockResolvedValue({
      settings: {
        cashEnabled: false,
        transferEnabled: true,
        transferAlias: 'alias editado',
        transferHolder: 'Titular editado',
        transferInstructions: 'Solo transferencia.',
      },
    });
    renderPage();

    const alias = await screen.findByLabelText('Alias o CBU para transferir');
    expect(alias).toHaveValue('alias-uno');
    await user.clear(alias);
    await user.type(alias, '  alias editado  ');
    const holder = screen.getByLabelText('Titular de la cuenta');
    await user.clear(holder);
    await user.type(holder, 'Titular editado');
    const instructions = screen.getByLabelText('Instrucciones para transferir');
    await user.clear(instructions);
    await user.type(instructions, 'Solo transferencia.');
    await user.click(screen.getByRole('checkbox', { name: 'Efectivo al retirar o recibir' }));
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));

    await waitFor(() =>
      expect(api.updatePaymentSettings).toHaveBeenCalledWith('t1', 's1', {
        cashEnabled: false,
        transferEnabled: true,
        transferAlias: 'alias editado',
        transferHolder: 'Titular editado',
        transferInstructions: 'Solo transferencia.',
      }),
    );
    expect(await screen.findByText('Configuración de pagos guardada.')).toBeInTheDocument();
  });

  it('descarta la respuesta vieja al cambiar de tienda y no muestra el formulario ajeno', async () => {
    const user = userEvent.setup();
    const pending = new Map<string, ReturnType<typeof deferred<{ settings: PaymentSettings }>>>();
    vi.mocked(api.getPaymentSettings).mockImplementation((_tenantId, storeId) => {
      const request = deferred<{ settings: PaymentSettings }>();
      pending.set(storeId, request);
      return request.promise;
    });
    renderPage();

    await waitFor(() => expect(pending.has('s1')).toBe(true));
    expect(screen.queryByLabelText('Alias o CBU para transferir')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Tienda'), 's2');
    await waitFor(() => expect(pending.has('s2')).toBe(true));
    expect(screen.queryByLabelText('Alias o CBU para transferir')).not.toBeInTheDocument();

    await act(async () => {
      pending.get('s2')?.resolve({ settings: settings('dos') });
    });
    expect(await screen.findByDisplayValue('alias-dos')).toBeInTheDocument();

    await act(async () => {
      pending.get('s1')?.resolve({ settings: settings('uno') });
    });
    expect(screen.getByDisplayValue('alias-dos')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('alias-uno')).not.toBeInTheDocument();
  });

  it('muestra el error de carga sin reemplazar los datos por valores por defecto', async () => {
    vi.mocked(api.getPaymentSettings).mockRejectedValue(
      new ApiError(500, 'LOAD_FAILED', 'Sin conexión'),
    );
    renderPage();
    expect(await screen.findByText('Sin conexión')).toBeInTheDocument();
    expect(screen.queryByLabelText('Alias o CBU para transferir')).not.toBeInTheDocument();
  });

  it('muestra el rechazo del servidor al deshabilitar ambos métodos', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getPaymentSettings).mockResolvedValue({ settings: settings('uno') });
    vi.mocked(api.updatePaymentSettings).mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Habilitá al menos un método de pago'),
    );
    renderPage();
    await screen.findByLabelText('Alias o CBU para transferir');
    await user.click(screen.getByRole('checkbox', { name: 'Efectivo al retirar o recibir' }));
    await user.click(screen.getByRole('checkbox', { name: 'Transferencia bancaria' }));
    await user.click(screen.getByRole('button', { name: 'Guardar configuración' }));
    expect(await screen.findByText('Habilitá al menos un método de pago')).toBeInTheDocument();
    expect(screen.queryByText('Configuración de pagos guardada.')).not.toBeInTheDocument();
  });
});
