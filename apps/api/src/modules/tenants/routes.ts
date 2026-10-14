import { Router } from 'express';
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

tenantsRouter.get(
  '/tenants/:tenantId/memberships',
  requireAuth,
  requireTenant,
  requireRole('OWNER', 'ADMIN'),
  controller.listMemberships,
);
tenantsRouter.post(
  '/tenants/:tenantId/memberships',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER'),
  controller.addMemberHandler,
);
