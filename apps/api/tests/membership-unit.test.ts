import { describe, expect, it, vi } from 'vitest';
import type { IdentityRepository } from '../src/modules/identity/repository.js';
import type { TenantsRepository } from '../src/modules/tenants/repository.js';
import { changeMemberRole, removeMember } from '../src/modules/tenants/service.js';

const CTX = { ip: '127.0.0.1', userAgent: 'vitest' };
const ACTOR = 'user-owner';

function dependencies(
  overrides: {
    target?: { id: string; userId: string; role: 'OWNER' | 'ADMIN' | 'STAFF' } | null;
    updated?: {
      id: string;
      role: string;
      user: { id: string; email: string; name: string | null };
    };
    changed?: number;
  } = {},
) {
  const target =
    'target' in overrides
      ? overrides.target
      : { id: 'm-1', userId: 'user-2', role: 'STAFF' as const };
  const tenants = {
    findMembership: vi.fn().mockResolvedValue(target),
    updateMembershipRole: vi.fn().mockResolvedValue(overrides.changed ?? 1),
    findMembershipWithUser: vi.fn().mockResolvedValue(
      overrides.updated ?? {
        id: 'm-1',
        role: 'ADMIN',
        user: { id: 'user-2', email: 'persona@n.local', name: 'Persona' },
      },
    ),
    deleteMembership: vi.fn().mockResolvedValue(overrides.changed ?? 1),
  } as unknown as TenantsRepository;
  const identity = {
    insertAudit: vi.fn().mockResolvedValue(undefined),
  } as unknown as IdentityRepository;
  return { tenants, identity };
}

describe('changeMemberRole', () => {
  it('cambia el rol dentro del tenant y registra la auditoría', async () => {
    const { tenants, identity } = dependencies();

    const membership = await changeMemberRole(
      tenants,
      identity,
      'tenant-1',
      ACTOR,
      'm-1',
      { role: 'ADMIN' },
      CTX,
    );

    expect(membership).toMatchObject({ id: 'm-1', role: 'ADMIN' });
    expect(tenants.updateMembershipRole).toHaveBeenCalledWith('tenant-1', 'm-1', 'ADMIN');
    expect(identity.insertAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'membership.role_changed',
        actorUserId: ACTOR,
        tenantId: 'tenant-1',
        entityId: 'm-1',
        metadata: { previousRole: 'STAFF', role: 'ADMIN' },
      }),
    );
  });

  it('no permite modificar la membresía OWNER', async () => {
    const { tenants, identity } = dependencies({
      target: { id: 'm-owner', userId: 'user-owner', role: 'OWNER' },
    });

    await expect(
      changeMemberRole(tenants, identity, 'tenant-1', ACTOR, 'm-owner', { role: 'ADMIN' }, CTX),
    ).rejects.toMatchObject({ status: 422, code: 'MEMBERSHIP_OWNER_PROTECTED' });
    expect(tenants.updateMembershipRole).not.toHaveBeenCalled();
  });

  it('no permite que el actor cambie su propia membresía', async () => {
    const { tenants, identity } = dependencies({
      target: { id: 'm-self', userId: ACTOR, role: 'ADMIN' },
    });

    await expect(
      changeMemberRole(tenants, identity, 'tenant-1', ACTOR, 'm-self', { role: 'STAFF' }, CTX),
    ).rejects.toMatchObject({ status: 422, code: 'MEMBERSHIP_SELF_CHANGE' });
    expect(tenants.updateMembershipRole).not.toHaveBeenCalled();
  });

  it('responde 404 si la membresía no pertenece al tenant', async () => {
    const { tenants, identity } = dependencies({ target: null });

    await expect(
      changeMemberRole(tenants, identity, 'tenant-1', ACTOR, 'm-ajena', { role: 'STAFF' }, CTX),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tenants.updateMembershipRole).not.toHaveBeenCalled();
  });

  it('responde 409 si la membresía cambió durante la operación', async () => {
    const { tenants, identity } = dependencies({ changed: 0 });

    await expect(
      changeMemberRole(tenants, identity, 'tenant-1', ACTOR, 'm-1', { role: 'ADMIN' }, CTX),
    ).rejects.toMatchObject({ status: 409, code: 'MEMBERSHIP_CONFLICT' });
    expect(identity.insertAudit).not.toHaveBeenCalled();
  });
});

describe('removeMember', () => {
  it('elimina la membresía con alcance por tenant y audita la baja', async () => {
    const { tenants, identity } = dependencies();

    await expect(removeMember(tenants, identity, 'tenant-1', ACTOR, 'm-1', CTX)).resolves.toEqual({
      ok: true,
    });

    expect(tenants.deleteMembership).toHaveBeenCalledWith('tenant-1', 'm-1');
    expect(identity.insertAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'membership.revoked',
        tenantId: 'tenant-1',
        entityId: 'm-1',
        metadata: { role: 'STAFF', userId: 'user-2' },
      }),
    );
  });

  it('no elimina la membresía OWNER', async () => {
    const { tenants, identity } = dependencies({
      target: { id: 'm-owner', userId: 'user-owner', role: 'OWNER' },
    });

    await expect(
      removeMember(tenants, identity, 'tenant-1', ACTOR, 'm-owner', CTX),
    ).rejects.toMatchObject({ status: 422, code: 'MEMBERSHIP_OWNER_PROTECTED' });
    expect(tenants.deleteMembership).not.toHaveBeenCalled();
  });

  it('responde 404 si la membresía es de otro tenant', async () => {
    const { tenants, identity } = dependencies({ target: null });

    await expect(
      removeMember(tenants, identity, 'tenant-1', ACTOR, 'm-ajena', CTX),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tenants.deleteMembership).not.toHaveBeenCalled();
  });
});
