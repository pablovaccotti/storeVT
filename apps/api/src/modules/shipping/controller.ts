import type { Request, Response } from 'express';
import {
  shippingCoveragePreviewSchema,
  shippingSettingsSchema,
  shippingZoneInputSchema,
} from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createShippingRepository } from './repository.js';
import {
  createShippingZone,
  getShippingAdmin,
  previewShippingCoverage,
  updateShippingSettings,
  updateShippingZone,
} from './service.js';

function repos() {
  const db = requireDb();
  return {
    identity: createIdentityRepository(db),
    shipping: createShippingRepository(db),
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
  const { shipping } = repos();
  const data = await getShippingAdmin(shipping, tenant.tenantId, storeId);
  res.status(200).json({ data });
});

export const coverageHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  // La dirección viaja en el cuerpo (POST): calle y altura no quedan en la URL
  // ni en los logs HTTP (B9/M11).
  const input = parseBody(shippingCoveragePreviewSchema, req.body);
  const { shipping } = repos();
  const coverage = await previewShippingCoverage(shipping, tenant.tenantId, storeId, input);
  res.status(200).json({ data: coverage });
});

export const updateSettingsHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const input = parseBody(shippingSettingsSchema, req.body);
  const { identity, shipping } = repos();
  const settings = await updateShippingSettings(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { settings } });
});

export const createZoneHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const input = parseBody(shippingZoneInputSchema, req.body);
  const { identity, shipping } = repos();
  const zone = await createShippingZone(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(201).json({ data: { zone } });
});

export const updateZoneHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const zoneId = param(req, 'zoneId', 'Falta el identificador de la zona');
  const input = parseBody(shippingZoneInputSchema, req.body);
  const { identity, shipping } = repos();
  const zone = await updateShippingZone(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    zoneId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { zone } });
});
