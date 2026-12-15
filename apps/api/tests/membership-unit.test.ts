import { describe, expect, it, vi } from 'vitest';
import {
  AmbiguousEmailIdentityError,
  type IdentityRepository,
} from '../src/modules/identity/repository.js';
import {
  DuplicateOwnerError,
  MembershipRoleNotAllowedError,
  OWNER_MEMBERSHIP_INDEX,
  OwnershipTransferConflict,
  assertAssignableRole,
} from '../src/lib/membership-invariants.js';
import type { TenantsRepository } from '../src/modules/tenants/repository.js';
import {
  addMember,
  changeMemberRole,
  removeMember,
  transferOwnership,
} from '../src/modules/tenants/service.js';
import { prismaUniqueViolation } from './helpers.js';

const CTX = { ip: '127.0.0.1', userAgent: 'vitest' };
const ACTOR = 'user-owner';

// Unit tests: repositorios y auditoría se simulan; no requieren PostgreSQL.
function dependencies(
  overrides: {
    target?: { id: string; userId: string; role: 'OWNER' | 'ADMIN' | 'STAFF' } | null;
    updated?: {
      id: string;
      userId?: string;
      role: string;
      user: { id: string; email: string; name: string | null };
    } | null;
    actor?: { id: string; userId: string; role: 'OWNER' | 'ADMIN' | 'STAFF' } | null;
    transferError?: Error;
    auditError?: Error;
    roleError?: Error;
    changed?: number;
  } = {},
) {
  const target =
    'target' in overrides
      ? overrides.target
      : { id: 'm-1', userId: 'user-2', role: 'STAFF' as const };
  const tx = { kind: 'transaction-client' };
  const txTarget =
    'updated' in overrides
      ? overrides.updated && {
          ...overrides.updated,
          userId: overrides.updated.userId ?? overrides.updated.user.id,
        }
      : {
          id: 'm-1',
          userId: 'user-2',
          role: 'ADMIN',
          user: { id: 'user-2', email: 'persona@n.local', name: 'Persona' },
        };
  const txActor =
    'actor' in overrides ? overrides.actor : { id: 'm-owner', userId: ACTOR, role: 'OWNER' };
  const tenants = {
    transaction: vi.fn().mockImplementation((fn: (client: unknown) => unknown) => fn(tx)),
    findMembership: vi.fn().mockResolvedValue(target),
    updateMembershipRole: overrides.roleError
      ? vi.fn().mockRejectedValue(overrides.roleError)
      : vi.fn().mockResolvedValue(overrides.changed ?? 1),
    findMembershipWithUser: vi.fn().mockResolvedValue(
      'updated' in overrides
        ? overrides.updated
        : {
            id: 'm-1',
            role: 'ADMIN',
            user: { id: 'user-2', email: 'persona@n.local', name: 'Persona' },
          },
    ),
    findMembershipWithUserTx: vi.fn().mockResolvedValue(txTarget),
    findMembershipByUserTx: vi.fn().mockResolvedValue(txActor),
    findMembershipByUser: vi
      .fn()
      .mockResolvedValue(
        'actor' in overrides ? overrides.actor : { id: 'm-owner', userId: ACTOR, role: 'OWNER' },
      ),
    transferOwnershipTx: overrides.transferError
      ? vi.fn().mockRejectedValue(overrides.transferError)
      : vi.fn().mockResolvedValue(undefined),
    transferOwnership: overrides.transferError
      ? vi.fn().mockRejectedValue(overrides.transferError)
      : vi.fn().mockResolvedValue(undefined),
    deleteMembership: vi.fn().mockResolvedValue(overrides.changed ?? 1),
  } as unknown as TenantsRepository;
  const identity = {
    insertAudit: overrides.auditError
      ? vi.fn().mockRejectedValue(overrides.auditError)
      : vi.fn().mockResolvedValue(undefined),
    insertAuditTx: overrides.auditError
      ? vi.fn().mockRejectedValue(overrides.auditError)
      : vi.fn().mockResolvedValue(undefined),
  } as unknown as IdentityRepository;
  return { tenants, identity, tx };
}

describe('addMember', () => {
  it('busca identidades con email normalizado y conserva el email histórico', async () => {
    const user = { id: 'user-historico', email: '  Miembro@Example.test  ', name: null };
    const membership = { id: 'membership-1', tenantId: 'tenant-1', userId: user.id, role: 'ADMIN' };
    const findUserByNormalizedEmail = vi.fn().mockResolvedValue(user);
    const createMembership = vi.fn().mockResolvedValue(membership);
    const insertAudit = vi.fn().mockResolvedValue(undefined);
    const identity = {
      findUserByNormalizedEmail,
      createMembership,
      insertAudit,
    } as unknown as IdentityRepository;

    const result = await addMember(
      identity,
      'tenant-1',
      ACTOR,
      { email: '  MIEMBRO@EXAMPLE.TEST  ', role: 'ADMIN' },
      CTX,
    );

    expect(findUserByNormalizedEmail).toHaveBeenCalledWith('miembro@example.test');
    expect(createMembership).toHaveBeenCalledWith({
      userId: user.id,
      tenantId: 'tenant-1',
      role: 'ADMIN',
    });
    expect(result.user.email).toBe(user.email);
  });

  it('aborta ante identidades ambiguas sin crear membresía ni auditar el alta', async () => {
    const findUserByNormalizedEmail = vi.fn().mockRejectedValue(new AmbiguousEmailIdentityError());
    const createMembership = vi.fn();
    const insertAudit = vi.fn();
    const identity = {
      findUserByNormalizedEmail,
      createMembership,
      insertAudit,
    } as unknown as IdentityRepository;

    await expect(
      addMember(
        identity,
        'tenant-1',
        ACTOR,
        { email: '  miembro@example.test ', role: 'STAFF' },
        CTX,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'EMAIL_IDENTITY_AMBIGUOUS' });
    expect(createMembership).not.toHaveBeenCalled();
    expect(insertAudit).not.toHaveBeenCalled();
  });
});

describe('changeMemberRole', () => {
  it('cambia el rol dentro del tenant y registra la auditoría', async () => {
    const { tenants, identity, tx } = dependencies();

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

  it('no traduce un P2002 ambiguo de tenantId a conflicto de OWNER', async () => {
    const error = prismaUniqueViolation({ target: ['tenantId'] });
    const { tenants, identity } = dependencies({
      roleError: error,
    });

    await expect(
      changeMemberRole(tenants, identity, 'tenant-1', ACTOR, 'm-1', { role: 'ADMIN' }, CTX),
    ).rejects.toBe(error);
    expect(identity.insertAudit).not.toHaveBeenCalled();
  });

  it('traduce el nombre inequívoco del índice OWNER a 409', async () => {
    const { tenants, identity } = dependencies({
      roleError: prismaUniqueViolation({ target: [OWNER_MEMBERSHIP_INDEX] }),
    });

    await expect(
      changeMemberRole(tenants, identity, 'tenant-1', ACTOR, 'm-1', { role: 'ADMIN' }, CTX),
    ).rejects.toMatchObject({ status: 409, code: 'MEMBERSHIP_CONFLICT' });
    expect(identity.insertAudit).not.toHaveBeenCalled();
  });
});

describe('transferOwnership', () => {
  const input = { email: 'persona@n.local' };

  it('transfiere la propiedad a un ADMIN y audita el cambio', async () => {
    const { tenants, identity, tx } = dependencies();

    const membership = await transferOwnership(
      tenants,
      identity,
      'tenant-1',
      ACTOR,
      'm-1',
      input,
      CTX,
    );

    expect(membership).toMatchObject({ id: 'm-1', role: 'OWNER' });
    expect(tenants.transferOwnershipTx).toHaveBeenCalledWith(tx, 'tenant-1', 'm-owner', 'm-1');
    expect(identity.insertAuditTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'membership.ownership_transferred',
        actorUserId: ACTOR,
        tenantId: 'tenant-1',
        entityId: 'm-1',
        metadata: { previousOwnerUserId: ACTOR, newOwnerUserId: 'user-2' },
      }),
    );
  });

  it('responde 404 si la membresía no pertenece al tenant', async () => {
    const { tenants, identity } = dependencies({ updated: null });

    await expect(
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-ajena', input, CTX),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tenants.transferOwnershipTx).not.toHaveBeenCalled();
  });

  it('solo transfiere a un ADMIN', async () => {
    const { tenants, identity } = dependencies({
      updated: {
        id: 'm-1',
        role: 'STAFF',
        user: { id: 'user-2', email: 'persona@n.local', name: 'Persona' },
      },
    });

    await expect(
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-1', input, CTX),
    ).rejects.toMatchObject({ status: 422, code: 'OWNERSHIP_TARGET_NOT_ADMIN' });
    expect(tenants.transferOwnershipTx).not.toHaveBeenCalled();
  });

  it('exige que el email de confirmación coincida', async () => {
    const { tenants, identity } = dependencies();

    await expect(
      transferOwnership(
        tenants,
        identity,
        'tenant-1',
        ACTOR,
        'm-1',
        { email: 'otra@n.local' },
        CTX,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'OWNERSHIP_CONFIRMATION_MISMATCH' });
    expect(tenants.transferOwnershipTx).not.toHaveBeenCalled();
  });

  it('no permite transferirse la propiedad a uno mismo', async () => {
    const { tenants, identity } = dependencies({
      updated: {
        id: 'm-owner',
        role: 'ADMIN',
        user: { id: ACTOR, email: 'duenio@n.local', name: 'Dueño' },
      },
    });

    await expect(
      transferOwnership(
        tenants,
        identity,
        'tenant-1',
        ACTOR,
        'm-owner',
        { email: 'duenio@n.local' },
        CTX,
      ),
    ).rejects.toMatchObject({ status: 422, code: 'OWNERSHIP_SELF_TRANSFER' });
    expect(tenants.transferOwnershipTx).not.toHaveBeenCalled();
  });

  it('solo el OWNER actual puede transferir', async () => {
    const { tenants, identity } = dependencies({
      actor: { id: 'm-admin', userId: ACTOR, role: 'ADMIN' },
    });

    await expect(
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-1', input, CTX),
    ).rejects.toMatchObject({ status: 403, code: 'OWNERSHIP_ACTOR_NOT_OWNER' });
    expect(tenants.transferOwnershipTx).not.toHaveBeenCalled();
  });

  it('responde 409 si la membresía cambió durante la transacción', async () => {
    const { tenants, identity } = dependencies({
      transferError: new OwnershipTransferConflict(),
    });

    await expect(
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-1', input, CTX),
    ).rejects.toMatchObject({ status: 409, code: 'OWNERSHIP_CONFLICT' });
    expect(identity.insertAuditTx).not.toHaveBeenCalled();
  });

  it('resuelve una única transferencia cuando dos reclamos concurrentes compiten', async () => {
    const { tenants, identity } = dependencies();
    vi.mocked(tenants.transferOwnershipTx)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new OwnershipTransferConflict());

    const outcomes = await Promise.allSettled([
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-1', input, CTX),
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-1', input, CTX),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
    expect(rejected?.status).toBe('rejected');
    if (rejected?.status === 'rejected') {
      expect(rejected.reason).toMatchObject({
        status: 409,
        code: 'OWNERSHIP_CONFLICT',
      });
    }
    expect(identity.insertAuditTx).toHaveBeenCalledTimes(1);
  });

  it('propaga el fallo de auditoría crítica para que la transacción haga rollback', async () => {
    const auditError = new Error('fallo al insertar auditoría');
    const { tenants, identity, tx } = dependencies({ auditError });

    await expect(
      transferOwnership(tenants, identity, 'tenant-1', ACTOR, 'm-1', input, CTX),
    ).rejects.toBe(auditError);

    expect(tenants.transferOwnershipTx).toHaveBeenCalledWith(tx, 'tenant-1', 'm-owner', 'm-1');
    expect(identity.insertAuditTx).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'membership.ownership_transferred' }),
    );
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

// B8.1-R2: reglas que no dependen de la base. La garantía de PostgreSQL se
// prueba en `membership-owner-invariant.test.ts`.
describe('invariantes de membresía', () => {
  it('OWNER no se asigna por alta ni por cambio de rol', () => {
    expect(() => assertAssignableRole('OWNER')).toThrow(MembershipRoleNotAllowedError);
    expect(() => assertAssignableRole('ADMIN')).not.toThrow();
    expect(() => assertAssignableRole('STAFF')).not.toThrow();
  });

  it('el conflicto de dueño identifica el tenant afectado', () => {
    expect(new DuplicateOwnerError('tenant-1')).toMatchObject({
      tenantId: 'tenant-1',
      name: 'DuplicateOwnerError',
    });
  });
});
