import type { Request, Response } from 'express';
import {
  abandonedCartQuerySchema,
  abandonedScanSchema,
  notificationResolutionSchema,
  recoveryAttemptCreateSchema,
} from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, parseQuery, requestContext } from '../../lib/validation.js';
import { getAbandonedSummary, listAbandonedCarts } from './listing.js';
import {
  createManualRecoveryAttempt,
  getRecoveryHistory,
  resolveAmbiguousNotificationManually,
} from './recovery.js';
import { createRecoveryDeps } from './recovery-repository.js';
import { createAbandonedCartRepository } from './repository.js';
import { abandonedScanDeps, scanAbandonedCarts, type AbandonedStore } from './service.js';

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

function requireStoreId(req: Request): string {
  const storeId = req.params['storeId'];
  if (typeof storeId !== 'string' || storeId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la tienda');
  }
  return storeId;
}

function requireCartId(req: Request): string {
  const cartId = req.params['cartId'];
  if (typeof cartId !== 'string' || cartId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador del carrito');
  }
  return cartId;
}

function requireAttemptId(req: Request): string {
  const attemptId = req.params['attemptId'];
  if (typeof attemptId !== 'string' || attemptId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador del intento');
  }
  return attemptId;
}

function requireNotificationId(req: Request): string {
  const notificationId = req.params['notificationId'];
  if (typeof notificationId !== 'string' || notificationId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la notificación');
  }
  return notificationId;
}

// La tienda siempre se resuelve por `id + tenantId`: un id ajeno responde 404
// sin revelar si existe en otro comercio.
async function requireStore(req: Request): Promise<AbandonedStore> {
  const tenant = requireTenantContext(req);
  const storeId = requireStoreId(req);
  const store = await requireDb().store.findFirst({
    where: { id: storeId, tenantId: tenant.tenantId },
    select: { id: true, tenantId: true, slug: true, name: true },
  });
  if (!store) {
    throw new AppError(404, 'STORE_NOT_FOUND', 'Tienda no encontrada');
  }
  return store;
}

export const scanHandler = asyncHandler(async (req: Request, res: Response) => {
  const actorUserId = requireActor(req);
  const store = await requireStore(req);
  const input = parseBody(abandonedScanSchema, req.body);

  const context = requestContext(req);
  const summary = await scanAbandonedCarts(abandonedScanDeps(), store, {
    actorUserId,
    ipAddress: context.ip,
    limit: input.limit,
  });
  res.status(200).json({ data: summary });
});

// Lectura operativa (B5.4a): listado paginado y resumen por tienda. No acepta
// identificadores de carrito ni datos del cliente; el alcance lo impone el
// tenant autenticado y la tienda validada.
export const listHandler = asyncHandler(async (req: Request, res: Response) => {
  const store = await requireStore(req);
  const query = parseQuery(abandonedCartQuerySchema, req.query);
  const result = await listAbandonedCarts(
    createAbandonedCartRepository(requireDb()),
    store.tenantId,
    store.id,
    query,
  );
  res.status(200).json({ data: result });
});

export const summaryHandler = asyncHandler(async (req: Request, res: Response) => {
  const store = await requireStore(req);
  const result = await getAbandonedSummary(
    createAbandonedCartRepository(requireDb()),
    store.tenantId,
    store.id,
  );
  res.status(200).json({ data: result });
});

// Trazabilidad de recuperación (B5.4b-R1). El historial es de solo lectura; el
// intento manual es una mutación OWNER/ADMIN con CSRF. El carrito se valida por
// `id + tenant + tienda` y nunca se exponen contacto, token ni hash.
export const recoveryHistoryHandler = asyncHandler(async (req: Request, res: Response) => {
  const store = await requireStore(req);
  const result = await getRecoveryHistory(
    createRecoveryDeps(),
    store.tenantId,
    store.id,
    requireCartId(req),
  );
  res.status(200).json({ data: result });
});

export const createRecoveryAttemptHandler = asyncHandler(async (req: Request, res: Response) => {
  const actorUserId = requireActor(req);
  const store = await requireStore(req);
  parseBody(recoveryAttemptCreateSchema, req.body);
  const context = requestContext(req);
  const result = await createManualRecoveryAttempt(
    createRecoveryDeps(),
    store.tenantId,
    store.id,
    requireCartId(req),
    { actorUserId, ipAddress: context.ip },
  );
  res.status(201).json({ data: result });
});

// Resolución manual de un AMBIGUOUS: solo OWNER/ADMIN con CSRF y motivo. No
// permite declarar SENT; el servicio y la validación rechazan ese resultado.
export const resolveAmbiguousNotificationHandler = asyncHandler(
  async (req: Request, res: Response) => {
    const actorUserId = requireActor(req);
    const store = await requireStore(req);
    const input = parseBody(notificationResolutionSchema, req.body);
    const context = requestContext(req);
    const result = await resolveAmbiguousNotificationManually(
      createRecoveryDeps(),
      store.tenantId,
      store.id,
      requireCartId(req),
      requireAttemptId(req),
      requireNotificationId(req),
      { actorUserId, reason: input.reason, ipAddress: context.ip },
    );
    res.status(200).json({ data: result });
  },
);
