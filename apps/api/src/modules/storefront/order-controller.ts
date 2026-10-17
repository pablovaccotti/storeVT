import type { NextFunction, Request, Response } from 'express';
import { orderCreateSchema, orderNumberSchema } from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { loadStore } from './controller.js';
import { ownerForGuestToken, ownerForUser, type CartOwner } from './cart-service.js';
import { checkoutDeps, resolveCheckout } from './checkout-service.js';
import { CART_COOKIE, CHECKOUT_COOKIE } from './checkout-controller.js';
import { createOrder, findOrderBySessionToken, getOrderView, orderDeps } from './order-service.js';
import { cancelOrder } from './order-service.js';

function checkoutTokenFromCookie(req: Request): string | null {
  const raw = req.cookies?.[CHECKOUT_COOKIE];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

// La vista del pedido expone datos personales (contacto, dirección, teléfono):
// prohíbe el almacenamiento en caches de navegador o proxy compartido. Se fija
// antes del handler, por lo que la cabecera también acompaña las respuestas
// de error de la misma ruta (middleware de errores reutiliza el mismo `res`).
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

function resolveOwner(req: Request): CartOwner | null {
  if (req.auth) {
    return ownerForUser(req.auth.userId);
  }
  const raw = req.cookies?.[CART_COOKIE];
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }
  return ownerForGuestToken(raw);
}

// Crea el pedido PENDING desde la sesión REVIEW del dueño (idempotente por
// sesión). Sin reserva de stock, sin pago: PENDING no significa pagado.
export const createOrderHandler = asyncHandler(async (req: Request, res: Response) => {
  parseBody(orderCreateSchema, req.body ?? {});
  const store = await loadStore(req);
  const owner = resolveOwner(req);
  if (!owner) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const deps = checkoutDeps();
  const { resolved } = await resolveCheckout(deps, store, owner, checkoutTokenFromCookie(req));
  if (resolved) {
    const { view, created } = await createOrder(orderDeps(), store, owner, resolved.session.id);
    res.status(created ? 201 : 200).json({ data: view });
    return;
  }
  // Reintento tardío: la sesión ya se convirtió y la resolución ACTIVE falla.
  // Si el token coincide con una sesión del dueño que ya generó su pedido,
  // se devuelve el existente (idempotencia) en lugar de 404.
  const retry = await findOrderBySessionToken(
    orderDeps(),
    store,
    owner,
    checkoutTokenFromCookie(req),
  );
  if (retry) {
    res.status(200).json({ data: retry });
    return;
  }
  throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
});

// Lectura del propio pedido por número. Dueño exacto o 404 genérico.
export const getOrderHandler = asyncHandler(async (req: Request, res: Response) => {
  const store = await loadStore(req);
  const owner = resolveOwner(req);
  if (!owner) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
  }
  const params = parseQuery(orderNumberSchema, req.params);
  const view = await getOrderView(orderDeps(), store, owner, params.number);
  res.status(200).json({ data: view });
});

// Cancelación por el dueño: solo pendientes; atómica con la liberación.
// Idempotente y sin tocar paymentStatus (sin reembolsos en esta fase).
export const cancelOrderHandler = asyncHandler(async (req: Request, res: Response) => {
  const store = await loadStore(req);
  const owner = resolveOwner(req);
  if (!owner) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido no encontrado');
  }
  const params = parseQuery(orderNumberSchema, req.params);
  const view = await cancelOrder(orderDeps(), store, owner, params.number);
  res.status(200).json({ data: view });
});
