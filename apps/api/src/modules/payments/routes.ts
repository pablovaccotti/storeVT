import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

// Configuración de métodos de pago manuales por tienda. El tenant/store se
// valida en el servidor; nunca se aceptan métodos no soportados.
export const paymentRouter = Router();

const admin = [noStore, requireAuth, requireTenant, requireRole('OWNER', 'ADMIN')] as const;

paymentRouter.get('/tenants/:tenantId/stores/:storeId/payment', ...admin, controller.getHandler);

paymentRouter.put(
  '/tenants/:tenantId/stores/:storeId/payment',
  ...admin,
  requireCsrf,
  controller.updateSettingsHandler,
);
