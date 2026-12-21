import type { User } from '@prisma/client';
import type {
  MembershipCreateInput,
  MembershipOwnershipTransferInput,
  MembershipRoleUpdateInput,
  StoreCreateInput,
  StoreUpdateInput,
  TenantCreateInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import { OwnershipTransferConflict } from '../../lib/membership-invariants.js';
import { normalizeEmail } from '../../lib/normalize-email.js';
import { isOwnerMembershipViolation, isUniqueViolation } from '../../lib/prisma-errors.js';
import type { RequestContext } from '../../lib/validation.js';
import { AmbiguousEmailIdentityError, type IdentityRepository } from '../identity/repository.js';
import type { TenantsRepository } from './repository.js';

// B8.1-R2: si el índice parcial de OWNER es el que rechazó la escritura, la
// operación cambió de estado o se intentó crear un segundo dueño. Se traduce
// con los mismos contratos HTTP existentes; el error nunca se descarta.
function membershipWriteConflict(err: unknown): AppError | null {
  if (!isOwnerMembershipViolation(err)) {
    return null;
  }
  return new AppError(409, 'MEMBERSHIP_CONFLICT', 'La membresía cambió; volvé a intentar');
}

export async function createTenant(
  tenants: TenantsRepository,
  identity: IdentityRepository,
  input: TenantCreateInput,
  ownerUserId: string,
  ctx: RequestContext,
) {
  try {
    const tenant = await tenants.createTenantWithOwner(input, ownerUserId);
    await safeAudit(identity, {
      action: 'tenant.created',
      actorUserId: ownerUserId,
      tenantId: tenant.id,
      entity: 'Tenant',
      entityId: tenant.id,
      ipAddress: ctx.ip,
    });
    return tenant;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(409, 'TENANT_SLUG_TAKEN', 'El identificador del comercio ya existe');
    }
    throw err;
  }
}

export async function createStore(
  tenants: TenantsRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  input: StoreCreateInput,
  ctx: RequestContext,
) {
  try {
    const store = await tenants.createStore({ tenantId, ...input });
    await safeAudit(identity, {
      action: 'store.created',
      actorUserId,
      tenantId,
      entity: 'Store',
      entityId: store.id,
      ipAddress: ctx.ip,
    });
    return store;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(409, 'STORE_SLUG_TAKEN', 'El identificador de la tienda ya existe');
    }
    throw err;
  }
}

export async function updateStore(
  tenants: TenantsRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  storeId: string,
  input: StoreUpdateInput,
  ctx: RequestContext,
) {
  const existing = await tenants.findStore(tenantId, storeId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  const store = await tenants.updateStore(storeId, {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.themePreset !== undefined ? { themePreset: input.themePreset } : {}),
  });
  await safeAudit(identity, {
    action: 'store.updated',
    actorUserId,
    tenantId,
    entity: 'Store',
    entityId: store.id,
    ipAddress: ctx.ip,
    ...(input.themePreset !== undefined ? { metadata: { themePreset: input.themePreset } } : {}),
  });
  return store;
}

export async function addMember(
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  input: MembershipCreateInput,
  ctx: RequestContext,
) {
  let user: User | null;
  try {
    user = await identity.findUserByNormalizedEmail(normalizeEmail(input.email));
  } catch (err) {
    if (err instanceof AmbiguousEmailIdentityError) {
      throw new AppError(
        409,
        'EMAIL_IDENTITY_AMBIGUOUS',
        'No se pudo identificar unívocamente al usuario por email',
      );
    }
    throw err;
  }
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Usuario no encontrado');
  }
  try {
    const membership = await identity.createMembership({
      userId: user.id,
      tenantId,
      role: input.role,
    });
    await safeAudit(identity, {
      action: 'membership.granted',
      actorUserId,
      tenantId,
      entity: 'Membership',
      entityId: membership.id,
      ipAddress: ctx.ip,
    });
    return { membership, user };
  } catch (err) {
    // El alta nunca pide OWNER (Zod y el tipo lo impiden); si igual llegara a
    // violar el índice parcial, no se disfraza de "ya pertenece".
    const ownershipConflict = membershipWriteConflict(err);
    if (ownershipConflict) {
      throw ownershipConflict;
    }
    if (isUniqueViolation(err)) {
      throw new AppError(409, 'MEMBERSHIP_EXISTS', 'El usuario ya pertenece al comercio');
    }
    throw err;
  }
}

function serializeMembership(membership: {
  id: string;
  role: string;
  user: { id: string; email: string; name: string | null };
}) {
  return {
    id: membership.id,
    role: membership.role,
    user: membership.user,
  };
}

export async function listMembers(tenants: TenantsRepository, tenantId: string) {
  const memberships = await tenants.listMemberships(tenantId);
  return memberships.map(serializeMembership);
}

function protectedOwner(): never {
  throw new AppError(
    422,
    'MEMBERSHIP_OWNER_PROTECTED',
    'La propiedad del comercio no se modifica desde la gestión de equipo',
  );
}

function selfChange(): never {
  throw new AppError(
    422,
    'MEMBERSHIP_SELF_CHANGE',
    'No podés cambiar tu propia membresía desde el equipo',
  );
}

// Cambio de rol de un miembro. Solo se admiten ADMIN/STAFF (validado en el
// borde) y nunca se toca la membresía OWNER: la propiedad se cede únicamente
// con `transferOwnership`.
export async function changeMemberRole(
  tenants: TenantsRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  membershipId: string,
  input: MembershipRoleUpdateInput,
  ctx: RequestContext,
) {
  const target = await tenants.findMembership(tenantId, membershipId);
  if (!target) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  if (target.role === 'OWNER') {
    protectedOwner();
  }
  if (target.userId === actorUserId) {
    selfChange();
  }
  let changed: number;
  try {
    changed = await tenants.updateMembershipRole(tenantId, membershipId, input.role);
  } catch (err) {
    // B8.1-R2: el índice parcial puede rechazar la escritura si la membresía
    // pasó a OWNER entre la lectura y el update. Se responde conflicto, no 500.
    const ownershipConflict = membershipWriteConflict(err);
    if (ownershipConflict) {
      throw ownershipConflict;
    }
    throw err;
  }
  if (changed !== 1) {
    throw new AppError(409, 'MEMBERSHIP_CONFLICT', 'La membresía cambió; volvé a intentar');
  }
  const membership = await tenants.findMembershipWithUser(tenantId, membershipId);
  if (!membership) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  await safeAudit(identity, {
    action: 'membership.role_changed',
    actorUserId,
    tenantId,
    entity: 'Membership',
    entityId: membershipId,
    metadata: { previousRole: target.role, role: input.role },
    ipAddress: ctx.ip,
  });
  return serializeMembership(membership);
}

// Transferencia de propiedad (B8.1-R1). Solo el OWNER actual puede cederla a
// un ADMIN del mismo comercio. El email del destino se exige como confirmación
// explícita y el intercambio de roles es atómico: el comercio nunca queda sin
// dueño ni con dos. No se permite autotransferencia.
export async function transferOwnership(
  tenants: TenantsRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  membershipId: string,
  input: MembershipOwnershipTransferInput,
  ctx: RequestContext,
) {
  return tenants.transaction(async (tx) => {
    const target = await tenants.findMembershipWithUserTx(tx, tenantId, membershipId);
    if (!target) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    if (target.userId === actorUserId) {
      throw new AppError(
        422,
        'OWNERSHIP_SELF_TRANSFER',
        'No podés transferirte la propiedad a vos mismo',
      );
    }
    if (target.role !== 'ADMIN') {
      throw new AppError(
        422,
        'OWNERSHIP_TARGET_NOT_ADMIN',
        'La propiedad solo se transfiere a un administrador del comercio',
      );
    }
    if (target.user.email.trim().toLowerCase() !== input.email) {
      throw new AppError(
        422,
        'OWNERSHIP_CONFIRMATION_MISMATCH',
        'El email de confirmación no coincide con el administrador elegido',
      );
    }
    const actor = await tenants.findMembershipByUserTx(tx, tenantId, actorUserId);
    if (!actor || actor.role !== 'OWNER') {
      throw new AppError(
        403,
        'OWNERSHIP_ACTOR_NOT_OWNER',
        'Solo el dueño actual puede transferir la propiedad',
      );
    }
    try {
      await tenants.transferOwnershipTx(tx, tenantId, actor.id, membershipId);
    } catch (err) {
      if (err instanceof OwnershipTransferConflict) {
        throw new AppError(
          409,
          'OWNERSHIP_CONFLICT',
          'La membresía cambió; volvé a intentar la transferencia',
        );
      }
      throw err;
    }
    await identity.insertAuditTx(tx, {
      action: 'membership.ownership_transferred',
      actorUserId,
      tenantId,
      entity: 'Membership',
      entityId: membershipId,
      metadata: { previousOwnerUserId: actorUserId, newOwnerUserId: target.userId },
      ipAddress: ctx.ip,
    });
    return serializeMembership({ ...target, role: 'OWNER' });
  });
}

// Baja de un miembro. El OWNER no se elimina por este flujo para no dejar el
// comercio sin propietario. La fila se borra con alcance por tenant.
export async function removeMember(
  tenants: TenantsRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  membershipId: string,
  ctx: RequestContext,
) {
  const target = await tenants.findMembership(tenantId, membershipId);
  if (!target) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  if (target.role === 'OWNER') {
    protectedOwner();
  }
  if (target.userId === actorUserId) {
    selfChange();
  }
  const deleted = await tenants.deleteMembership(tenantId, membershipId);
  if (deleted !== 1) {
    throw new AppError(409, 'MEMBERSHIP_CONFLICT', 'La membresía cambió; volvé a intentar');
  }
  await safeAudit(identity, {
    action: 'membership.revoked',
    actorUserId,
    tenantId,
    entity: 'Membership',
    entityId: membershipId,
    metadata: { role: target.role, userId: target.userId },
    ipAddress: ctx.ip,
  });
  return { ok: true as const };
}
