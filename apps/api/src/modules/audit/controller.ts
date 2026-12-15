import type { Request, Response } from 'express';
import { auditLogExportQuerySchema, auditLogQuerySchema } from '@tienda-saas/validation';
import { safeAudit } from '../../lib/audit.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseQuery, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createAuditRepository } from './repository.js';
import { exportAuditLogs, listAuditLogs } from './service.js';

function requireTenantId(req: Request): string {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return tenant.tenantId;
}

function requireActor(req: Request): string {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return auth.userId;
}

export const listHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = requireTenantId(req);
  const query = parseQuery(auditLogQuerySchema, req.query);
  const result = await listAuditLogs(createAuditRepository(requireDb()), tenantId, query);
  res.status(200).json({ data: result });
});

// La exportación contiene IPs, actores y metadatos: se registra el evento sin
// volcar los filtros ni el archivo. El límite y el truncamiento los decide el
// servicio; la ruta ya exige OWNER/ADMIN y `no-store`.
export const exportHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = requireTenantId(req);
  const actorUserId = requireActor(req);
  const query = parseQuery(auditLogExportQuerySchema, req.query);
  const result = await exportAuditLogs(createAuditRepository(requireDb()), tenantId, query);
  await safeAudit(createIdentityRepository(requireDb()), {
    action: 'audit.exported',
    actorUserId,
    tenantId,
    entity: 'AuditLog',
    metadata: {
      rows: result.rows,
      truncated: result.truncated,
      action: query.action ?? null,
      from: query.from?.toISOString() ?? null,
      to: query.to?.toISOString() ?? null,
    },
    ipAddress: requestContext(req).ip,
  });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="auditoria-${stamp}.csv"`);
  res.setHeader('X-Export-Rows', String(result.rows));
  res.setHeader('X-Export-Truncated', String(result.truncated));
  res.status(200).send(result.csv);
});
