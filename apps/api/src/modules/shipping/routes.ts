import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

// Configuración de envíos por tienda. El alcance tenant/store se valida en
// auth + servicio; el frontend nunca autoriza por sí mismo. Las respuestas son
// datos operativos del comercio: no se cachean.
export const shippingRouter = Router();

const admin = [noStore, requireAuth, requireTenant, requireRole('OWNER', 'ADMIN')] as const;

shippingRouter.get('/tenants/:tenantId/stores/:storeId/shipping', ...admin, controller.getHandler);

// Prueba de cobertura para una dirección (solo lectura, sin CSRF).
shippingRouter.get(
  '/tenants/:tenantId/stores/:storeId/shipping/coverage',
  ...admin,
  controller.coverageHandler,
);

shippingRouter.put(
  '/tenants/:tenantId/stores/:storeId/shipping',
  ...admin,
  requireCsrf,
  controller.updateSettingsHandler,
);

shippingRouter.post(
  '/tenants/:tenantId/stores/:storeId/shipping/zones',
  ...admin,
  requireCsrf,
  controller.createZoneHandler,
);

shippingRouter.put(
  '/tenants/:tenantId/stores/:storeId/shipping/zones/:zoneId',
  ...admin,
  requireCsrf,
  controller.updateZoneHandler,
);
