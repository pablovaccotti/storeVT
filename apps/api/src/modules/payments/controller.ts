import type { Request, Response } from 'express';
import { storePaymentSettingsInputSchema } from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createPaymentRepository } from './repository.js';
import { getPaymentAdmin, updatePaymentSettings } from './service.js';

function repos() {
  const db = requireDb();
  return {
    identity: createIdentityRepository(db),
    payment: createPaymentRepository(db),
  };
}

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

function param(req: Request, name: string, message: string): string {
  const value = req.params[name];
  if (typeof value !== 'string' || value.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }
  return value;
}

export const getHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const { payment } = repos();
  const data = await getPaymentAdmin(payment, tenant.tenantId, storeId);
  res.status(200).json({ data });
});

export const updateSettingsHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const input = parseBody(storePaymentSettingsInputSchema, req.body);
  const { identity, payment } = repos();
  const settings = await updatePaymentSettings(
    payment,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { settings } });
});
