import { Router } from 'express';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

export const catalogRouter = Router();

catalogRouter.get(
  '/tenants/:tenantId/categories',
  requireAuth,
  requireTenant,
  controller.listCategories,
);
catalogRouter.post(
  '/tenants/:tenantId/categories',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.createCategoryHandler,
);
catalogRouter.patch(
  '/tenants/:tenantId/categories/:categoryId',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.updateCategoryHandler,
);
catalogRouter.delete(
  '/tenants/:tenantId/categories/:categoryId',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.deleteCategoryHandler,
);
