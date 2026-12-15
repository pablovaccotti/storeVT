import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

export const tenantsRouter = Router();

tenantsRouter.get('/tenants/mine', requireAuth, controller.mine);
tenantsRouter.post('/tenants', requireAuth, requireCsrf, controller.create);

tenantsRouter.get('/tenants/:tenantId', requireAuth, requireTenant, controller.get);

tenantsRouter.get('/tenants/:tenantId/stores', requireAuth, requireTenant, controller.listStores);
tenantsRouter.post(
  '/tenants/:tenantId/stores',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.createStoreHandler,
);
tenantsRouter.patch(
  '/tenants/:tenantId/stores/:storeId',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.updateStoreHandler,
);

// El equipo devuelve emails: todas las respuestas llevan `no-store`. Solo el
// OWNER modifica membresías; ADMIN puede consultarlas.
tenantsRouter.get(
  '/tenants/:tenantId/memberships',
  noStore,
  requireAuth,
  requireTenant,
  requireRole('OWNER', 'ADMIN'),
  controller.listMemberships,
);
tenantsRouter.post(
  '/tenants/:tenantId/memberships',
  noStore,
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER'),
  controller.addMemberHandler,
);
tenantsRouter.patch(
  '/tenants/:tenantId/memberships/:membershipId',
  noStore,
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER'),
  controller.updateMembershipHandler,
);
tenantsRouter.post(
  '/tenants/:tenantId/memberships/:membershipId/ownership',
  noStore,
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER'),
  controller.transferOwnershipHandler,
);
tenantsRouter.delete(
  '/tenants/:tenantId/memberships/:membershipId',
  noStore,
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER'),
  controller.removeMembershipHandler,
);
