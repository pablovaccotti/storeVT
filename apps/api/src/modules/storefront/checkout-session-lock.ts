import type { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';

// Fuente única del consentimiento vigente (B5.4b-R1/R2). Solo la sesión
// `CheckoutSession` ACTIVE del alcance tenant/tienda/carrito puede autorizar o
// revocar `recoveryOptIn`. Las sesiones CANCELLED/EXPIRED/COMPLETED son
// históricas y no participan, aunque sean más recientes por `updatedAt`.
//
// La base impone como máximo una ACTIVE por carrito mediante el índice parcial
// `checkout_one_active_per_cart` (migración `20261015220000_checkout_session`).
// Esta capa vuelve a comprobar la unicidad y falla cerrada si el estado de la
// base no es inequívoco.

export interface CheckoutConsentScope {
  tenantId: string;
  storeId: string;
  cartId: string;
}

export interface ActiveCheckoutConsentRow {
  id: string;
  tenantId: string;
  storeId: string;
  cartId: string;
  contactJson: unknown;
}

function ambiguousActiveSession(): AppError {
  return new AppError(
    409,
    'CHECKOUT_CONSENT_AMBIGUOUS',
    'El carrito tiene más de una compra activa; no se puede resolver el consentimiento',
  );
}

function ensureUnique(rows: ActiveCheckoutConsentRow[]): ActiveCheckoutConsentRow | null {
  if (rows.length > 1) {
    throw ambiguousActiveSession();
  }
  return rows[0] ?? null;
}

// Bloquea exactamente la fila canónica que también usa la revocación en
// `advanceCheckout`. En flujos con carrito el orden es Cart → CheckoutSession
// ACTIVE → NotificationLog/Quote; la revocación de consentimiento se ejecuta en
// `advanceCheckout`, que toma `Cart` antes de esta sesión. Nunca se bloquean
// sesiones históricas ni se ordena por `updatedAt`.
export async function lockActiveCheckoutSession(
  tx: Prisma.TransactionClient,
  scope: CheckoutConsentScope,
): Promise<ActiveCheckoutConsentRow | null> {
  const rows = await tx.$queryRaw<ActiveCheckoutConsentRow[]>`
    SELECT "id", "tenantId", "storeId", "cartId", "contactJson"
    FROM "checkout_sessions"
    WHERE "tenantId" = ${scope.tenantId}
      AND "storeId" = ${scope.storeId}
      AND "cartId" = ${scope.cartId}
      AND "status" = 'ACTIVE'
    FOR UPDATE
  `;
  return ensureUnique(rows);
}

// Lectura canónica sin lock para vistas operativas (historial de recuperación).
// Sin ACTIVE el resultado es `null`: el llamador debe fallar cerrado como
// consentimiento MISSING.
export async function findActiveCheckoutSession(
  db: Pick<PrismaClient, 'checkoutSession'>,
  scope: CheckoutConsentScope,
): Promise<ActiveCheckoutConsentRow | null> {
  const rows = await db.checkoutSession.findMany({
    where: {
      tenantId: scope.tenantId,
      storeId: scope.storeId,
      cartId: scope.cartId,
      status: 'ACTIVE',
    },
    select: {
      id: true,
      tenantId: true,
      storeId: true,
      cartId: true,
      contactJson: true,
    },
    take: 2,
  });
  return ensureUnique(rows);
}
