import type { Request, Response } from 'express';
import { operationsReportQuerySchema } from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseQuery } from '../../lib/validation.js';
import { createReportsRepository } from './repository.js';
import { getOperationsReport, type ReportStore } from './service.js';

function requireTenantContext(req: Request) {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return tenant;
}

// La tienda se resuelve por `id + tenantId`: un identificador ajeno responde
// 404 sin revelar si existe en otro comercio. Si no se envía, el reporte
// abarca todas las tiendas del tenant autenticado.
async function resolveStore(
  tenantId: string,
  storeId: string | undefined,
): Promise<ReportStore | null> {
  if (!storeId) {
    return null;
  }
  const store = await requireDb().store.findFirst({
    where: { id: storeId, tenantId },
    select: { id: true, name: true },
  });
  if (!store) {
    throw new AppError(404, 'STORE_NOT_FOUND', 'Tienda no encontrada');
  }
  return store;
}

export const operationsHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const query = parseQuery(operationsReportQuerySchema, req.query);
  const store = await resolveStore(tenant.tenantId, query.storeId);
  const result = await getOperationsReport(
    createReportsRepository(requireDb()),
    tenant.tenantId,
    query,
    store,
  );
  res.status(200).json({ data: result });
});
