import { Prisma } from '@prisma/client';
import type {
  MembershipCreateInput,
  MembershipRoleUpdateInput,
  StoreCreateInput,
  StoreUpdateInput,
  TenantCreateInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { TenantsRepository } from './repository.js';

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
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
    if (isUniqueConflict(err)) {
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
    if (isUniqueConflict(err)) {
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
  });
  await safeAudit(identity, {
    action: 'store.updated',
    actorUserId,
    tenantId,
    entity: 'Store',
    entityId: store.id,
    ipAddress: ctx.ip,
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
  const user = await identity.findUserByEmail(input.email);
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
    if (isUniqueConflict(err)) {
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
// borde) y nunca se toca la membresía OWNER: la transferencia de propiedad
// requiere un flujo explícito que todavía no está definido.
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
  const changed = await tenants.updateMembershipRole(tenantId, membershipId, input.role);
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
