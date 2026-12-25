import type { Request, Response } from 'express';
import {
  adminOrderCancelSchema,
  adminOrderFilterSchema,
  adminOrderQuerySchema,
  adminOrderStatusChangeSchema,
  adminOrderTransferRejectSchema,
  shipmentEventInputSchema,
  shipmentUpdateSchema,
} from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, parseQuery, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createAdminOrderRepository } from './repository.js';
import {
  addAdminShipmentEvent,
  cancelAdminOrder,
  changeAdminOrderStatus,
  collectAdminCash,
  confirmAdminTransfer,
  exportAdminOrders,
  exportAuditMetadata,
  getAdminOrder,
  getAdminOrderSummary,
  listAdminOrders,
  rejectAdminTransfer,
  updateAdminShipment,
} from './service.js';

function requireTenantContext(req: Request) {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return tenant;
}

function requireActor(req: Request): string {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return auth.userId;
}

function requireOrderId(req: Request): string {
  const orderId = req.params['orderId'];
  if (typeof orderId !== 'string' || orderId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador del pedido');
  }
  return orderId;
}

export const listHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const query = parseQuery(adminOrderQuerySchema, req.query);
  const result = await listAdminOrders(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    query,
  );
  res.status(200).json({ data: result });
});

export const summaryHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const result = await getAdminOrderSummary(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
  );
  res.status(200).json({ data: result });
});

// Exportación CSV con los mismos filtros del listado. `noStore` se aplica en la
// ruta; acá se informa el truncamiento y la cantidad para que el panel avise.
export const exportHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const filter = parseQuery(adminOrderFilterSchema, req.query);
  const result = await exportAdminOrders(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    filter,
  );
  // La exportación contiene datos personales: queda registrada sin volcar la
  // búsqueda ni el archivo. Si la auditoría falla, `safeAudit` solo advierte.
  await safeAudit(createIdentityRepository(requireDb()), {
    action: 'order.exported',
    actorUserId,
    tenantId: tenant.tenantId,
    entity: 'Order',
    metadata: exportAuditMetadata(filter, result),
    ipAddress: requestContext(req).ip,
  });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="pedidos-${stamp}.csv"`);
  res.setHeader('X-Export-Rows', String(result.rows));
  res.setHeader('X-Export-Truncated', String(result.truncated));
  res.status(200).send(result.csv);
});

export const getHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const orderId = requireOrderId(req);
  const result = await getAdminOrder(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
  );
  res.status(200).json({ data: result });
});

export const cancelHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const input = parseBody(adminOrderCancelSchema, req.body);
  const result = await cancelAdminOrder(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
    input,
  );
  res.status(200).json({ data: result });
});

export const statusHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const input = parseBody(adminOrderStatusChangeSchema, req.body);
  const result = await changeAdminOrderStatus(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
    input,
  );
  res.status(200).json({ data: result });
});

export const collectCashHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const result = await collectAdminCash(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
  );
  res.status(200).json({ data: result });
});

export const confirmTransferHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const result = await confirmAdminTransfer(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
  );
  res.status(200).json({ data: result });
});

export const rejectTransferHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const input = parseBody(adminOrderTransferRejectSchema, req.body);
  const result = await rejectAdminTransfer(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
    input,
  );
  res.status(200).json({ data: result });
});

export const updateShipmentHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const input = parseBody(shipmentUpdateSchema, req.body);
  const result = await updateAdminShipment(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
    input,
  );
  res.status(200).json({ data: result });
});

export const addShipmentEventHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const actorUserId = requireActor(req);
  const orderId = requireOrderId(req);
  const input = parseBody(shipmentEventInputSchema, req.body);
  const result = await addAdminShipmentEvent(
    createAdminOrderRepository(requireDb()),
    tenant.tenantId,
    orderId,
    actorUserId,
    input,
  );
  res.status(200).json({ data: result });
});
