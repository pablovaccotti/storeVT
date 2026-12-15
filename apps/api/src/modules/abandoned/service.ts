import { checkoutContactSchema } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { safeAudit, type AuditData } from '../../lib/audit.js';
import { requireDb } from '../../lib/prisma.js';
import { createIdentityRepository } from '../identity/repository.js';
import {
  getNotificationPort,
  type NotificationOutcome,
  type RecoveryEmailInput,
} from '../notifications/index.js';
import { createCartRepository, type CartRow } from '../storefront/cart-repository.js';
import {
  ABANDON_TOKEN_TTL_MS,
  cartDeps,
  generateAbandonToken,
} from '../storefront/cart-service.js';
import { findActiveCheckoutSession } from '../storefront/checkout-session-lock.js';
import { buildRecoveryUrl } from '../storefront/recovery-service.js';

export interface AbandonedStore {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
}

export interface AbandonedScanDeps {
  listCandidates(storeId: string, cutoff: Date, now: Date, limit: number): Promise<CartRow[]>;
  markAbandoned(
    storeId: string,
    tenantId: string,
    cartId: string,
    cutoff: Date,
    now: Date,
  ): Promise<boolean>;
  hasActiveToken(tenantId: string, storeId: string, cartId: string, now: Date): Promise<boolean>;
  latestContact(tenantId: string, storeId: string, cartId: string): Promise<unknown | null>;
  createRecoveryToken(
    cartId: string,
    tenantId: string,
  ): Promise<{ token: string; expiresAt: Date }>;
  notify(input: RecoveryEmailInput): Promise<NotificationOutcome>;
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
  skippedNoProvider: number;
  skippedNoConsent: number;
  skippedExistingToken: number;
  failed: number;
}

function parseRecoveryContact(value: unknown): { email: string } | null {
  const parsed = checkoutContactSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  if (parsed.data.recoveryOptIn !== true) {
    return null;
  }
  return { email: parsed.data.email };
}

// Barrido operativo de abandonos (B5.3). No hay scheduler: un OWNER/ADMIN lo
// dispara cuando corresponde. El backend decide los candidatos por umbral,
// excluye operaciones en curso y aplica un solo recupero activo por carrito.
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

    const contact = parseRecoveryContact(
      await deps.latestContact(store.tenantId, store.id, cart.id),
    );
    if (!contact) {
      summary.skippedNoConsent += 1;
      await deps.audit({
        action: 'cart.abandoned',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { notified: false, reason: 'NO_CONSENT' },
        ipAddress: options.ipAddress,
      });
      continue;
    }

    let issued: { token: string; expiresAt: Date } | null = null;
    try {
      issued = await deps.createRecoveryToken(cart.id, store.tenantId);
    } catch {
      // El carrito pudo desaparecer entre la lectura y la emisión. No se
      // aborta el barrido; se registra el intento sin datos sensibles.
      summary.failed += 1;
      await deps.audit({
        action: 'cart.recovery_notified',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { status: 'FAILED', provider: 'unknown' },
        ipAddress: options.ipAddress,
      });
      continue;
    }
    if (!issued) {
      continue;
    }
    const recoveryUrl = buildRecoveryUrl(issued.token);
    try {
      const outcome = await deps.notify({
        to: contact.email,
        storeName: store.name,
        recoveryUrl,
        cartId: cart.id,
        tenantId: store.tenantId,
        expiresAt: issued.expiresAt,
      });
      if (outcome.status === 'SENT') {
        summary.notified += 1;
      } else if (outcome.status === 'SKIPPED') {
        summary.skippedNoProvider += 1;
      } else {
        summary.failed += 1;
      }
      await deps.audit({
        action: 'cart.recovery_notified',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: {
          status: outcome.status,
          provider: outcome.provider,
          reason: outcome.reason ?? null,
        },
        ipAddress: options.ipAddress,
      });
    } catch {
      // El fallo del proveedor no debe abortar el barrido. Se registra el
      // intento sin exponer el token ni el contenido del email.
      summary.failed += 1;
      await deps.audit({
        action: 'cart.recovery_notified',
        actorUserId: options.actorUserId,
        tenantId: store.tenantId,
        entity: 'Cart',
        entityId: cart.id,
        metadata: { status: 'FAILED', provider: 'unknown' },
        ipAddress: options.ipAddress,
      });
    }
  }

  return summary;
}

// Dependencias por defecto: Prisma + adaptador de log. La auditoría usa el
// mismo sink que el resto del backend (`safeAudit`: advierte y no rompe).
export function abandonedScanDeps(): AbandonedScanDeps {
  const db = requireDb();
  const cart = createCartRepository(db);
  const identity = createIdentityRepository(db);
  return {
    listCandidates: (storeId, cutoff, now, limit) =>
      cart.listAbandonmentCandidates(storeId, cutoff, now, limit),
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
    // Misma regla canónica que el despacho y el historial: solo la sesión
    // ACTIVE del alcance aporta contacto/consentimiento. Una sesión histórica
    // más reciente por `updatedAt` no puede habilitar un envío.
    latestContact: async (tenantId, storeId, cartId) => {
      const row = await findActiveCheckoutSession(db, { tenantId, storeId, cartId });
      return row?.contactJson ?? null;
    },
    createRecoveryToken: async (cartId, tenantId) => {
      const token = await generateAbandonToken(cartDeps(), cartId, tenantId);
      return { token, expiresAt: new Date(Date.now() + ABANDON_TOKEN_TTL_MS) };
    },
    notify: (input) => getNotificationPort().sendRecoveryEmail(input),
    audit: (data) => safeAudit(identity, data),
  };
}
