import type { Request, Response } from 'express';
import {
  movementQuerySchema,
  stockAdjustSchema,
  stockInboundSchema,
  stockOutboundSchema,
} from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseBody, parseQuery, requestContext } from '../../lib/validation.js';
import {
  adjustStock,
  inboundStock,
  inventoryDeps,
  listMovements,
  outboundStock,
  stockAlerts,
} from './inventory-service.js';

function requireAuthContext(req: Request) {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return auth;
}

function requireTenantContext(req: Request) {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return tenant;
}

export const inboundHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(stockInboundSchema, req.body);
  const { movement, replayed } = await inboundStock(
    inventoryDeps(),
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(replayed ? 200 : 201).json({ data: { movement, replayed } });
});

export const outboundHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(stockOutboundSchema, req.body);
  const { movement, replayed } = await outboundStock(
    inventoryDeps(),
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(replayed ? 200 : 201).json({ data: { movement, replayed } });
});

export const adjustHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(stockAdjustSchema, req.body);
  const { movement, replayed } = await adjustStock(
    inventoryDeps(),
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(replayed ? 200 : 201).json({ data: { movement, replayed } });
});

export const listMovementsHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const query = parseQuery(movementQuerySchema, req.query);
  const result = await listMovements(inventoryDeps(), tenant.tenantId, query);
  res.status(200).json({ data: result });
});

export const alertsHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const result = await stockAlerts(inventoryDeps(), tenant.tenantId);
  res.status(200).json({ data: result });
});
