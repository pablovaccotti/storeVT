import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { noStore } from '../../lib/no-store.js';
import { optionalAuth, requireAuth, requireCsrf, requireCsrfForSession } from '../identity/auth.js';
import * as cart from './cart-controller.js';
import * as checkout from './checkout-controller.js';
import * as controller from './controller.js';
import * as orders from './order-controller.js';

// Rutas públicas de la tienda: sin autenticación. El tenant se resuelve en
// servidor desde el slug (D29); el rate-limit global de /api/ aplica.
export const storefrontRouter = Router();

storefrontRouter.get('/public/stores/:storeSlug', controller.getStoreHandler);
storefrontRouter.get(
  '/public/stores/:storeSlug/shipping/geography',
  controller.getShippingGeographyHandler,
);
storefrontRouter.get('/public/stores/:storeSlug/categories', controller.listCategoriesHandler);
storefrontRouter.get('/public/stores/:storeSlug/products', controller.listProductsHandler);
storefrontRouter.get(
  '/public/stores/:storeSlug/products/:productSlug',
  controller.getProductHandler,
);
storefrontRouter.post('/public/stores/:storeSlug/cart/validate', controller.validateCartHandler);

// Carrito persistido (B5.0, D31): identidad por sesión o cookie anónima
// (optionalAuth, sin 401); la tienda siempre se resuelve del slug. Las
// mutaciones con sesión exigen CSRF (requireCsrfForSession); el invitado
// sigue el régimen público.
storefrontRouter.get('/public/stores/:storeSlug/cart', optionalAuth, cart.getCartHandler);
storefrontRouter.post(
  '/public/stores/:storeSlug/cart/items',
  optionalAuth,
  requireCsrfForSession,
  cart.addCartItemHandler,
);
storefrontRouter.put(
  '/public/stores/:storeSlug/cart/items/:variantId',
  optionalAuth,
  requireCsrfForSession,
  cart.updateCartItemHandler,
);
storefrontRouter.delete(
  '/public/stores/:storeSlug/cart/items/:variantId',
  optionalAuth,
  requireCsrfForSession,
  cart.removeCartItemHandler,
);
storefrontRouter.delete(
  '/public/stores/:storeSlug/cart',
  optionalAuth,
  requireCsrfForSession,
  cart.clearCartHandler,
);
storefrontRouter.post(
  '/public/stores/:storeSlug/cart/sync',
  optionalAuth,
  requireCsrfForSession,
  cart.syncCartHandler,
);
// Fusión invitado → usuario (D32): operación autenticada con CSRF, como
// toda mutación con sesión. No altera el contrato de /auth/login.
storefrontRouter.post(
  '/public/stores/:storeSlug/cart/merge',
  requireAuth,
  requireCsrf,
  cart.mergeCartHandler,
);
// Recupero de carrito abandonado (B5.3). La autorización es el token de un
// solo uso, no la sesión: por eso no lleva CSRF. `noStore` evita cachear la
// vista del carrito devuelta.
storefrontRouter.post(
  '/public/stores/:storeSlug/cart/recover',
  noStore,
  optionalAuth,
  cart.recoverCartHandler,
);

// Checkout (B5.1): prepara la compra desde el carrito validado. Sin pedido,
// sin pago, sin reserva de stock. Mutaciones con sesión exigen CSRF.
// `noStore` en las cuatro rutas: la vista incluye contacto y dirección.
storefrontRouter.post(
  '/public/stores/:storeSlug/checkout',
  noStore,
  optionalAuth,
  requireCsrfForSession,
  checkout.startCheckoutHandler,
);
storefrontRouter.get(
  '/public/stores/:storeSlug/checkout',
  noStore,
  optionalAuth,
  checkout.getCheckoutHandler,
);
storefrontRouter.patch(
  '/public/stores/:storeSlug/checkout',
  noStore,
  optionalAuth,
  requireCsrfForSession,
  checkout.advanceCheckoutHandler,
);
storefrontRouter.delete(
  '/public/stores/:storeSlug/checkout',
  noStore,
  optionalAuth,
  requireCsrfForSession,
  checkout.cancelCheckoutHandler,
);

// Cotización manual Zona 4: rate-limit específico contra fuerza bruta /
// enumeración de tokens (además del límite global). El token viaja por cuerpo
// POST, nunca en URL/logs; las respuestas no se cachean.
const manualQuoteLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
storefrontRouter.post(
  '/public/stores/:storeSlug/checkout/manual-quote',
  noStore,
  manualQuoteLimiter,
  optionalAuth,
  requireCsrfForSession,
  checkout.requestManualQuoteHandler,
);
storefrontRouter.post(
  '/public/stores/:storeSlug/checkout/manual-quote/resolve',
  noStore,
  manualQuoteLimiter,
  optionalAuth,
  requireCsrfForSession,
  checkout.resolveManualQuoteHandler,
);
storefrontRouter.post(
  '/public/stores/:storeSlug/checkout/manual-quote/accept',
  noStore,
  manualQuoteLimiter,
  optionalAuth,
  requireCsrfForSession,
  checkout.acceptManualQuoteHandler,
);

// Pedido PENDING (B5.2a): conversión transaccional e idempotente de una
// sesión REVIEW. Sin pago, sin cambios de estado. PENDING no significa
// pagado. `noStore` en las tres rutas: la vista incluye datos personales.
storefrontRouter.post(
  '/public/stores/:storeSlug/checkout/order',
  optionalAuth,
  requireCsrfForSession,
  noStore,
  orders.createOrderHandler,
);
storefrontRouter.get(
  '/public/stores/:storeSlug/orders/:number',
  optionalAuth,
  noStore,
  orders.getOrderHandler,
);
storefrontRouter.post(
  '/public/stores/:storeSlug/orders/:number/cancel',
  optionalAuth,
  requireCsrfForSession,
  noStore,
  orders.cancelOrderHandler,
);
