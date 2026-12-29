import type { Request, Response } from 'express';
import {
  adminManualQuoteInvalidateSchema,
  adminManualQuoteLinkSchema,
  adminManualQuoteListQuerySchema,
  adminManualQuoteUpsertSchema,
  carrierConfigInputSchema,
  carrierProviderSchema,
  shippingCoveragePreviewSchema,
  shippingRateRuleInputSchema,
  shippingRateRuleUpdateSchema,
  shippingSettingsSchema,
  shippingZoneInputSchema,
} from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, parseQuery, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { georefCatalog } from './georef-catalog.js';
import {
  getAdminManualQuote,
  invalidateAdminManualQuote,
  listAdminManualQuotes,
  quoteAdminManualQuote,
  rotateAdminManualQuoteLink,
} from './manual-quote-service.js';
import { createShippingRepository } from './repository.js';
import {
  createShippingRateRule,
  createShippingZone,
  deactivateShippingRateRule,
  getShippingAdmin,
  previewShippingCoverage,
  updateShippingCarrier,
  updateShippingRateRule,
  updateShippingSettings,
  updateShippingZone,
} from './service.js';

function repos() {
  const db = requireDb();
  return {
    db,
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

export const createRateRuleHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const input = parseBody(shippingRateRuleInputSchema, req.body);
  const { identity, shipping } = repos();
  const rule = await createShippingRateRule(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(201).json({ data: { rule } });
});

export const updateRateRuleHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const ruleId = param(req, 'rateId', 'Falta el identificador de la tarifa');
  const input = parseBody(shippingRateRuleUpdateSchema, req.body);
  const { identity, shipping } = repos();
  const rule = await updateShippingRateRule(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    ruleId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { rule } });
});

export const deactivateRateRuleHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const ruleId = param(req, 'rateId', 'Falta el identificador de la tarifa');
  const { identity, shipping } = repos();
  const rule = await deactivateShippingRateRule(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    ruleId,
    requestContext(req),
  );
  res.status(200).json({ data: { rule } });
});

// Catálogo Georef oficial para el selector progresivo del panel (reutiliza la
// misma instantánea que valida el servidor; solo lectura autenticada).
export const geographyHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const { db } = repos();
  const store = await db.store.findFirst({
    where: { id: storeId, tenantId: tenant.tenantId },
    select: { id: true },
  });
  if (!store) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  res.status(200).json({ data: { geography: georefCatalog() } });
});

export const listQuotesHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const query = parseQuery(adminManualQuoteListQuerySchema, req.query);
  const { db } = repos();
  const data = await listAdminManualQuotes(db, tenant.tenantId, storeId, query);
  res.status(200).json({ data });
});

export const getQuoteHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const quoteId = param(req, 'quoteId', 'Falta el identificador de la cotización');
  const { db } = repos();
  const data = await getAdminManualQuote(db, tenant.tenantId, storeId, quoteId);
  res.status(200).json({ data });
});

export const quoteManualQuoteHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const quoteId = param(req, 'quoteId', 'Falta el identificador de la cotización');
  const input = parseBody(adminManualQuoteUpsertSchema, req.body);
  const { db, identity } = repos();
  const data = await quoteAdminManualQuote(
    db,
    identity,
    tenant.tenantId,
    storeId,
    quoteId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data });
});

export const rotateQuoteLinkHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const quoteId = param(req, 'quoteId', 'Falta el identificador de la cotización');
  parseBody(adminManualQuoteLinkSchema, req.body ?? {});
  const { db, identity } = repos();
  const data = await rotateAdminManualQuoteLink(
    db,
    identity,
    tenant.tenantId,
    storeId,
    quoteId,
    auth.userId,
    requestContext(req),
  );
  res.status(200).json({ data });
});

export const invalidateManualQuoteHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const quoteId = param(req, 'quoteId', 'Falta el identificador de la cotización');
  const input = parseBody(adminManualQuoteInvalidateSchema, req.body ?? {});
  const { db, identity } = repos();
  const quote = await invalidateAdminManualQuote(
    db,
    identity,
    tenant.tenantId,
    storeId,
    quoteId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { quote } });
});

export const updateCarrierHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const storeId = param(req, 'storeId', 'Falta el identificador de la tienda');
  const provider = parseBody(carrierProviderSchema, req.params['provider']);
  const input = parseBody(carrierConfigInputSchema, req.body);
  const { identity, shipping } = repos();
  const carrier = await updateShippingCarrier(
    shipping,
    identity,
    tenant.tenantId,
    storeId,
    auth.userId,
    provider,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { carrier } });
});
