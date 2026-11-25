import type { Request, Response } from 'express';
import { auditLogQuerySchema } from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseQuery } from '../../lib/validation.js';
import { createAuditRepository } from './repository.js';
import { listAuditLogs } from './service.js';

export const listHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  const query = parseQuery(auditLogQuerySchema, req.query);
  const result = await listAuditLogs(createAuditRepository(requireDb()), tenant.tenantId, query);
  res.status(200).json({ data: result });
});
