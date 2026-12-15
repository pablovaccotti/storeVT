import type { Request, Response } from 'express';
import {
  membershipCreateSchema,
  membershipOwnershipTransferSchema,
  membershipRoleUpdateSchema,
  storeCreateSchema,
  storeUpdateSchema,
  tenantCreateSchema,
} from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createTenantsRepository } from './repository.js';
import {
  addMember,
  changeMemberRole,
  createStore,
  createTenant,
  listMembers,
  removeMember,
  transferOwnership,
  updateStore,
} from './service.js';

function repos() {
  const db = requireDb();
  return { db, identity: createIdentityRepository(db), tenants: createTenantsRepository(db) };
}

function requireAuthContext(req: Request) {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return auth;
}

function requireTenantContext(req: Request) {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return tenant;
}

export const mine = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const { identity } = repos();
  const memberships = await identity.listMembershipsByUser(auth.userId);
  res.status(200).json({
    data: {
      tenants: memberships.map((m) => ({
        id: m.tenant.id,
        name: m.tenant.name,
        slug: m.tenant.slug,
        status: m.tenant.status,
        role: m.role,
      })),
    },
  });
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const input = parseBody(tenantCreateSchema, req.body);
  const { identity, tenants } = repos();
  const tenant = await createTenant(tenants, identity, input, auth.userId, requestContext(req));
  res.status(201).json({ data: { tenant } });
});

export const get = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const { identity } = repos();
  const memberships = await identity.listMembershipsByUser(auth.userId);
  const found = memberships.find((m) => m.tenantId === tenant.tenantId);
  if (!found) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  res.status(200).json({
    data: {
      tenant: {
        id: found.tenant.id,
        name: found.tenant.name,
        slug: found.tenant.slug,
        status: found.tenant.status,
        role: found.role,
      },
    },
  });
});

export const listStores = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const { tenants } = repos();
  const stores = await tenants.listStores(tenant.tenantId);
  res.status(200).json({ data: { stores } });
});

export const createStoreHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(storeCreateSchema, req.body);
  const { identity, tenants } = repos();
  const store = await createStore(
    tenants,
    identity,
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(201).json({ data: { store } });
});

export const updateStoreHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = req.params['storeId'];
  if (typeof storeId !== 'string' || storeId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la tienda');
  }
  const input = parseBody(storeUpdateSchema, req.body);
  const { identity, tenants } = repos();
  const store = await updateStore(
    tenants,
    identity,
    tenant.tenantId,
    auth.userId,
    storeId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { store } });
});

function membershipIdParam(req: Request): string {
  const membershipId = req.params['membershipId'];
  if (typeof membershipId !== 'string' || membershipId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la membresía');
  }
  return membershipId;
}

export const listMemberships = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const { tenants } = repos();
  const memberships = await listMembers(tenants, tenant.tenantId);
  res.status(200).json({ data: { memberships } });
});

export const addMemberHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(membershipCreateSchema, req.body);
  const { identity } = repos();
  const { membership, user } = await addMember(
    identity,
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(201).json({
    data: {
      membership: {
        id: membership.id,
        role: membership.role,
        user: { id: user.id, email: user.email, name: user.name },
      },
    },
  });
});

export const updateMembershipHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const membershipId = membershipIdParam(req);
  const input = parseBody(membershipRoleUpdateSchema, req.body);
  const { identity, tenants } = repos();
  const membership = await changeMemberRole(
    tenants,
    identity,
    tenant.tenantId,
    auth.userId,
    membershipId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { membership } });
});

export const transferOwnershipHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const membershipId = membershipIdParam(req);
  const input = parseBody(membershipOwnershipTransferSchema, req.body);
  const { identity, tenants } = repos();
  const membership = await transferOwnership(
    tenants,
    identity,
    tenant.tenantId,
    auth.userId,
    membershipId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { membership } });
});

export const removeMembershipHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const membershipId = membershipIdParam(req);
  const { identity, tenants } = repos();
  await removeMember(
    tenants,
    identity,
    tenant.tenantId,
    auth.userId,
    membershipId,
    requestContext(req),
  );
  res.status(200).json({ data: { ok: true } });
});
