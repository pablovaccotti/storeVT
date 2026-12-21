import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { safeAudit, type AuditData } from '../../lib/audit.js';
import { requireDb } from '../../lib/prisma.js';
import { isRecoveryAttemptPendingViolation } from '../../lib/prisma-errors.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createCartRepository, type CartRow } from '../storefront/cart-repository.js';
import { createRecoveryDeps } from './recovery-repository.js';
import type { CreateRecoveryAttemptRecordInput, CreatedRecoveryAttempt } from './recovery.js';

export interface AbandonedStore {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
}

export interface AbandonedScanDeps {
  listCandidates(storeId: string, cutoff: Date, now: Date, limit: number): Promise<CartRow[]>;
  listRecoveryGaps(tenantId: string, storeId: string, limit: number): Promise<CartRow[]>;
  markAbandoned(
    storeId: string,
    tenantId: string,
    cartId: string,
    cutoff: Date,
    now: Date,
  ): Promise<boolean>;
  hasActiveToken(tenantId: string, storeId: string, cartId: string, now: Date): Promise<boolean>;
  findPendingAttempt(tenantId: string, cartId: string): Promise<boolean>;
  createAttempt(input: CreateRecoveryAttemptRecordInput): Promise<CreatedRecoveryAttempt>;
  audit(data: AuditData): Promise<void>;
}

export interface AbandonedScanOptions {
  actorUserId: string;
  ipAddress: string | null;
  limit: number;
  now?: Date;
}

export interface AbandonedScanSummary {
  scanned: number;
  abandoned: number;
  notified: number;
  queued: number;
  recoveredGaps: number;
  skippedNoProvider: number;
  skippedNoConsent: number;
  skippedExistingToken: number;
  failed: number;
}

// Barrido operativo de abandonos (B5.3). Lo dispara un OWNER/ADMIN cuando
// corresponde; el scheduler in-process local (B5.4c-R2, apagado por defecto)
// procesa en paralelo las notificaciones PENDING ya creadas. El backend decide
// los candidatos por umbral, excluye operaciones en curso y aplica un solo
// recupero activo por carrito.
export async function scanAbandonedCarts(
  deps: AbandonedScanDeps,
  store: AbandonedStore,
  options: AbandonedScanOptions,
): Promise<AbandonedScanSummary> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - getEnv().CART_ABANDONED_AFTER_MINUTES * 60 * 1000);
  const candidates = await deps.listCandidates(store.id, cutoff, now, options.limit);
  const summary: AbandonedScanSummary = {
    scanned: candidates.length,
    abandoned: 0,
    notified: 0,
    queued: 0,
    recoveredGaps: 0,
    skippedNoProvider: 0,
    skippedNoConsent: 0,
    skippedExistingToken: 0,
    failed: 0,
  };

  for (const cart of candidates) {
    const marked = await deps.markAbandoned(store.id, store.tenantId, cart.id, cutoff, now);
    if (!marked) {
      continue;
    }
    summary.abandoned += 1;

    if (await deps.hasActiveToken(store.tenantId, store.id, cart.id, now)) {
      summary.skippedExistingToken += 1;
      await deps.audit({
        action: 'cart.abandoned',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { notified: false, reason: 'EXISTING_TOKEN' },
        ipAddress: options.ipAddress,
      });
      continue;
    }

    if (await deps.findPendingAttempt(store.tenantId, cart.id)) {
      summary.skippedExistingToken += 1;
      await deps.audit({
        action: 'cart.abandoned',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { notified: false, reason: 'EXISTING_PENDING_ATTEMPT' },
        ipAddress: options.ipAddress,
      });
      continue;
    }

    let created: CreatedRecoveryAttempt;
    try {
      created = await deps.createAttempt({
        tenantId: store.tenantId,
        storeId: store.id,
        cartId: cart.id,
        actorUserId: options.actorUserId,
        origin: 'SCAN',
      });
    } catch (err) {
      if (isRecoveryAttemptPendingViolation(err)) {
        summary.skippedExistingToken += 1;
        await deps.audit({
          action: 'cart.abandoned',
          actorUserId: options.actorUserId,
          tenantId: store.tenantId,
          entity: 'Cart',
          entityId: cart.id,
          metadata: { notified: false, reason: 'EXISTING_PENDING_ATTEMPT' },
          ipAddress: options.ipAddress,
        });
        continue;
      }
      if (err instanceof AppError && err.code === 'CART_NOT_RECOVERABLE') {
        summary.skippedExistingToken += 1;
        await deps.audit({
          action: 'cart.abandoned',
          actorUserId: options.actorUserId,
          tenantId: store.tenantId,
          entity: 'Cart',
          entityId: cart.id,
          metadata: { notified: false, reason: 'CART_REACTIVATED' },
          ipAddress: options.ipAddress,
        });
        continue;
      }
      // El intento no debe abortar el barrido completo. El repositorio vuelve
      // a validar consentimiento y persistencia dentro de su transacción.
      summary.failed += 1;
      await deps.audit({
        action: 'cart.recovery_attempted',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { status: 'FAILED', provider: 'unknown' },
        ipAddress: options.ipAddress,
      });
      continue;
    }

    if (created.consent === 'MISSING') {
      summary.skippedNoConsent += 1;
      await deps.audit({
        action: 'cart.recovery_attempted',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: {
          status: 'BLOCKED',
          result: 'NO_CONSENT',
          consent: 'MISSING',
          notificationStatus: null,
        },
        ipAddress: options.ipAddress,
      });
    } else {
      summary.queued += 1;
      await deps.audit({
        action: 'cart.recovery_attempted',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: {
          status: created.record.status,
          result: created.record.result,
          consent: created.consent,
          notificationStatus: created.record.notifications[0]?.status ?? null,
        },
        ipAddress: options.ipAddress,
      });
    }
  }

  const gaps = await deps.listRecoveryGaps(store.tenantId, store.id, options.limit);
  for (const cart of gaps) {
    if (await deps.hasActiveToken(store.tenantId, store.id, cart.id, now)) {
      summary.skippedExistingToken += 1;
      await deps.audit({
        action: 'cart.abandoned',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { notified: false, reason: 'EXISTING_TOKEN' },
        ipAddress: options.ipAddress,
      });
      continue;
    }

    if (await deps.findPendingAttempt(store.tenantId, cart.id)) {
      summary.skippedExistingToken += 1;
      continue;
    }

    try {
      const created = await deps.createAttempt({
        tenantId: store.tenantId,
        storeId: store.id,
        cartId: cart.id,
        actorUserId: options.actorUserId,
        origin: 'SCAN',
      });
      if (created.consent === 'MISSING') {
        summary.skippedNoConsent += 1;
        summary.recoveredGaps += 1;
      } else {
        summary.queued += 1;
        summary.recoveredGaps += 1;
      }
      await deps.audit({
        action: 'cart.recovery_attempted',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: {
          status: created.record.status,
          result: created.record.result,
          consent: created.consent,
          notificationStatus: created.record.notifications[0]?.status ?? null,
          recoveredGap: true,
        },
        ipAddress: options.ipAddress,
      });
    } catch (err) {
      if (
        isRecoveryAttemptPendingViolation(err) ||
        (err instanceof AppError && err.code === 'RECOVERY_ATTEMPT_EXISTS')
      ) {
        summary.skippedExistingToken += 1;
        continue;
      }
      if (err instanceof AppError && err.code === 'CART_NOT_RECOVERABLE') {
        summary.skippedExistingToken += 1;
        continue;
      }
      summary.failed += 1;
      await deps.audit({
        action: 'cart.recovery_attempted',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { status: 'FAILED', provider: 'unknown', recoveredGap: true },
        ipAddress: options.ipAddress,
      });
    }
  }

  return summary;
}

// Dependencias por defecto: Prisma y el repositorio de recuperación R2. La
// auditoría usa el mismo sink que el resto del backend (`safeAudit`: advierte
// y no rompe).
export function abandonedScanDeps(): AbandonedScanDeps {
  const db = requireDb();
  const cart = createCartRepository(db);
  const identity = createIdentityRepository(db);
  const recovery = createRecoveryDeps();
  return {
    listCandidates: (storeId, cutoff, now, limit) =>
      cart.listAbandonmentCandidates(storeId, cutoff, now, limit),
    listRecoveryGaps: (tenantId, storeId, limit) => cart.listRecoveryGaps(tenantId, storeId, limit),
    markAbandoned: (storeId, tenantId, cartId, cutoff, now) =>
      cart.markAbandoned(storeId, tenantId, cartId, cutoff, now),
    hasActiveToken: async (tenantId, storeId, cartId, now) => {
      const count = await db.abandonToken.count({
        where: {
          tenantId,
          cartId,
          used: false,
          expiresAt: { gt: now },
          cart: { is: { tenantId, storeId } },
        },
      });
      return count > 0;
    },
    findPendingAttempt: (tenantId, cartId) => recovery.findPendingAttempt(tenantId, cartId),
    createAttempt: (input) => recovery.createAttempt(input),
    audit: (data) => safeAudit(identity, data),
  };
}
