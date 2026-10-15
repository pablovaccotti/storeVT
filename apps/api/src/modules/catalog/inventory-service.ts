import { Prisma } from '@prisma/client';
import type {
  MovementQuery,
  StockAdjustInput,
  StockInboundInput,
  StockOutboundInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import { requireDb } from '../../lib/prisma.js';
import type { RequestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { InventoryRepository } from './repository.js';
import { createInventoryRepository, createProductRepository } from './repository.js';

export interface InventoryDeps {
  inventory: InventoryRepository;
  identity: IdentityRepository;
}

export function inventoryDeps(): InventoryDeps {
  const db = requireDb();
  return {
    inventory: createInventoryRepository(db),
    identity: createIdentityRepository(db),
  };
}

// La variante se resuelve por id con alcance de tenant (404 sin revelar otros).
async function requireVariantInTenant(tenantId: string, variantId: string) {
  const products = createProductRepository(requireDb());
  const variant = await products.findVariantInTenant(tenantId, variantId);
  if (!variant) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return variant;
}

function isIdempotencyConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

// Idempotencia por clave del cliente (D26): si la clave ya existe se devuelve
// el movimiento original sin aplicar nada de nuevo. Ante una carrera, la
// transacción perdedora hace rollback (P2002) y devuelve el movimiento ganador.
async function runIdempotent(
  deps: InventoryDeps,
  tenantId: string,
  idempotencyKey: string | null | undefined,
  operation: (tx: Prisma.TransactionClient) => Promise<string>,
): Promise<{ movementId: string; replayed: boolean }> {
  const key = idempotencyKey?.trim() ? idempotencyKey.trim() : null;
  if (key) {
    const existing = await deps.inventory.findMovementByKey(tenantId, key);
    if (existing) {
      return { movementId: existing.id, replayed: true };
    }
  }
  try {
    const movementId = await requireDb().$transaction((tx) => operation(tx));
    return { movementId, replayed: false };
  } catch (err) {
    if (key && isIdempotencyConflict(err)) {
      const existing = await deps.inventory.findMovementByKey(tenantId, key);
      if (existing) {
        return { movementId: existing.id, replayed: true };
      }
    }
    throw err;
  }
}

async function fetchMovementOrFail(deps: InventoryDeps, tenantId: string, movementId: string) {
  const movement = await deps.inventory.findMovement(tenantId, movementId);
  if (!movement) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return movement;
}

function auditMovement(
  deps: InventoryDeps,
  tenantId: string,
  actorUserId: string,
  movementId: string,
  action: string,
  ctx: RequestContext,
) {
  return safeAudit(deps.identity, {
    action,
    actorUserId,
    tenantId,
    entity: 'InventoryMovement',
    entityId: movementId,
    ipAddress: ctx.ip,
  });
}

export async function inboundStock(
  deps: InventoryDeps,
  tenantId: string,
  actorUserId: string,
  input: StockInboundInput,
  ctx: RequestContext,
) {
  await requireVariantInTenant(tenantId, input.variantId);
  const { movementId, replayed } = await runIdempotent(
    deps,
    tenantId,
    input.idempotencyKey,
    async (tx) => {
      const rows = await deps.inventory.applyRelativeDelta(
        tx,
        tenantId,
        input.variantId,
        input.quantity,
        false,
      );
      const resulting = rows[0]?.stock;
      if (resulting === undefined) {
        throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
      }
      const created = await deps.inventory.createMovement(tx, {
        tenantId,
        variantId: input.variantId,
        type: 'INBOUND',
        quantity: input.quantity,
        previousStock: resulting - input.quantity,
        resultingStock: resulting,
        reason: input.reason ?? null,
        reference: input.reference ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        actorUserId,
      });
      return created.id;
    },
  );
  const movement = await fetchMovementOrFail(deps, tenantId, movementId);
  if (!replayed) {
    await auditMovement(deps, tenantId, actorUserId, movementId, 'stock.inbound', ctx);
  }
  return { movement, replayed };
}

export async function outboundStock(
  deps: InventoryDeps,
  tenantId: string,
  actorUserId: string,
  input: StockOutboundInput,
  ctx: RequestContext,
) {
  await requireVariantInTenant(tenantId, input.variantId);
  const { movementId, replayed } = await runIdempotent(
    deps,
    tenantId,
    input.idempotencyKey,
    async (tx) => {
      const rows = await deps.inventory.applyRelativeDelta(
        tx,
        tenantId,
        input.variantId,
        -input.quantity,
        true,
      );
      const resulting = rows[0]?.stock;
      if (resulting === undefined) {
        throw new AppError(409, 'INSUFFICIENT_STOCK', 'Stock insuficiente para la salida');
      }
      const created = await deps.inventory.createMovement(tx, {
        tenantId,
        variantId: input.variantId,
        type: 'OUTBOUND',
        quantity: -input.quantity,
        previousStock: resulting + input.quantity,
        resultingStock: resulting,
        reason: input.reason,
        reference: input.reference ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        actorUserId,
      });
      return created.id;
    },
  );
  const movement = await fetchMovementOrFail(deps, tenantId, movementId);
  if (!replayed) {
    await auditMovement(deps, tenantId, actorUserId, movementId, 'stock.outbound', ctx);
  }
  return { movement, replayed };
}

export async function adjustStock(
  deps: InventoryDeps,
  tenantId: string,
  actorUserId: string,
  input: StockAdjustInput,
  ctx: RequestContext,
) {
  const variant = await requireVariantInTenant(tenantId, input.variantId);
  const { movementId, replayed } = await runIdempotent(
    deps,
    tenantId,
    input.idempotencyKey,
    async (tx) => {
      const rows = await deps.inventory.applyAbsoluteSet(
        tx,
        tenantId,
        input.variantId,
        variant.stock,
        input.targetStock,
      );
      const resulting = rows[0]?.stock;
      if (resulting === undefined) {
        // El stock cambió entre la lectura y el ajuste: reintentar.
        throw new AppError(
          409,
          'STOCK_CONFLICT',
          'El stock cambió durante el ajuste, reintentá la operación',
        );
      }
      const created = await deps.inventory.createMovement(tx, {
        tenantId,
        variantId: input.variantId,
        type: 'ADJUSTMENT',
        quantity: resulting - variant.stock,
        previousStock: variant.stock,
        resultingStock: resulting,
        reason: input.reason,
        reference: input.reference ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        actorUserId,
      });
      return created.id;
    },
  );
  const movement = await fetchMovementOrFail(deps, tenantId, movementId);
  if (!replayed) {
    await auditMovement(deps, tenantId, actorUserId, movementId, 'stock.adjust', ctx);
  }
  return { movement, replayed };
}

export async function listMovements(deps: InventoryDeps, tenantId: string, query: MovementQuery) {
  const take = Math.min(query.pageSize, 100);
  const skip = (query.page - 1) * take;
  const base = {
    tenantId,
    variantId: query.variantId,
    productId: query.productId,
    type: query.type,
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
  };
  const [total, items] = await Promise.all([
    deps.inventory.countMovements(base),
    deps.inventory.listMovements({ ...base, skip, take }),
  ]);
  return { items, total, page: query.page, pageSize: take };
}

export async function stockAlerts(deps: InventoryDeps, tenantId: string) {
  const [outOfStock, lowStock] = await Promise.all([
    deps.inventory.outOfStock(tenantId),
    deps.inventory.lowStock(tenantId),
  ]);
  return { outOfStock, lowStock };
}
