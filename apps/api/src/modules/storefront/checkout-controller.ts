import type { Request, Response } from 'express';
import { checkoutAdvanceSchema, manualQuoteTokenSchema } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody } from '../../lib/validation.js';
import {
  acceptManualQuoteByToken,
  requestManualQuote,
  resolveManualQuoteByToken,
} from '../shipping/manual-quote-service.js';
import { loadStore } from './controller.js';
import { setCartCookie } from './cart-controller.js';
import { newGuestOwner, ownerForGuestToken, ownerForUser, type CartOwner } from './cart-service.js';
import {
  advanceCheckout,
  cancelCheckout,
  checkoutDeps,
  getCheckoutView,
  resolveCheckout,
  startCheckout,
} from './checkout-service.js';

export const CHECKOUT_COOKIE = 'checkout';

function checkoutCookieMaxAgeMs(): number {
  return getEnv().CHECKOUT_TTL_HOURS * 60 * 60 * 1000;
}

function isSecureCookie(): boolean {
  return getEnv().NODE_ENV === 'production';
}

function setCheckoutCookie(res: Response, token: string): void {
  res.cookie(CHECKOUT_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureCookie(),
    path: '/',
    maxAge: checkoutCookieMaxAgeMs(),
  });
}

function clearCheckoutCookie(res: Response): void {
  res.clearCookie(CHECKOUT_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureCookie(),
    path: '/',
  });
}

function checkoutTokenFromCookie(req: Request): string | null {
  const raw = req.cookies?.[CHECKOUT_COOKIE];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

export const CART_COOKIE = 'cart';

function guestOwnerFromCookie(req: Request): CartOwner | null {
  const raw = req.cookies?.[CART_COOKIE];
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }
  return ownerForGuestToken(raw);
}

// Dueño efectivo del carrito: sesión válida o identidad anónima por cookie.
// El dueño del checkout siempre coincide con el del carrito al crearlo.
function resolveOwner(req: Request): CartOwner | null {
  if (req.auth) {
    return ownerForUser(req.auth.userId);
  }
  return guestOwnerFromCookie(req);
}

async function requireResolvedCheckout(req: Request) {
  const deps = checkoutDeps();
  const store = await loadStore(req);
  const owner = resolveOwner(req);
  const { resolved, staleToken } = await resolveCheckout(
    deps,
    store,
    owner,
    checkoutTokenFromCookie(req),
  );
  return { deps, store, resolved, staleToken };
}

export const startCheckoutHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = checkoutDeps();
  const store = await loadStore(req);
  let owner = resolveOwner(req);
  if (!owner) {
    // Invitado sin carrito: identidad nueva con su cookie; si el carrito
    // está vacío la creación responde CART_EMPTY (sin filas basura).
    const fresh = newGuestOwner();
    owner = fresh.owner;
    setCartCookie(res, fresh.token);
  }
  const { session, cart, issuedToken } = await startCheckout(
    deps,
    store,
    owner,
    checkoutTokenFromCookie(req),
  );
  void session;
  if (issuedToken) {
    setCheckoutCookie(res, issuedToken);
  }
  const view = await getCheckoutView(deps, store, { session, owner });
  void cart;
  res.status(201).json({ data: view });
});

export const getCheckoutHandler = asyncHandler(async (req: Request, res: Response) => {
  const { deps, store, resolved, staleToken } = await requireResolvedCheckout(req);
  if (!resolved) {
    if (staleToken) {
      clearCheckoutCookie(res);
    }
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const view = await getCheckoutView(deps, store, resolved);
  res.status(200).json({ data: view });
});

export const advanceCheckoutHandler = asyncHandler(async (req: Request, res: Response) => {
  const { deps, store, resolved, staleToken } = await requireResolvedCheckout(req);
  if (!resolved) {
    if (staleToken) {
      clearCheckoutCookie(res);
    }
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const input = parseBody(checkoutAdvanceSchema, req.body);
  const view = await advanceCheckout(deps, store, resolved, input);
  res.status(200).json({ data: view });
});

export const cancelCheckoutHandler = asyncHandler(async (req: Request, res: Response) => {
  const { deps, resolved, staleToken } = await requireResolvedCheckout(req);
  if (!resolved) {
    if (staleToken) {
      clearCheckoutCookie(res);
    }
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  await cancelCheckout(deps, resolved);
  clearCheckoutCookie(res);
  res.status(200).json({ data: { ok: true } });
});

// Cotización manual Zona 4: solicitud, lectura por enlace y aceptación
// explícita. Todas exigen el checkout vigente del mismo dueño (cookie/sesión);
// el token nunca reemplaza esa vinculación y se recibe solo por POST.
export const requestManualQuoteHandler = asyncHandler(async (req: Request, res: Response) => {
  const { resolved, staleToken } = await requireResolvedCheckout(req);
  if (!resolved) {
    if (staleToken) {
      clearCheckoutCookie(res);
    }
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const quote = await requestManualQuote(requireDb(), { session: resolved.session }, new Date());
  res.status(201).json({ data: { quote } });
});

export const resolveManualQuoteHandler = asyncHandler(async (req: Request, res: Response) => {
  const { resolved, staleToken } = await requireResolvedCheckout(req);
  if (!resolved) {
    if (staleToken) {
      clearCheckoutCookie(res);
    }
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const input = parseBody(manualQuoteTokenSchema, req.body);
  const quote = await resolveManualQuoteByToken(
    requireDb(),
    { session: resolved.session },
    input.token,
    new Date(),
  );
  res.status(200).json({ data: { quote } });
});

export const acceptManualQuoteHandler = asyncHandler(async (req: Request, res: Response) => {
  const { resolved, staleToken } = await requireResolvedCheckout(req);
  if (!resolved) {
    if (staleToken) {
      clearCheckoutCookie(res);
    }
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const input = parseBody(manualQuoteTokenSchema, req.body);
  const quote = await acceptManualQuoteByToken(
    requireDb(),
    { session: resolved.session },
    input.token,
    new Date(),
  );
  res.status(200).json({ data: { quote } });
});
