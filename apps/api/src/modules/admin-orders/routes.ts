import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

// Lectura de pedidos del comercio (B7.3a) y acciones administrativas
// (B7.3b). El alcance tenant se valida en auth; STAFF conserva solo lectura.
// Todas las respuestas contienen datos personales del comprador: se prohíbe
// almacenarlas en caches.
export const adminOrdersRouter = Router();

const read = [noStore, requireAuth, requireTenant, requireRole('OWNER', 'ADMIN', 'STAFF')] as const;
const manage = [
  noStore,
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
] as const;

adminOrdersRouter.get('/tenants/:tenantId/orders', ...read, controller.listHandler);
// Deben declararse antes de `/:orderId` para que no se interpreten como
// identificadores de pedido.
adminOrdersRouter.get('/tenants/:tenantId/orders/summary', ...read, controller.summaryHandler);
adminOrdersRouter.get('/tenants/:tenantId/orders/export', ...read, controller.exportHandler);
adminOrdersRouter.get('/tenants/:tenantId/orders/:orderId', ...read, controller.getHandler);

adminOrdersRouter.post(
  '/tenants/:tenantId/orders/:orderId/cancel',
  ...manage,
  controller.cancelHandler,
);
adminOrdersRouter.post(
  '/tenants/:tenantId/orders/:orderId/status',
  ...manage,
  controller.statusHandler,
);
adminOrdersRouter.post(
  '/tenants/:tenantId/orders/:orderId/payment/cash/collect',
  ...manage,
  controller.collectCashHandler,
);
adminOrdersRouter.post(
  '/tenants/:tenantId/orders/:orderId/payment/transfer/confirm',
  ...manage,
  controller.confirmTransferHandler,
);
adminOrdersRouter.post(
  '/tenants/:tenantId/orders/:orderId/payment/transfer/reject',
  ...manage,
  controller.rejectTransferHandler,
);

adminOrdersRouter.put(
  '/tenants/:tenantId/orders/:orderId/shipment',
  ...manage,
  controller.updateShipmentHandler,
);
adminOrdersRouter.post(
  '/tenants/:tenantId/orders/:orderId/shipment/events',
  ...manage,
  controller.addShipmentEventHandler,
);
