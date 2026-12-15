import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

// Carritos abandonados (B5.3/B5.4a). El barrido es una mutación OWNER/ADMIN con
// CSRF; el listado y el resumen son de solo lectura para los mismos roles. STAFF
// no accede al panel. Todas las respuestas llevan `no-store`.
export const abandonedRouter = Router();

export const ABANDONED_READ_ROLES = ['OWNER', 'ADMIN'] as const;

const read = [noStore, requireAuth, requireTenant, requireRole(...ABANDONED_READ_ROLES)] as const;
const manage = [
  noStore,
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
] as const;

abandonedRouter.get(
  '/tenants/:tenantId/stores/:storeId/abandoned-carts/summary',
  ...read,
  controller.summaryHandler,
);
abandonedRouter.get(
  '/tenants/:tenantId/stores/:storeId/abandoned-carts',
  ...read,
  controller.listHandler,
);
abandonedRouter.post(
  '/tenants/:tenantId/stores/:storeId/abandoned-carts/scan',
  ...manage,
  controller.scanHandler,
);
abandonedRouter.get(
  '/tenants/:tenantId/stores/:storeId/abandoned-carts/:cartId/recovery-attempts',
  ...read,
  controller.recoveryHistoryHandler,
);
abandonedRouter.post(
  '/tenants/:tenantId/stores/:storeId/abandoned-carts/:cartId/recovery-attempts',
  ...manage,
  controller.createRecoveryAttemptHandler,
);
abandonedRouter.post(
  '/tenants/:tenantId/stores/:storeId/abandoned-carts/:cartId/recovery-attempts/:attemptId/notifications/:notificationId/resolve',
  ...manage,
  controller.resolveAmbiguousNotificationHandler,
);
