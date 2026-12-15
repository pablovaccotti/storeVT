import { Router } from 'express';
import { noStore } from '../../lib/no-store.js';
import { requireAuth, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';

// Reportes operativos (B7.3f). Solo lectura para OWNER/ADMIN; STAFF no accede
// a las agregaciones del comercio. Las respuestas no llevan datos personales,
// pero se marcan `no-store` para no cachear información de operación.
export const reportsRouter = Router();

export const REPORT_READ_ROLES = ['OWNER', 'ADMIN'] as const;

const read = [noStore, requireAuth, requireTenant, requireRole(...REPORT_READ_ROLES)] as const;

reportsRouter.get('/tenants/:tenantId/reports/operations', ...read, controller.operationsHandler);
