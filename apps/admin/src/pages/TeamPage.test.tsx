import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamPage } from './TeamPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { Membership } from '../lib/resources.js';

const { authState } = vi.hoisted(() => ({
  authState: {
    ready: true,
    user: { id: 'u-owner', email: 'dueno@n.local', name: 'Dueño' },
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
  listMemberships: vi.fn(),
  addMembership: vi.fn(),
  updateMembershipRole: vi.fn(),
  removeMembership: vi.fn(),
  transferOwnership: vi.fn(),
}));

const members: Membership[] = [
  {
    id: 'm-owner',
    role: 'OWNER',
    user: { id: 'u-owner', email: 'dueno@n.local', name: 'Dueño' },
  },
  {
    id: 'm-admin',
    role: 'ADMIN',
    user: { id: 'u-admin', email: 'admin@n.local', name: 'Administradora' },
  },
  {
    id: 'm-staff',
    role: 'STAFF',
    user: { id: 'u-staff', email: 'staff@n.local', name: null },
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  authState.activeTenant = {
    id: 't1',
    name: 'Negocio',
    slug: 'negocio',
    status: 'ACTIVE',
    role: 'OWNER',
  };
  vi.mocked(api.listMemberships).mockResolvedValue({ memberships: members });
});

describe('TeamPage', () => {
  it('lista el equipo y no ofrece acciones sobre la membresía OWNER', async () => {
    render(<TeamPage />);

    expect(await screen.findByText('admin@n.local')).toBeInTheDocument();
    expect(screen.getByText('staff@n.local')).toBeInTheDocument();
    expect(screen.queryByLabelText('Rol de dueno@n.local')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Rol de admin@n.local')).toBeInTheDocument();
    expect(screen.getByLabelText('Rol de staff@n.local')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Quitar' })).toHaveLength(2);
  });

  it('cambia el rol de un miembro y recarga el equipo', async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateMembershipRole).mockResolvedValue({
      membership: { ...members[2]!, role: 'ADMIN' },
    });
    render(<TeamPage />);

    const select = await screen.findByLabelText('Rol de staff@n.local');
    await user.selectOptions(select, 'ADMIN');

    await waitFor(() =>
      expect(api.updateMembershipRole).toHaveBeenCalledWith('t1', 'm-staff', 'ADMIN'),
    );
    expect(await screen.findByText('staff@n.local ahora es Administrador.')).toBeInTheDocument();
    expect(api.listMemberships).toHaveBeenCalledTimes(2);
  });

  it('quita a un miembro solo después de confirmar', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(api.removeMembership).mockResolvedValue({ ok: true });
    render(<TeamPage />);

    const row = (await screen.findByText('admin@n.local')).closest('tr');
    expect(row).not.toBeNull();
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Quitar' }));

    expect(confirm).toHaveBeenCalled();
    await waitFor(() => expect(api.removeMembership).toHaveBeenCalledWith('t1', 'm-admin'));
    expect(
      await screen.findByText('admin@n.local ya no pertenece al comercio.'),
    ).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('no quita al miembro si se cancela la confirmación', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<TeamPage />);

    const row = (await screen.findByText('staff@n.local')).closest('tr');
    await user.click(within(row as HTMLElement).getByRole('button', { name: 'Quitar' }));

    expect(confirm).toHaveBeenCalled();
    expect(api.removeMembership).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('transfiere la propiedad solo con email confirmado', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(api.transferOwnership).mockResolvedValue({
      membership: { ...members[1]!, role: 'OWNER' },
    });
    render(<TeamPage />);

    const row = (await screen.findByText('admin@n.local')).closest('tr');
    await user.click(
      within(row as HTMLElement).getByRole('button', { name: 'Transferir propiedad' }),
    );

    const input = screen.getByLabelText('Email del nuevo dueño');
    await user.type(input, 'admin@n.local');
    await user.click(screen.getByRole('button', { name: 'Confirmar transferencia' }));

    expect(confirm).toHaveBeenCalled();
    await waitFor(() =>
      expect(api.transferOwnership).toHaveBeenCalledWith('t1', 'm-admin', 'admin@n.local'),
    );
    expect(
      await screen.findByText('admin@n.local ahora es dueño del comercio.'),
    ).toBeInTheDocument();
    confirm.mockRestore();
  });

  it('no transfiere si el email no coincide', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<TeamPage />);

    const row = (await screen.findByText('admin@n.local')).closest('tr');
    await user.click(
      within(row as HTMLElement).getByRole('button', { name: 'Transferir propiedad' }),
    );
    await user.type(screen.getByLabelText('Email del nuevo dueño'), 'otra@n.local');
    await user.click(screen.getByRole('button', { name: 'Confirmar transferencia' }));

    expect(
      screen.getByText('El email no coincide con el administrador elegido.'),
    ).toBeInTheDocument();
    expect(api.transferOwnership).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('no transfiere si se cancela la confirmación', async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<TeamPage />);

    const row = (await screen.findByText('admin@n.local')).closest('tr');
    await user.click(
      within(row as HTMLElement).getByRole('button', { name: 'Transferir propiedad' }),
    );
    await user.type(screen.getByLabelText('Email del nuevo dueño'), 'admin@n.local');
    await user.click(screen.getByRole('button', { name: 'Confirmar transferencia' }));

    expect(confirm).toHaveBeenCalled();
    expect(api.transferOwnership).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('muestra el error del backend sin ocultar el equipo', async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateMembershipRole).mockRejectedValue(
      new ApiError(422, 'MEMBERSHIP_OWNER_PROTECTED', 'No se puede modificar la propiedad'),
    );
    render(<TeamPage />);

    await user.selectOptions(await screen.findByLabelText('Rol de admin@n.local'), 'STAFF');

    expect(await screen.findByText('No se puede modificar la propiedad')).toBeInTheDocument();
    expect(screen.getByText('staff@n.local')).toBeInTheDocument();
  });

  it('un administrador consulta el equipo pero no lo modifica', async () => {
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'ADMIN',
    };
    render(<TeamPage />);

    expect(await screen.findByText('admin@n.local')).toBeInTheDocument();
    expect(
      screen.getByText('Solo el dueño puede agregar miembros. Podés consultar el equipo actual.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Agregar' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Quitar' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Rol de staff@n.local')).not.toBeInTheDocument();

    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'OWNER',
    };
  });
});
