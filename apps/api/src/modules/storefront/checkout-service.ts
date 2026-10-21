import { Prisma } from '@prisma/client';
import type { CheckoutStep } from '@prisma/client';
import type { CheckoutAdvanceInput } from '@tienda-saas/validation';
import { checkoutStepDataSchemas } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { hashToken, newSessionToken } from '../identity/tokens.js';
import {
  createCheckoutRepository,
  type CheckoutRepository,
  type CheckoutRow,
} from './checkout-repository.js';
import {
  cartDeps,
  findUsableCart,
  ownerForGuestToken,
  ownerForUser,
  toCartView,
  type CartDeps,
  type CartOwner,
  type CartView,
} from './cart-service.js';
import { storefrontDeps, type ResolvedStore, type StorefrontDeps } from './service.js';
import { getShippingTotal } from './shipping-config.service.js';

export const CHECKOUT_STEPS: CheckoutStep[] = [
  'CONTACT',
  'ADDRESS',
  'SHIPPING',
  'PAYMENT',
  'REVIEW',
];

export interface CheckoutDeps extends StorefrontDeps, CartDeps {
  checkout: CheckoutRepository;
}

export function checkoutDeps(): CheckoutDeps {
  const db = requireDb();
  const cart = cartDeps();
  return { ...storefrontDeps(), cart: cart.cart, checkout: createCheckoutRepository(db) };
}

export function newCheckoutToken(): { token: string; tokenHash: string } {
  // Token de 256 bits independiente del carrito (nunca se reutiliza el token
  // de otra cookie como autorización); solo el hash se persiste.
  const token = newSessionToken();
  return { token, tokenHash: hashToken(token) };
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export interface CheckoutView {
  session: {
    status: CheckoutRow['status'];
    currentStep: CheckoutStep;
    contact: unknown;
    address: unknown;
    shippingMethod: string | null;
    paymentMethod: string | null;
    expiresAt: string;
    // Importes confirmados en REVIEW. Nullable: antes de REVIEW no hay
    // cotización confirmada y las sesiones antiguas no tienen baseline.
    review: {
      subtotal: string | null;
      shippingTotal: string | null;
      shippingMethod: string | null;
      total: string | null;
    };
  };
  cart: CartView;
}

function centsOf(amount: { toString(): string }): number {
  return Math.round(Number(amount.toString()) * 100);
}

export function toCheckoutView(session: CheckoutRow, cart: CartView): CheckoutView {
  const subtotalCents = session.reviewSubtotal === null ? null : centsOf(session.reviewSubtotal);
  const shippingCents =
    session.reviewShippingTotal === null ? null : centsOf(session.reviewShippingTotal);
  const reviewSubtotal = subtotalCents === null ? null : (subtotalCents / 100).toFixed(2);
  const reviewShippingTotal = shippingCents === null ? null : (shippingCents / 100).toFixed(2);
  const reviewTotal =
    subtotalCents !== null && shippingCents !== null
      ? ((subtotalCents + shippingCents) / 100).toFixed(2)
      : null;

  return {
    session: {
      status: session.status,
      currentStep: session.currentStep,
      contact: session.contactJson,
      address: session.addressJson,
      shippingMethod: session.shippingMethod,
      paymentMethod: session.paymentMethod,
      expiresAt: session.expiresAt.toISOString(),
      review: {
        subtotal: reviewSubtotal,
        shippingTotal: reviewShippingTotal,
        shippingMethod: session.reviewShippingMethod,
        total: reviewTotal,
      },
    },
    cart,
  };
}

async function expireIfNeeded(deps: CheckoutDeps, session: CheckoutRow): Promise<CheckoutRow> {
  if (session.status === 'ACTIVE' && session.expiresAt.getTime() <= Date.now()) {
    return deps.checkout.setStatus(session.id, 'EXPIRED');
  }
  return session;
}

function requireUsableCartView(cart: CartView): void {
  if (cart.totalCount === 0) {
    throw new AppError(422, 'CART_EMPTY', 'El carrito está vacío');
  }
  if (cart.okCount !== cart.totalCount) {
    throw new AppError(422, 'CART_INVALID', 'El carrito cambió: revisá precios y disponibilidad');
  }
}

// Crea la sesión ACTIVE del carrito o devuelve la vigente (idempotente).
// Exige carrito existente no vacío y totalmente válido; nunca precios del
// cliente. No crea filas basura: sin carrito usable responde CART_EMPTY.
// Si el cliente perdió la cookie pero conserva la identidad del dueño, se
// rota el token (uno solo vigente) en lugar de duplicar sesiones.
export async function startCheckout(
  deps: CheckoutDeps,
  store: ResolvedStore,
  owner: CartOwner,
  presentedToken: string | null,
  now: Date = new Date(),
): Promise<{ session: CheckoutRow; cart: CartView; issuedToken: string | null }> {
  const { cart: usable, staleGuestToken } = await findUsableCart(deps, store, owner, now);
  void staleGuestToken;
  if (!usable) {
    throw new AppError(422, 'CART_EMPTY', 'El carrito está vacío');
  }
  const active =
    usable.status === 'ACTIVE' ? usable : await deps.cart.setStatus(usable.id, 'ACTIVE', now);
  const cart = await toCartView(deps, store, active);
  requireUsableCartView(cart);
  const previous = await deps.checkout.findActiveByCart(active.id);
  if (previous) {
    if (previous.ownerKey !== owner.ownerKey) {
      // Sesión ajena en el mismo carrito: no se adopta ni se revela.
      throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
    }
    const current = await expireIfNeeded(deps, previous);
    if (current.status === 'ACTIVE') {
      if (presentedToken && hashToken(presentedToken) === current.tokenHash) {
        return { session: current, cart, issuedToken: null };
      }
      const { token, tokenHash } = newCheckoutToken();
      const rotated = await deps.checkout.updateTokenHash(current.id, tokenHash);
      return { session: rotated, cart, issuedToken: token };
    }
  }
  const ttlMs = getEnv().CHECKOUT_TTL_HOURS * 60 * 60 * 1000;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { token, tokenHash } = newCheckoutToken();
    try {
      const session = await deps.checkout.create({
        tenantId: store.tenantId,
        storeId: store.id,
        cartId: active.id,
        ownerKey: owner.ownerKey,
        tokenHash,
        expiresAt: new Date(now.getTime() + ttlMs),
      });
      return { session, cart, issuedToken: token };
    } catch (err) {
      // Carrera de creación (índice parcial): se adopta la vigente.
      if (!isUniqueConflict(err)) {
        throw err;
      }
      const winner = await deps.checkout.findActiveByCart(active.id);
      if (winner && winner.ownerKey === owner.ownerKey) {
        const { token: rotatedToken, tokenHash: rotatedHash } = newCheckoutToken();
        const rotated = await deps.checkout.updateTokenHash(winner.id, rotatedHash);
        return { session: rotated, cart, issuedToken: rotatedToken };
      }
      if (attempt === 0) {
        continue;
      }
      throw new AppError(409, 'CHECKOUT_CONFLICT', 'Ya existe una compra en curso');
    }
  }
  throw new AppError(409, 'CHECKOUT_CONFLICT', 'Ya existe una compra en curso');
}

export interface ResolvedCheckout {
  session: CheckoutRow;
  owner: CartOwner;
}

// Resuelve la sesión por token y verifica dueño + vigencia. Ante token
// ajeno, dueño distinto o sesión de otra tienda responde 404 genérico (sin
// enumerar). Indica si la cookie de checkout quedó rancia.
export async function resolveCheckout(
  deps: CheckoutDeps,
  store: ResolvedStore,
  owner: CartOwner | null,
  checkoutToken: string | null,
): Promise<{ resolved: ResolvedCheckout | null; staleToken: boolean }> {
  if (!checkoutToken) {
    return { resolved: null, staleToken: false };
  }
  const session = await deps.checkout.findByTokenHash(hashToken(checkoutToken));
  if (!session || session.storeId !== store.id || session.tenantId !== store.tenantId) {
    return { resolved: null, staleToken: false };
  }
  const current = await expireIfNeeded(deps, session);
  if (current.status !== 'ACTIVE') {
    return { resolved: null, staleToken: true };
  }
  if (!owner || owner.ownerKey !== current.ownerKey) {
    return { resolved: null, staleToken: false };
  }
  return { resolved: { session: current, owner }, staleToken: false };
}

export async function getCheckoutView(
  deps: CheckoutDeps,
  store: ResolvedStore,
  resolved: ResolvedCheckout,
): Promise<CheckoutView> {
  const cartRow = await deps.cart.findById(resolved.session.cartId);
  if (!cartRow) {
    // El carrito desapareció (p. ej. fusión tras login): la sesión deja de
    // ser válida; el comprador inicia otra sin reutilizarla.
    const expired = await deps.checkout.setStatus(resolved.session.id, 'EXPIRED');
    void expired;
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const cart = await toCartView(deps, store, cartRow);
  return toCheckoutView(resolved.session, cart);
}

// Avanza o reenvía el paso actual con datos validados. Reglas: sin saltos
// (destino = actual o siguiente), datos del paso anterior completos, y
// revalidación del carrito en cada transición. Transaccional con bloqueo de
// fila: avances concurrentes no se saltean ni se pisan.
export async function advanceCheckout(
  deps: CheckoutDeps,
  store: ResolvedStore,
  resolved: ResolvedCheckout,
  input: CheckoutAdvanceInput,
): Promise<CheckoutView> {
  const db = requireDb();
  const view = await db.$transaction(async (tx) => {
    const session = await tx.checkoutSession.findUnique({ where: { id: resolved.session.id } });
    if (!session || session.status !== 'ACTIVE') {
      throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      await tx.checkoutSession.update({
        where: { id: session.id },
        data: { status: 'EXPIRED' },
      });
      throw new AppError(410, 'CHECKOUT_EXPIRED', 'La compra expiró');
    }
    const currentIndex = CHECKOUT_STEPS.indexOf(session.currentStep);
    const targetIndex = CHECKOUT_STEPS.indexOf(input.step);
    if (targetIndex !== currentIndex && targetIndex !== currentIndex + 1) {
      throw new AppError(422, 'INVALID_STEP', 'Paso inválido para el estado actual');
    }
    // El paso se revalida contra lo persistido, nunca contra currentStep del cliente.
    const missing = CHECKOUT_STEPS.slice(0, targetIndex).filter(
      (step) => !stepComplete(session, step),
    );
    if (missing.length > 0) {
      throw new AppError(422, 'INCOMPLETE_STEP', 'Faltan datos de pasos anteriores');
    }
    const cartRow = await tx.cart.findUnique({ where: { id: session.cartId } });
    if (!cartRow) {
      await tx.checkoutSession.update({
        where: { id: session.id },
        data: { status: 'EXPIRED' },
      });
      throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
    }
    const updated = await tx.checkoutSession.update({
      where: { id: session.id },
      data: { currentStep: input.step, ...stepData(input) },
    });
    return updated;
  });
  const full = await deps.checkout.findByTokenHash(view.tokenHash);
  if (!full) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const cartRow = await deps.cart.findById(full.cartId);
  if (!cartRow) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const cart = await toCartView(deps, store, cartRow);
  requireUsableCartView(cart);
  if (input.step === 'REVIEW') {
    const shippingMethod = full.shippingMethod;
    if (!shippingMethod) {
      // REVIEW no puede alcanzarse sin SHIPPING, pero no se persiste una
      // tarifa cero inventada si el estado persistido está incompleto.
      throw new AppError(422, 'INCOMPLETE_STEP', 'Falta el método de envío');
    }
    // Baseline del total revisado (B5.2a/B5.2c): si los precios o la tarifa
    // de envío cambian después, la creación del pedido se bloquea hasta una
    // nueva revisión. La tarifa se calcula siempre en el servidor.
    const shippingTotal = await getShippingTotal(store.id, shippingMethod);
    const reviewed = await deps.checkout.setReview(full.id, {
      subtotal: cart.subtotal,
      shippingTotal: shippingTotal.toFixed(2),
      shippingMethod,
    });
    return toCheckoutView(reviewed, cart);
  }
  return toCheckoutView(full, cart);
}

function stepComplete(
  session: {
    contactJson: unknown;
    addressJson: unknown;
    shippingMethod: string | null;
    paymentMethod: string | null;
  },
  step: CheckoutStep,
): boolean {
  switch (step) {
    case 'CONTACT':
      return session.contactJson !== null && session.contactJson !== undefined;
    case 'ADDRESS':
      return session.addressJson !== null && session.addressJson !== undefined;
    case 'SHIPPING':
      return session.shippingMethod !== null;
    case 'PAYMENT':
      return session.paymentMethod !== null;
    case 'REVIEW':
      return true;
  }
}

function stepData(input: CheckoutAdvanceInput): {
  contactJson?: Prisma.InputJsonValue;
  addressJson?: Prisma.InputJsonValue;
  shippingMethod?: string;
  paymentMethod?: string;
} {
  // Recorte con el schema del paso (los datos ya pasaron la validación en el
  // borde; aquí solo se eliminan claves ajenas como importes del cliente).
  const stripped = checkoutStepDataSchemas[input.step].safeParse(input.data);
  if (!stripped.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Datos del paso inválidos');
  }
  const clean = stripped.data as { method?: string };
  switch (input.step) {
    case 'CONTACT':
      return { contactJson: clean as Prisma.InputJsonValue };
    case 'ADDRESS':
      return { addressJson: clean as Prisma.InputJsonValue };
    case 'SHIPPING':
      return { shippingMethod: clean.method };
    case 'PAYMENT':
      return { paymentMethod: clean.method };
    case 'REVIEW':
      return {};
  }
}

export async function cancelCheckout(
  deps: CheckoutDeps,
  resolved: ResolvedCheckout,
): Promise<void> {
  if (resolved.session.status === 'ACTIVE') {
    await deps.checkout.setStatus(resolved.session.id, 'CANCELLED');
  }
  // La cookie del carrito no se toca: el carrito persistido sigue vigente.
}

export { ownerForGuestToken, ownerForUser };
