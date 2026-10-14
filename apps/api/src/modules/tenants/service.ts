import { Prisma } from '@prisma/client';
import type {
  MembershipCreateInput,
  StoreCreateInput,
  StoreUpdateInput,
  TenantCreateInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { getLogger } from '../../lib/logger.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { TenantsRepository } from './repository.js';

async function safeAudit(
  repo: IdentityRepository,
  data: Parameters<IdentityRepository['insertAudit']>[0],
): Promise<void> {
  try {
    await repo.insertAudit(data);
  } catch (err) {
    getLogger().warn({ err, action: data.action }, 'No se pudo registrar el evento de auditoría');
  }
}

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
