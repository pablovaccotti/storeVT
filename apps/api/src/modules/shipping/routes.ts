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

// Prueba de cobertura para una dirección completa. Es solo lectura, pero usa
// POST con cuerpo para no exponer calle, altura ni dirección en la URL/logs.
// Se exige CSRF por ser un POST autenticado del panel.
shippingRouter.post(
  '/tenants/:tenantId/stores/:storeId/shipping/coverage',
  ...admin,
  requireCsrf,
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

shippingRouter.post(
  '/tenants/:tenantId/stores/:storeId/shipping/rates',
  ...admin,
  requireCsrf,
  controller.createRateRuleHandler,
);

shippingRouter.put(
  '/tenants/:tenantId/stores/:storeId/shipping/rates/:rateId',
  ...admin,
  requireCsrf,
  controller.updateRateRuleHandler,
);

shippingRouter.delete(
  '/tenants/:tenantId/stores/:storeId/shipping/rates/:rateId',
  ...admin,
  requireCsrf,
  controller.deactivateRateRuleHandler,
);

shippingRouter.put(
  '/tenants/:tenantId/stores/:storeId/shipping/carriers/:provider',
  ...admin,
  requireCsrf,
  controller.updateCarrierHandler,
);

// Geografía oficial para el selector progresivo y cotizaciones manuales Zona 4.
// Las mutaciones exigen CSRF; el enlace con token se devuelve una única vez.
shippingRouter.get(
  '/tenants/:tenantId/stores/:storeId/shipping/geography',
  ...admin,
  controller.geographyHandler,
);
shippingRouter.get(
  '/tenants/:tenantId/stores/:storeId/shipping/quotes',
  ...admin,
  controller.listQuotesHandler,
);
shippingRouter.get(
  '/tenants/:tenantId/stores/:storeId/shipping/quotes/:quoteId',
  ...admin,
  controller.getQuoteHandler,
);
shippingRouter.put(
  '/tenants/:tenantId/stores/:storeId/shipping/quotes/:quoteId',
  ...admin,
  requireCsrf,
  controller.quoteManualQuoteHandler,
);
shippingRouter.post(
  '/tenants/:tenantId/stores/:storeId/shipping/quotes/:quoteId/link',
  ...admin,
  requireCsrf,
  controller.rotateQuoteLinkHandler,
);
shippingRouter.post(
  '/tenants/:tenantId/stores/:storeId/shipping/quotes/:quoteId/invalidate',
  ...admin,
  requireCsrf,
  controller.invalidateManualQuoteHandler,
);
