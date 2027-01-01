import { Prisma } from '@prisma/client';
import type { CheckoutStep, FulfillmentType } from '@prisma/client';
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
import { lockActiveCheckoutSession } from './checkout-session-lock.js';
import { lockCartRow } from '../shipping/cart-snapshot.js';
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
import {
  loadStorePaymentConfig,
  lockStorePaymentConfigShared,
  isPaymentMethodEnabled,
  type StorePaymentConfigView,
} from './payment-config.js';
import { storefrontDeps, type ResolvedStore, type StorefrontDeps } from './service.js';
import {
  getShippingQuote,
  isShippingQuoteExpired,
  quoteSnapshotOf,
  readShippingQuoteSettings,
  requireShippingMethod,
  shippingTotalOf,
  type QuoteFulfillment,
  type ShippingQuote,
} from './shipping-config.service.js';
import {
  georefAddressPatch,
  hasGeorefSelection,
  resolveGeorefSelection,
} from '../shipping/georef-catalog.js';
import {
  acceptedManualQuoteForSessionTx,
  invalidateManualQuotesForCheckout,
  latestManualQuoteForSessionTx,
  manualQuoteDestinationMatches,
  serializePublicManualQuoteForSession,
  type PublicManualQuote,
} from '../shipping/manual-quote-service.js';

export const SHIPPING_QUOTE_EXPIRED_MESSAGE =
  'La cotización de envío expiró: volvé a seleccionar el método de envío';

export const CHECKOUT_STEPS: CheckoutStep[] = [
  'CONTACT',
  'ADDRESS',
  'SHIPPING',
  'PAYMENT',
  'REVIEW',
];

// Solo se avanza al siguiente paso, se reenvía el actual o se retrocede para
// corregir la entrega o el método de envío. REVIEW puede volver a ADDRESS o
// SHIPPING cuando el checkout rechazó la tarifa, la cobertura o el método.
// No hay saltos ni otros retrocesos arbitrarios desde el estado persistido.
export function isAllowedCheckoutTransition(current: CheckoutStep, target: CheckoutStep): boolean {
  const currentIndex = CHECKOUT_STEPS.indexOf(current);
  const targetIndex = CHECKOUT_STEPS.indexOf(target);
  if (targetIndex === currentIndex || targetIndex === currentIndex + 1) {
    return true;
  }
  if (current === 'SHIPPING') {
    return target === 'ADDRESS';
  }
  if (current === 'REVIEW') {
    return target === 'ADDRESS' || target === 'SHIPPING';
  }
  return false;
}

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
    fulfillment: QuoteFulfillment;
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
    // Estado público de la cotización manual Zona 4 de esta compra (sin token
    // ni hash). Permite mostrar solicitud pendiente, precio acordado o estado.
    manualQuote: PublicManualQuote | null;
  };
  cart: CartView;
  shipping: ShippingQuote | null;
  payment: StorePaymentConfigView;
}

function centsOf(amount: { toString(): string }): number {
  return Math.round(Number(amount.toString()) * 100);
}

export function fulfillmentOf(
  type: FulfillmentType | null,
  addressJson: unknown,
): QuoteFulfillment {
  if (type === 'PICKUP') {
    return 'pickup';
  }
  if (type === 'DELIVERY') {
    return 'delivery';
  }
  // Compatibilidad: sesiones anteriores a fulfillmentType pero con dirección.
  return addressJson === null || addressJson === undefined ? null : 'delivery';
}

export function toCheckoutView(
  session: CheckoutRow,
  cart: CartView,
  shipping: ShippingQuote | null = null,
  payment: StorePaymentConfigView = {
    cashEnabled: true,
    transferEnabled: true,
    transferAlias: null,
    transferHolder: null,
    transferInstructions: null,
  },
  manualQuote: PublicManualQuote | null = null,
): CheckoutView {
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
      fulfillment: fulfillmentOf(session.fulfillmentType, session.addressJson),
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
      manualQuote,
    },
    cart,
    shipping,
    payment,
  };
}

async function expireIfNeeded(deps: CheckoutDeps, session: CheckoutRow): Promise<CheckoutRow> {
  if (session.status === 'ACTIVE' && session.expiresAt.getTime() <= Date.now()) {
    const expired = await deps.checkout.transitionStatus(session.id, 'ACTIVE', 'EXPIRED');
    if (expired) {
      return expired;
    }
    const fresh = await deps.checkout.findById(session.id);
    if (fresh) {
      return fresh;
    }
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
    const expired = await deps.checkout.transitionStatus(resolved.session.id, 'ACTIVE', 'EXPIRED');
    void expired;
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const cart = await toCartView(deps, store, cartRow);
  const db = requireDb();
  const now = new Date();
  const manualState = await db.$transaction(async (tx) => {
    const accepted = await acceptedManualQuoteForSessionTx(tx, resolved.session, now);
    const latest = await latestManualQuoteForSessionTx(tx, resolved.session, now);
    return {
      accepted,
      publicQuote: serializePublicManualQuoteForSession(latest),
    };
  });
  const quote = await getShippingQuote(
    db,
    {
      storeId: store.id,
      subtotal: cart.subtotal,
      currency: cart.currency,
      fulfillment: fulfillmentOf(resolved.session.fulfillmentType, resolved.session.addressJson),
      address: resolved.session.addressJson,
      cartId: resolved.session.cartId,
    },
    { now, acceptedManualQuote: manualState.accepted },
  );
  const payment = await loadStorePaymentConfig(db, store.id);
  return toCheckoutView(resolved.session, cart, quote, payment, manualState.publicQuote);
}

// Avanza o reenvía el paso actual con datos validados. Reglas: sin saltos
// (destino = actual o siguiente), salvo volver de SHIPPING a ADDRESS o de
// REVIEW a ADDRESS/SHIPPING para corregir la entrega o el método de envío;
// datos del paso anterior completos y revalidación del carrito en cada
// transición. Transaccional con bloqueo de fila: avances concurrentes no se
// saltean ni se pisan.
export async function advanceCheckout(
  deps: CheckoutDeps,
  store: ResolvedStore,
  resolved: ResolvedCheckout,
  input: CheckoutAdvanceInput,
): Promise<CheckoutView> {
  const db = requireDb();
  const cartRow = await deps.cart.findById(resolved.session.cartId);
  if (!cartRow) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const cart = await toCartView(deps, store, cartRow);
  requireUsableCartView(cart);

  const result = await db.$transaction(async (tx) => {
    const now = new Date();
    // Orden canónico Cart → CheckoutSession → Quote, compartido con recuperación
    // y despacho. Bloquear primero el carrito impide que un avance de checkout
    // forme un ciclo con el claim/despacho que sostiene el carrito y espera la
    // sesión activa.
    await lockCartRow(tx, resolved.session.cartId);
    // Serializa los avances de la misma compra y la revocación de
    // `recoveryOptIn` contra la autorización final del despacho. El lock se
    // toma siempre sobre la única CheckoutSession ACTIVE del carrito, que es la
    // misma fila canónica que lee el despacho (ver
    // `notification-dispatch-repository.ts`). Una sesión histórica o
    // reemplazada no puede usarse para escribir consentimiento.
    const canonical = await lockActiveCheckoutSession(tx, {
      tenantId: resolved.session.tenantId,
      storeId: resolved.session.storeId,
      cartId: resolved.session.cartId,
    });
    if (!canonical || canonical.id !== resolved.session.id) {
      throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
    }
    const session = await tx.checkoutSession.findUnique({ where: { id: canonical.id } });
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
    const targetIndex = CHECKOUT_STEPS.indexOf(input.step);
    if (!isAllowedCheckoutTransition(session.currentStep, input.step)) {
      throw new AppError(422, 'INVALID_STEP', 'Paso inválido para el estado actual');
    }
    // El paso se revalida contra lo persistido, nunca contra currentStep del cliente.
    const missing = CHECKOUT_STEPS.slice(0, targetIndex).filter(
      (step) => !stepComplete(session, step),
    );
    if (missing.length > 0) {
      throw new AppError(422, 'INCOMPLETE_STEP', 'Faltan datos de pasos anteriores');
    }
    const preparedStep = stepData(input);
    const existingCart = await tx.cart.findUnique({ where: { id: session.cartId } });
    if (!existingCart) {
      await tx.checkoutSession.update({
        where: { id: session.id },
        data: { status: 'EXPIRED' },
      });
      throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
    }
    // La lectura previa a la transacción pudo quedar vieja si una mutación del
    // carrito commiteó antes de obtener el lock. Recalcular aquí garantiza que
    // envío, totales y baseline de revisión usen el carrito ya bloqueado.
    const currentCart = await toCartView(deps, store, existingCart);
    requireUsableCartView(currentCart);

    let reviewed: { subtotal: string; shippingTotal: string; shippingMethod: string } | undefined;
    let shippingSnapshot:
      { shippingQuotedAt: Date; shippingQuoteJson: Prisma.InputJsonValue } | undefined;
    // Cambiar dirección o pasar a retiro invalida cualquier cotización manual
    // viva (solicitada, cotizada o aceptada) dentro de la misma transacción.
    if (input.step === 'ADDRESS') {
      const addressChanged =
        preparedStep.fulfillmentType === 'PICKUP' ||
        !manualQuoteDestinationMatches(
          session.addressJson,
          preparedStep.addressJson === Prisma.DbNull ? null : preparedStep.addressJson,
        );
      if (addressChanged) {
        await invalidateManualQuotesForCheckout(
          tx,
          { tenantId: session.tenantId, storeId: session.storeId, checkoutId: session.id },
          preparedStep.fulfillmentType === 'PICKUP' ? 'pickup_selected' : 'destination_changed',
          now,
        );
      }
    }
    let acceptedManualQuote: Awaited<ReturnType<typeof acceptedManualQuoteForSessionTx>> = null;
    if (input.step === 'PAYMENT') {
      const parsed = checkoutStepDataSchemas.PAYMENT.safeParse(input.data);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Datos del paso inválidos');
      }
      await lockStorePaymentConfigShared(tx, store.tenantId, store.id);
      const payment = await loadStorePaymentConfig(tx, store.id);
      if (!isPaymentMethodEnabled(payment, parsed.data.method)) {
        throw new AppError(
          422,
          'PAYMENT_METHOD_UNAVAILABLE',
          'El método de pago elegido no está disponible en esta tienda',
        );
      }
    }
    if (input.step === 'SHIPPING' || input.step === 'REVIEW') {
      acceptedManualQuote = await acceptedManualQuoteForSessionTx(tx, session, now);
      const quote = await getShippingQuote(
        tx,
        {
          storeId: store.id,
          subtotal: currentCart.subtotal,
          currency: currentCart.currency,
          fulfillment: fulfillmentOf(session.fulfillmentType, session.addressJson),
          address: session.addressJson,
          cartId: session.cartId,
        },
        // La fila del checkout está bloqueada: no se hace I/O de red. La
        // resolución geográfica ya quedó en caché al responder el paso previo.
        { geoCacheOnly: true, now, acceptedManualQuote },
      );
      if (input.step === 'SHIPPING') {
        const parsed = checkoutStepDataSchemas.SHIPPING.safeParse(input.data);
        if (!parsed.success) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Datos del paso inválidos');
        }
        const selected = requireShippingMethod(quote, parsed.data.method);
        shippingSnapshot = {
          shippingQuotedAt: new Date(),
          shippingQuoteJson: quoteSnapshotOf(quote, selected, {
            destination: session.addressJson,
            currency: currentCart.currency,
            now: new Date(),
          }),
        };
      } else {
        const shippingMethod = session.shippingMethod;
        if (!shippingMethod) {
          throw new AppError(422, 'INCOMPLETE_STEP', 'Falta el método de envío');
        }
        const { quoteTtlMinutes } = await readShippingQuoteSettings(tx, store.id);
        // Una cotización manual aceptada tiene su propia vigencia explícita:
        // manda hasta su vencimiento en lugar del TTL corto del checkout.
        if (
          !acceptedManualQuote &&
          isShippingQuoteExpired(session.shippingQuotedAt, quoteTtlMinutes)
        ) {
          throw new AppError(422, 'SHIPPING_QUOTE_EXPIRED', SHIPPING_QUOTE_EXPIRED_MESSAGE);
        }
        const selected = requireShippingMethod(quote, shippingMethod);
        shippingSnapshot = {
          shippingQuotedAt: new Date(),
          shippingQuoteJson: quoteSnapshotOf(quote, selected, {
            destination: session.addressJson,
            currency: currentCart.currency,
            now: new Date(),
          }),
        };
        if (session.paymentMethod === 'mercadopago') {
          throw new AppError(
            422,
            'PAYMENT_METHOD_UNAVAILABLE',
            'Mercado Pago no está disponible: elegí efectivo o transferencia',
          );
        }
        await lockStorePaymentConfigShared(tx, store.tenantId, store.id);
        const payment = await loadStorePaymentConfig(tx, store.id);
        if (!isPaymentMethodEnabled(payment, session.paymentMethod)) {
          throw new AppError(
            422,
            'PAYMENT_METHOD_UNAVAILABLE',
            'El método de pago elegido no está disponible en esta tienda: elegí otro',
          );
        }
        // Baseline del total revisado: si los precios o la tarifa de envío
        // cambian después, la creación del pedido se bloquea hasta una nueva
        // revisión. La tarifa se calcula siempre en el servidor.
        reviewed = {
          subtotal: currentCart.subtotal,
          shippingTotal: shippingTotalOf(quote, shippingMethod),
          shippingMethod,
        };
      }
    }

    const updatedSession = await tx.checkoutSession.update({
      where: { id: session.id },
      data: {
        currentStep: input.step,
        ...preparedStep,
        ...resetDownstream(input.step),
        ...(reviewed
          ? {
              reviewSubtotal: reviewed.subtotal,
              reviewShippingTotal: reviewed.shippingTotal,
              reviewShippingMethod: reviewed.shippingMethod,
            }
          : {}),
        ...(shippingSnapshot ?? {}),
      },
    });
    const acceptedAfterUpdate = await acceptedManualQuoteForSessionTx(tx, updatedSession, now);
    const latestQuote = await latestManualQuoteForSessionTx(tx, updatedSession, now);
    return {
      session: updatedSession,
      acceptedManualQuote: acceptedAfterUpdate,
      publicQuote: serializePublicManualQuoteForSession(latestQuote),
    };
  });

  const updated = result.session;
  const freshCartRow = await deps.cart.findById(updated.cartId);
  if (!freshCartRow) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const freshCart = await toCartView(deps, store, freshCartRow);
  requireUsableCartView(freshCart);
  const quote = await getShippingQuote(
    db,
    {
      storeId: store.id,
      subtotal: freshCart.subtotal,
      currency: freshCart.currency,
      fulfillment: fulfillmentOf(updated.fulfillmentType, updated.addressJson),
      address: updated.addressJson,
      cartId: updated.cartId,
    },
    { acceptedManualQuote: result.acceptedManualQuote },
  );
  const payment = await loadStorePaymentConfig(db, store.id);
  return toCheckoutView(updated, freshCart, quote, payment, result.publicQuote);
}

function stepComplete(
  session: {
    contactJson: unknown;
    addressJson: unknown;
    fulfillmentType: FulfillmentType | null;
    shippingMethod: string | null;
    paymentMethod: string | null;
  },
  step: CheckoutStep,
): boolean {
  switch (step) {
    case 'CONTACT':
      return session.contactJson !== null && session.contactJson !== undefined;
    case 'ADDRESS':
      if (session.fulfillmentType === 'PICKUP') {
        return true;
      }
      return session.addressJson !== null && session.addressJson !== undefined;
    case 'SHIPPING':
      return session.shippingMethod !== null;
    case 'PAYMENT':
      return session.paymentMethod !== null;
    case 'REVIEW':
      return true;
  }
}

// Al retroceder desde SHIPPING o reenviar un paso, se descartan las
// selecciones posteriores para no conservar un total revisado obsoleto.
function resetDownstream(step: CheckoutStep): {
  shippingMethod?: null;
  shippingQuotedAt?: null;
  shippingQuoteJson?: typeof Prisma.DbNull;
  paymentMethod?: null;
  reviewSubtotal?: null;
  reviewShippingTotal?: null;
  reviewShippingMethod?: null;
} {
  const targetIndex = CHECKOUT_STEPS.indexOf(step);
  return {
    ...(targetIndex < CHECKOUT_STEPS.indexOf('SHIPPING')
      ? { shippingMethod: null, shippingQuotedAt: null, shippingQuoteJson: Prisma.DbNull }
      : {}),
    ...(targetIndex < CHECKOUT_STEPS.indexOf('PAYMENT') ? { paymentMethod: null } : {}),
    ...(targetIndex < CHECKOUT_STEPS.indexOf('REVIEW')
      ? {
          reviewSubtotal: null,
          reviewShippingTotal: null,
          reviewShippingMethod: null,
        }
      : {}),
  };
}

function stepData(input: CheckoutAdvanceInput): {
  contactJson?: Prisma.InputJsonValue;
  addressJson?: Prisma.InputJsonValue | typeof Prisma.DbNull;
  fulfillmentType?: FulfillmentType;
  shippingMethod?: string;
  paymentMethod?: string;
} {
  // Se parsea una sola vez y se reutiliza el resultado ya recortado en la
  // transacción (evita aceptar datos distintos entre validación y escritura).
  // Recorte con el schema del paso (los datos ya pasaron la validación en el
  // borde; aquí solo se eliminan claves ajenas como importes del cliente).
  const stripped = checkoutStepDataSchemas[input.step].safeParse(input.data);
  if (!stripped.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Datos del paso inválidos');
  }
  switch (input.step) {
    case 'CONTACT':
      return { contactJson: stripped.data as Prisma.InputJsonValue };
    case 'ADDRESS': {
      const clean = stripped.data as {
        fulfillment: 'pickup' | 'delivery';
        street?: string;
        number?: string;
        floor?: string | null;
        city?: string;
        province?: string;
        postalCode?: string;
        notes?: string | null;
        provinceId?: string | null;
        municipalityId?: string | null;
        localityId?: string | null;
      };
      if (clean.fulfillment === 'pickup') {
        return { fulfillmentType: 'PICKUP', addressJson: Prisma.DbNull };
      }
      const { fulfillment, ...address } = clean;
      void fulfillment;
      if (hasGeorefSelection(address)) {
        const resolution = resolveGeorefSelection(address);
        if (!resolution) {
          throw new AppError(
            422,
            'SHIPPING_GEOGRAPHY_INVALID',
            'La provincia, el partido o la localidad seleccionados no son válidos',
          );
        }
        return {
          fulfillmentType: 'DELIVERY',
          addressJson: {
            ...address,
            ...georefAddressPatch(resolution),
          } as Prisma.InputJsonValue,
        };
      }
      return {
        fulfillmentType: 'DELIVERY',
        addressJson: address as Prisma.InputJsonValue,
      };
    }
    case 'SHIPPING':
      return { shippingMethod: (stripped.data as { method: string }).method };
    case 'PAYMENT':
      return { paymentMethod: (stripped.data as { method: string }).method };
    case 'REVIEW':
      return {};
  }
}

export async function cancelCheckout(
  deps: CheckoutDeps,
  resolved: ResolvedCheckout,
): Promise<void> {
  if (resolved.session.status === 'ACTIVE') {
    await deps.checkout.transitionStatus(resolved.session.id, 'ACTIVE', 'CANCELLED');
  }
  // La cookie del carrito no se toca: el carrito persistido sigue vigente.
}

export { ownerForGuestToken, ownerForUser };
