import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

// Auditoría visible (B8.1): solo lectura y solo OWNER/ADMIN. STAFF no puede
// ver IPs, actores ni metadatos de acciones administrativas. El alcance por
// tenant lo aplica auth y lo repite el repositorio.
export const auditRouter = Router();

const read = [noStore, requireAuth, requireTenant, requireRole('OWNER', 'ADMIN')] as const;

auditRouter.get('/tenants/:tenantId/audit/export', ...read, controller.exportHandler);
auditRouter.get('/tenants/:tenantId/audit', ...read, controller.listHandler);
