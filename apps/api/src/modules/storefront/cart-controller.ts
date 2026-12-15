import type { Request, Response } from 'express';
import {
  cartAddSchema,
  cartRecoverSchema,
  cartSyncSchema,
  cartUpdateSchema,
} from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseBody } from '../../lib/validation.js';
import { loadStore } from './controller.js';
import {
  addCartItem,
  cartDeps,
  clearCart,
  findUsableCart,
  mergeGuestCart,
  newGuestOwner,
  ownerForGuestToken,
  ownerForUser,
  removeCartItem,
  syncCart,
  toCartView,
  updateCartItem,
  type CartOwner,
} from './cart-service.js';
import { recoverCart } from './recovery-service.js';

export const CART_COOKIE = 'cart';
const CART_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function isSecureCookie(): boolean {
  return getEnv().NODE_ENV === 'production';
}

function setCartCookie(res: Response, token: string): void {
  // Token opaco para el navegador; en el servidor solo vive su hash (D31).
  res.cookie(CART_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureCookie(),
    path: '/',
    maxAge: CART_COOKIE_MAX_AGE_MS,
  });
}

export { setCartCookie };

function clearCartCookie(res: Response): void {
  res.clearCookie(CART_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureCookie(),
    path: '/',
  });
}

function guestOwnerFromCookie(req: Request): CartOwner | null {
  const raw = req.cookies?.[CART_COOKIE];
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }
  return ownerForGuestToken(raw);
}

// Dueño efectivo: sesión válida (optionalAuth) o identidad anónima por cookie.
function resolveOwner(req: Request): CartOwner | null {
  if (req.auth) {
    return ownerForUser(req.auth.userId);
  }
  return guestOwnerFromCookie(req);
}

interface MutationIdentity {
  owner: CartOwner;
  // Token a entregar cuando el navegador aún no tiene identidad anónima.
  newGuestToken: string | null;
}

function mutationIdentity(req: Request): MutationIdentity {
  if (req.auth) {
    return { owner: ownerForUser(req.auth.userId), newGuestToken: null };
  }
  const guest = guestOwnerFromCookie(req);
  if (guest) {
    return { owner: guest, newGuestToken: null };
  }
  const fresh = newGuestOwner();
  return { owner: fresh.owner, newGuestToken: fresh.token };
}

function deliverToken(res: Response, token: string | null): void {
  if (token) {
    setCartCookie(res, token);
  }
}

export const getCartHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const owner = resolveOwner(req);
  if (!owner) {
    res.status(200).json({ data: { cart: null, ...emptyView(store.currency) } });
    return;
  }
  const { cart, staleGuestToken } = await findUsableCart(deps, store, owner);
  if (staleGuestToken) {
    clearCartCookie(res);
  }
  const view = await toCartView(deps, store, cart);
  res.status(200).json({ data: view });
});

function emptyView(currency: string) {
  return { items: [], subtotal: '0.00', currency, okCount: 0, totalCount: 0 };
}

export const addCartItemHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const input = parseBody(cartAddSchema, req.body);
  const identity = mutationIdentity(req);
  const ensured = await addCartItem(deps, store, identity.owner, input);
  deliverToken(res, identity.newGuestToken ?? ensured.rotatedGuest?.token ?? null);
  const view = await toCartView(deps, store, ensured.cart);
  res.status(200).json({ data: view });
});

export const updateCartItemHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const input = parseBody(cartUpdateSchema, req.body);
  const variantId = req.params['variantId'];
  if (typeof variantId !== 'string' || variantId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta la variante');
  }
  const identity = mutationIdentity(req);
  const ensured = await updateCartItem(deps, store, identity.owner, variantId, input);
  deliverToken(res, identity.newGuestToken ?? ensured.rotatedGuest?.token ?? null);
  const view = await toCartView(deps, store, ensured.cart);
  res.status(200).json({ data: view });
});

export const removeCartItemHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const variantId = req.params['variantId'];
  if (typeof variantId !== 'string' || variantId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta la variante');
  }
  const identity = mutationIdentity(req);
  const ensured = await removeCartItem(deps, store, identity.owner, variantId);
  deliverToken(res, identity.newGuestToken ?? ensured.rotatedGuest?.token ?? null);
  const view = await toCartView(deps, store, ensured.cart);
  res.status(200).json({ data: view });
});

export const clearCartHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const identity = mutationIdentity(req);
  const ensured = await clearCart(deps, store, identity.owner);
  deliverToken(res, identity.newGuestToken ?? ensured.rotatedGuest?.token ?? null);
  const view = await toCartView(deps, store, ensured.cart);
  res.status(200).json({ data: view });
});

export const syncCartHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const input = parseBody(cartSyncSchema, req.body);
  const identity = mutationIdentity(req);
  const { ensured, report } = await syncCart(deps, store, identity.owner, input);
  deliverToken(res, identity.newGuestToken ?? ensured.rotatedGuest?.token ?? null);
  const view = await toCartView(deps, store, ensured.cart);
  res.status(200).json({ data: { ...view, sync: report } });
});

// Fusión invitado → usuario (D32). Requiere sesión + CSRF como toda
// operación autenticada con cookies; el contrato de /auth/login no cambia:
// el storefront la invoca tras el login.
export const mergeCartHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  const guest = guestOwnerFromCookie(req);
  if (!guest) {
    const ensured = await findUsableCart(deps, store, ownerForUser(auth.userId));
    const view = await toCartView(deps, store, ensured.cart);
    res.status(200).json({ data: { ...view, merge: { merged: false, moved: 0, dropped: [] } } });
    return;
  }
  const { ensured, report } = await mergeGuestCart(deps, store, auth.userId, guest);
  if (report.merged) {
    clearCartCookie(res);
  }
  const view = await toCartView(deps, store, ensured.cart);
  res.status(200).json({ data: { ...view, merge: report } });
});

// Recupero de carrito abandonado (B5.3). El token es la autorización: no se
// exige CSRF de sesión porque la operación no actúa sobre la sesión actual.
// El enlace trae el token en el fragmento y el cliente lo envía por POST.
export const recoverCartHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = cartDeps();
  const store = await loadStore(req);
  const input = parseBody(cartRecoverSchema, req.body);
  const outcome = await recoverCart(deps, store, input.token, req.auth?.userId ?? null);

  switch (outcome.result) {
    case 'INVALID':
      throw new AppError(404, 'RECOVERY_INVALID', 'El enlace de recuperación no es válido');
    case 'EXPIRED':
      throw new AppError(410, 'RECOVERY_EXPIRED', 'El enlace de recuperación venció');
    case 'USED':
      throw new AppError(409, 'RECOVERY_USED', 'El enlace de recuperación ya fue usado');
    case 'UNAVAILABLE':
      throw new AppError(409, 'RECOVERY_UNAVAILABLE', 'El carrito ya no se puede recuperar');
    case 'AUTH_REQUIRED':
      res.status(200).json({ data: { recovered: false, authRequired: true, cart: null } });
      return;
    case 'SUCCESS': {
      if (outcome.guestToken) {
        setCartCookie(res, outcome.guestToken);
      }
      const view = await toCartView(deps, store, outcome.cart);
      res.status(200).json({ data: { recovered: true, authRequired: false, ...view } });
      return;
    }
  }
});
