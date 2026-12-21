import { Prisma } from '@prisma/client';
import { getEnv } from '../../config/env.js';
import { requireDb } from '../../lib/prisma.js';
import { hashAbandonToken } from '../identity/tokens.js';
import { lockAbandonmentCart } from './cart-lock.js';
import { cartSelect, type CartRow } from './cart-repository.js';
import { newGuestOwner, type CartDeps } from './cart-service.js';

// Enlace de recuperación (B5.3): el token viaja en el fragmento de la URL
// (`#<token>`), por lo que no llega al servidor del storefront ni a los logs
// de acceso. La página lo lee en el navegador y lo envía por POST a la API.
// El storefront es de marca única y resuelve la tienda por `STORE_SLUG`; si
// en el futuro se sirven varias tiendas, el enlace deberá incluir el slug.
export function buildRecoveryUrl(token: string): string {
  const base = getEnv().STOREFRONT_PUBLIC_URL.replace(/\/+$/, '');
  return `${base}/recuperar#${token}`;
}

export type CartRecoveryResult =
  | { result: 'SUCCESS'; cart: CartRow; guestToken: string }
  | { result: 'AUTH_REQUIRED' }
  | { result: 'INVALID' }
  | { result: 'EXPIRED' }
  | { result: 'USED' }
  | { result: 'UNAVAILABLE' };

class RecoveryUnavailable extends Error {}

type FailedTokenClaim = 'INVALID' | 'EXPIRED' | 'USED';

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

async function classifyFailedTokenClaim(
  tx: Prisma.TransactionClient,
  tokenId: string,
  cartId: string,
  tenantId: string,
): Promise<FailedTokenClaim> {
  const rows = await tx.$queryRaw<Array<{ used: boolean; expiresAt: Date }>>`
    SELECT "used", "expiresAt"
    FROM "abandon_tokens"
    WHERE "id" = ${tokenId}
      AND "cartId" = ${cartId}
      AND "tenantId" = ${tenantId}
    FOR UPDATE
  `;
  const current = rows[0];
  if (!current) {
    return 'INVALID';
  }
  if (current.used) {
    return 'USED';
  }
  if (current.expiresAt.getTime() <= Date.now()) {
    return 'EXPIRED';
  }
  return 'INVALID';
}

// Consume un token de recuperación con alcance de tienda/tenant. Para un
// carrito invitado rota la identidad anónima y devuelve el token nuevo que el
// controlador entrega en cookie; para un carrito de usuario no entrega datos
// sin sesión (el login ya lo reactiva con `findUsableCart`).
export async function recoverCart(
  deps: CartDeps,
  store: { id: string; tenantId: string },
  token: string,
  authUserId: string | null,
  now: Date = new Date(),
): Promise<CartRecoveryResult> {
  const db = requireDb();
  const tokenHash = hashAbandonToken(token);
  const found = await db.abandonToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      cartId: true,
      tenantId: true,
      used: true,
      expiresAt: true,
      cart: { select: cartSelect },
    },
  });
  if (
    !found ||
    found.tenantId !== store.tenantId ||
    found.cart.tenantId !== store.tenantId ||
    found.cart.storeId !== store.id
  ) {
    return { result: 'INVALID' };
  }
  if (found.used) {
    return { result: 'USED' };
  }
  if (found.expiresAt.getTime() <= now.getTime()) {
    return { result: 'EXPIRED' };
  }
  if (found.cart.status === 'EXPIRED' || found.cart.status === 'CONVERTED') {
    return { result: 'UNAVAILABLE' };
  }

  if (found.cart.ownerUserId) {
    if (authUserId && authUserId === found.cart.ownerUserId) {
      let recovered: CartRow | null = null;
      let claimFailure: FailedTokenClaim | null = null;
      try {
        await db.$transaction(async (tx) => {
          const cart = await lockAbandonmentCart(
            tx,
            { cartId: found.cart.id, tenantId: store.tenantId, storeId: store.id },
            'UPDATE',
          );
          if (!cart || !['ACTIVE', 'ABANDONED'].includes(cart.status)) {
            throw new RecoveryUnavailable();
          }
          const claimNow = new Date();
          const claimed = await tx.abandonToken.updateMany({
            where: { id: found.id, used: false, expiresAt: { gt: claimNow } },
            data: { used: true },
          });
          if (claimed.count === 0) {
            claimFailure = await classifyFailedTokenClaim(
              tx,
              found.id,
              found.cart.id,
              store.tenantId,
            );
            return;
          }
          const updated = await tx.cart.updateMany({
            where: {
              id: found.cart.id,
              tenantId: store.tenantId,
              storeId: store.id,
              ownerUserId: authUserId,
              status: { in: ['ACTIVE', 'ABANDONED'] },
            },
            data: { status: 'ACTIVE', lastActivityAt: claimNow },
          });
          if (updated.count === 0) {
            throw new RecoveryUnavailable();
          }
          recovered = await tx.cart.findFirst({
            where: { id: found.cart.id, tenantId: store.tenantId, storeId: store.id },
            select: cartSelect,
          });
        });
      } catch (err) {
        // El usuario ya tiene otro carrito ACTIVE (índice parcial por dueño).
        // No se pisa: el enlace queda sin efecto útil pero no rompe con un 500.
        if (err instanceof RecoveryUnavailable || isUniqueConflict(err)) {
          return { result: 'UNAVAILABLE' };
        }
        throw err;
      }
      if (!recovered) {
        return { result: claimFailure ?? 'UNAVAILABLE' };
      }
      return { result: 'SUCCESS', cart: recovered, guestToken: '' };
    }
    // El token no se consume: iniciar sesión revive el carrito ABANDONED sin
    // exponer datos personales a un visitante anónimo.
    return { result: 'AUTH_REQUIRED' };
  }

  // Un visitante con sesión no puede adoptar un carrito invitado con la cookie
  // anónima: sus lecturas usan la identidad de usuario. Se le asigna el carrito
  // si no tiene otro vigente; si ya tiene uno, no se pisa.
  const target = authUserId
    ? {
        ownerUserId: authUserId,
        ownerKey: `u:${authUserId}`,
        guestTokenHash: null,
        guestToken: '',
      }
    : (() => {
        const rotated = newGuestOwner();
        return {
          ownerUserId: null,
          ownerKey: rotated.owner.ownerKey,
          guestTokenHash: rotated.owner.tokenHash,
          guestToken: rotated.token,
        };
      })();

  if (authUserId) {
    const existing = await db.cart.findFirst({
      where: {
        storeId: store.id,
        ownerKey: target.ownerKey,
        status: { in: ['ACTIVE', 'ABANDONED'] },
      },
      select: { id: true },
    });
    if (existing) {
      return { result: 'UNAVAILABLE' };
    }
  }

  let recovered: CartRow | null = null;
  let claimFailure: FailedTokenClaim | null = null;

  try {
    await db.$transaction(async (tx) => {
      const cart = await lockAbandonmentCart(
        tx,
        { cartId: found.cart.id, tenantId: store.tenantId, storeId: store.id },
        'UPDATE',
      );
      if (!cart || !['ACTIVE', 'ABANDONED'].includes(cart.status)) {
        throw new RecoveryUnavailable();
      }
      const claimNow = new Date();
      const claimed = await tx.abandonToken.updateMany({
        where: { id: found.id, used: false, expiresAt: { gt: claimNow } },
        data: { used: true },
      });
      if (claimed.count === 0) {
        claimFailure = await classifyFailedTokenClaim(tx, found.id, found.cart.id, store.tenantId);
        return;
      }
      const updated = await tx.cart.updateMany({
        where: {
          id: found.cart.id,
          tenantId: store.tenantId,
          storeId: store.id,
          status: { in: ['ACTIVE', 'ABANDONED'] },
        },
        data: {
          status: 'ACTIVE',
          lastActivityAt: claimNow,
          ownerUserId: target.ownerUserId,
          ownerKey: target.ownerKey,
          guestTokenHash: target.guestTokenHash,
        },
      });
      if (updated.count === 0) {
        // Revierte el consumo del token junto con la transacción.
        throw new RecoveryUnavailable();
      }
      recovered = await tx.cart.findFirst({
        where: { id: found.cart.id, tenantId: store.tenantId, storeId: store.id },
        select: cartSelect,
      });
    });
  } catch (err) {
    if (err instanceof RecoveryUnavailable || isUniqueConflict(err)) {
      return { result: 'UNAVAILABLE' };
    }
    throw err;
  }

  if (!recovered) {
    return { result: claimFailure ?? 'UNAVAILABLE' };
  }
  return { result: 'SUCCESS', cart: recovered, guestToken: target.guestToken };
}
