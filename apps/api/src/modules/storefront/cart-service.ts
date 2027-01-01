import { Prisma } from '@prisma/client';
import type { CartStatus } from '@prisma/client';
import type { CartAddInput, CartSyncInput, CartUpdateInput } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import {
  hashToken,
  newSessionToken,
  newAbandonToken,
  hashAbandonToken,
} from '../identity/tokens.js';
import { lockAbandonmentCart } from './cart-lock.js';
import {
  buildCanonicalCartSnapshot,
  cartSnapshotFingerprint,
  lockCartRow,
} from '../shipping/cart-snapshot.js';
import {
  invalidateManualQuotesForCartTx,
  invalidateManualQuotesForCartsTx,
} from '../shipping/manual-quote-service.js';
import {
  cartSelect,
  createCartRepository,
  type CartRepository,
  type CartRow,
} from './cart-repository.js';
import {
  storefrontDeps,
  validateCart,
  type ResolvedStore,
  type StorefrontDeps,
} from './service.js';

export const MAX_CART_LINES = 50;
export const MAX_LINE_QUANTITY = 99;

// Las mutaciones de un mismo carrito se serializan por fila. Bajo una rafaga
// concurrente, la espera de pool/lock puede superar el maxWait por defecto
// (2 s) y devolver 500 (P2028); este margen acotado evita ese falso fallo sin
// retener locks indefinidamente.
const CART_TX_MAX_WAIT_MS = 10_000;
const CART_TX_TIMEOUT_MS = 15_000;

export interface CartDeps extends StorefrontDeps {
  cart: CartRepository;
}

export function cartDeps(): CartDeps {
  const db = requireDb();
  return { ...storefrontDeps(), cart: createCartRepository(db) };
}

export type CartOwner =
  | { kind: 'user'; userId: string; ownerKey: string }
  | { kind: 'guest'; tokenHash: string; ownerKey: string };

export function ownerForUser(userId: string): CartOwner {
  return { kind: 'user', userId, ownerKey: `u:${userId}` };
}

export function ownerForGuestToken(token: string): Extract<CartOwner, { kind: 'guest' }> {
  const tokenHash = hashToken(token);
  return { kind: 'guest', tokenHash, ownerKey: `g:${tokenHash}` };
}

export function newGuestOwner(): {
  owner: Extract<CartOwner, { kind: 'guest' }>;
  token: string;
} {
  // Token de 256 bits (D31); solo el hash se persiste, nunca el token.
  const token = newSessionToken();
  return { owner: ownerForGuestToken(token), token };
}

// Estado efectivo por inactividad (D33): perezoso y determinista, sin
// scheduler. CONVERTED nunca cambia aquí (lo mueve el checkout, Fase 5).
export function effectiveStatus(
  cart: Pick<CartRow, 'status' | 'lastActivityAt'>,
  now: Date = new Date(),
): CartStatus {
  if (cart.status === 'CONVERTED' || cart.status === 'EXPIRED') {
    return cart.status;
  }
  const env = getEnv();
  const inactiveMs = now.getTime() - cart.lastActivityAt.getTime();
  if (inactiveMs >= env.CART_EXPIRED_AFTER_DAYS * 24 * 60 * 60 * 1000) {
    return 'EXPIRED';
  }
  if (cart.status === 'ACTIVE' && inactiveMs >= env.CART_ABANDONED_AFTER_MINUTES * 60 * 1000) {
    return 'ABANDONED';
  }
  return cart.status;
}

// Asegura que el estado efectivo del carrito esté persistido en la base de
// datos: ABANDONED tras el umbral de abandono y EXPIRED tras el de vencimiento.
// Solo escribe si el estado cambió. Está pensada para ser llamada por una tarea
// programada o en puntos de entrada de la API, no como efecto secundario.
export async function ensureAbandonedStatus(
  deps: CartDeps,
  cartId: string,
  now: Date = new Date(),
): Promise<CartStatus | 'NONE'> {
  const cartRow = await deps.cart.findById(cartId);
  if (!cartRow) {
    return 'NONE';
  }
  const effective = effectiveStatus(
    { status: cartRow.status, lastActivityAt: cartRow.lastActivityAt },
    now,
  );
  if (effective !== cartRow.status) {
    // Persiste también el vencimiento (EXPIRED), no solo ABANDONED.
    await deps.cart.setStatus(cartId, effective, now);
  }
  return effective;
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function isForeignKeyViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';
}

export const ABANDON_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export class ActiveAbandonTokenError extends Error {
  constructor() {
    super('El carrito ya tiene un enlace de recuperación activo');
    this.name = 'ActiveAbandonTokenError';
  }
}

// Estado del carrito después de intentar la recuperación.
// 'SUCCESS' -> recuperación exitosa, carrito reactivado a ACTIVE.
// 'EXPIRED' -> token vencido, no se consume ni se reactiva.
// 'USED' -> token ya consumido anteriormente.
// 'INVALID' -> token inválido, ajeno o carrito no recuperable.
export type AbandonRecoveryResult =
  | { result: 'SUCCESS'; cart: CartRow }
  | { result: 'EXPIRED'; reason: string }
  | { result: 'USED'; reason: string }
  | { result: 'INVALID'; reason: string };

// Genera un token de recuperación y persiste solo su hash. Valida primero que
// el carrito exista en el tenant indicado: la FK no garantiza esa coherencia
// porque cartId y tenantId son referencias independientes.
//
// `tx` permite participar de una transacción ya abierta (despacho de
// recuperación): la invalidación de los enlaces anteriores y la creación del
// nuevo quedan en la misma transacción que autoriza el envío, de modo que un
// rollback no deja una rotación parcial. Sin `tx` conserva su transacción
// propia, como en los llamadores que emiten el enlace por su cuenta.
export async function generateAbandonToken(
  deps: CartDeps,
  cartId: string,
  tenantId: string,
  tx?: Prisma.TransactionClient,
  options: { cartScopeLocked?: boolean } = {},
): Promise<string> {
  const token = newAbandonToken();
  const tokenHash = hashAbandonToken(token);

  // Un solo recupero activo por carrito (D16): al emitir un enlace nuevo se
  // invalidan los tokens anteriores sin usar. El enlace más reciente gana; los
  // viejos dejan de servir.
  const rotate = async (client: Prisma.TransactionClient): Promise<void> => {
    const active = await client.abandonToken.count({
      where: {
        cartId,
        tenantId,
        used: false,
        expiresAt: { gt: new Date() },
      },
    });
    if (active > 0) {
      throw new ActiveAbandonTokenError();
    }
    await client.abandonToken.updateMany({
      where: { cartId, tenantId, used: false },
      data: { used: true },
    });
    await client.abandonToken.create({
      data: {
        tokenHash,
        cartId,
        tenantId,
        expiresAt: new Date(Date.now() + ABANDON_TOKEN_TTL_MS),
        used: false,
      },
    });
  };

  if (tx) {
    // The dispatcher acquires these locks before CheckoutSession and
    // NotificationLog. Standalone transactional callers acquire them here.
    const cart = options.cartScopeLocked
      ? await tx.cart.findFirst({ where: { id: cartId, tenantId }, select: { id: true } })
      : await lockAbandonmentCart(tx, { cartId, tenantId });
    if (!cart) {
      throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
    }
    await rotate(tx);
    return token;
  }

  const cart = await deps.cart.findByIdForTenant(tenantId, cartId);
  if (!cart) {
    throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
  }

  const db = requireDb();
  try {
    await db.$transaction(async (client) => {
      const cart = await lockAbandonmentCart(client, { cartId, tenantId });
      if (!cart) {
        throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
      }
      await rotate(client);
    });
  } catch (err) {
    // El carrito o el tenant puedieron eliminarse entre la lectura y el
    // INSERT. La FK lo detecta; se traduce a 404 en vez de exponer un 500.
    if (isForeignKeyViolation(err)) {
      throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
    }
    throw err;
  }
  return token;
}

// Valida y consume un token de recuperación. El consumo y la reactivación son
// atómicos; toda actualización del carrito queda acotada por tenantId y solo
// se permite revivir un carrito ACTIVE/ABANDONED (EXPIRED y CONVERTED no se
// reactivan). El token se marca usado con una guarda para tolerar carreras.
export async function validateAndConsumeAbandonToken(
  deps: CartDeps,
  tokenHash: string,
  cartId: string,
  tenantId: string,
): Promise<AbandonRecoveryResult> {
  const existingCart = await deps.cart.findByIdForTenant(tenantId, cartId);
  if (!existingCart) {
    return { result: 'INVALID', reason: 'Carrito no encontrado' };
  }

  const db = requireDb();
  let abandonResult: AbandonRecoveryResult | null = null;

  await db.$transaction(async (tx) => {
    const cart = await lockAbandonmentCart(tx, { cartId, tenantId }, 'UPDATE');
    if (!cart || !['ACTIVE', 'ABANDONED'].includes(cart.status)) {
      abandonResult = { result: 'INVALID', reason: 'El carrito no se puede recuperar' };
      return;
    }
    const now = new Date();

    const token = await tx.abandonToken.findUnique({
      where: { tokenHash },
      select: { id: true, cartId: true, tenantId: true, used: true, expiresAt: true },
    });
    if (!token || token.cartId !== cartId || token.tenantId !== tenantId) {
      abandonResult = { result: 'INVALID', reason: 'Token inválido' };
      return;
    }
    if (token.used) {
      abandonResult = { result: 'USED', reason: 'Token ya consumido' };
      return;
    }
    if (token.expiresAt.getTime() <= now.getTime()) {
      abandonResult = { result: 'EXPIRED', reason: 'Token vencido' };
      return;
    }

    const claimed = await tx.abandonToken.updateMany({
      where: { id: token.id, used: false, expiresAt: { gt: now } },
      data: { used: true },
    });
    if (claimed.count === 0) {
      abandonResult = { result: 'INVALID', reason: 'Token inválido, vencido o ya consumido' };
      return;
    }

    const updated = await tx.cart.updateMany({
      where: {
        id: cartId,
        tenantId,
        status: { in: ['ACTIVE', 'ABANDONED'] },
      },
      data: { status: 'ACTIVE', lastActivityAt: now },
    });
    if (updated.count === 0) {
      await tx.abandonToken.updateMany({ where: { id: token.id }, data: { used: false } });
      abandonResult = { result: 'INVALID', reason: 'El carrito no se puede recuperar' };
      return;
    }

    const cartRow = await tx.cart.findFirst({
      where: { id: cartId, tenantId },
      select: cartSelect,
    });
    if (!cartRow) {
      await tx.abandonToken.updateMany({ where: { id: token.id }, data: { used: false } });
      abandonResult = { result: 'INVALID', reason: 'Carrito no encontrado' };
      return;
    }
    abandonResult = { result: 'SUCCESS', cart: cartRow };
  });

  if (!abandonResult) {
    throw new AppError(500, 'ABANDON_TOKEN_ERROR', 'No se pudo validar el token');
  }
  return abandonResult;
}

export interface CartViewItem {
  variantId: string;
  quantity: number;
  ok: boolean;
  reason: 'NOT_FOUND' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK' | null;
  name: string | null;
  productSlug: string | null;
  variantName: string | null;
  sku: string | null;
  image: { path: string; alt: string | null } | null;
  price: string | null;
  compareAtPrice: string | null;
  stock: number | null;
}

export interface CartView {
  cart: {
    status: CartStatus;
    currency: string;
    lastActivityAt: string;
  } | null;
  items: CartViewItem[];
  subtotal: string;
  currency: string;
  okCount: number;
  totalCount: number;
}

export function emptyCartView(currency: string): CartView {
  return {
    cart: null,
    items: [],
    subtotal: '0.00',
    currency,
    okCount: 0,
    totalCount: 0,
  };
}

// Vista canónica: reutiliza la semántica de `validateCart` (precios y stock
// vigentes del servidor, mismos motivos y subtotal). Nunca precios del cliente.
export async function toCartView(
  deps: CartDeps,
  store: ResolvedStore,
  cart: CartRow | null,
): Promise<CartView> {
  if (!cart) {
    return emptyCartView(store.currency);
  }
  const lines = await deps.cart.listItems(cart.id);
  const validated = await validateCart(deps, store, {
    items: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
  });
  return {
    cart: {
      status: cart.status,
      currency: cart.currency,
      lastActivityAt: cart.lastActivityAt.toISOString(),
    },
    ...validated,
  };
}

// Aplica la transición perezosa que corresponda y la persiste (idempotente).
async function applyStatusTransition(deps: CartDeps, cart: CartRow, now: Date): Promise<CartRow> {
  const next = effectiveStatus(cart, now);
  if (next === cart.status) {
    return cart;
  }
  return deps.cart.setStatus(cart.id, next, now);
}

// Lectura: carrito vigente sin crearlo. Devuelve null si no hay o si expiró
// (un EXPIRED nunca se reactiva). Indica si la cookie invitada quedó rancia.
export async function findUsableCart(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  now: Date = new Date(),
): Promise<{ cart: CartRow | null; staleGuestToken: boolean }> {
  const active = await deps.cart.findByOwner(store.id, owner.ownerKey, 'ACTIVE');
  const candidate = active ?? (await deps.cart.findByOwner(store.id, owner.ownerKey, 'ABANDONED'));
  if (!candidate) {
    return { cart: null, staleGuestToken: false };
  }
  const current = await applyStatusTransition(deps, candidate, now);
  if (current.status === 'EXPIRED') {
    return { cart: null, staleGuestToken: owner.kind === 'guest' };
  }
  return { cart: current, staleGuestToken: false };
}

// Crea el carrito ACTIVE del dueño; ante carrera por la unicidad
// [storeId, ownerKey, status] reintenta leyendo el existente (P2002).
async function createActiveCart(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
): Promise<CartRow> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await deps.cart.create({
        tenantId: store.tenantId,
        storeId: store.id,
        ownerUserId: owner.kind === 'user' ? owner.userId : undefined,
        guestTokenHash: owner.kind === 'guest' ? owner.tokenHash : undefined,
        ownerKey: owner.ownerKey,
        currency: store.currency,
      });
    } catch (err) {
      if (!isUniqueConflict(err)) {
        throw err;
      }
      const existing = await deps.cart.findByOwner(store.id, owner.ownerKey, 'ACTIVE');
      if (existing) {
        return existing;
      }
    }
  }
  throw new AppError(409, 'CART_CONFLICT', 'No se pudo crear el carrito');
}

export interface EnsuredCart {
  cart: CartRow;
  // Rotación cuando el carrito anterior expiró: el controlador debe entregar
  // el token nuevo en cookie; el viejo ya no resuelve ningún carrito.
  rotatedGuest: { owner: CartOwner; token: string } | null;
}

// Carrito ACTIVE listo para mutar. Un carrito EXPIRED nunca se reactiva:
// se crea uno fresco (al invitado con token nuevo). Un ABANDONED con nueva
// actividad revive a ACTIVE (sigue siendo inactivo solo sin actividad, D33).
// El dueño invitado lo provee el controlador (cookie vigente o token nuevo).
export async function ensureActiveCart(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  now: Date = new Date(),
): Promise<EnsuredCart> {
  const existing = await deps.cart.findByOwner(store.id, owner.ownerKey, 'ACTIVE');
  if (!existing) {
    const abandoned = await deps.cart.findByOwner(store.id, owner.ownerKey, 'ABANDONED');
    if (abandoned) {
      const current = await applyStatusTransition(deps, abandoned, now);
      if (current.status !== 'EXPIRED') {
        return { cart: await reviveCart(deps, store, owner, current, now), rotatedGuest: null };
      }
    }
    return { cart: await createActiveCart(deps, store, owner), rotatedGuest: null };
  }
  const current = await applyStatusTransition(deps, existing, now);
  if (current.status === 'EXPIRED') {
    if (owner.kind === 'guest') {
      const rotated = newGuestOwner();
      const cart = await createActiveCart(deps, store, rotated.owner);
      return { cart, rotatedGuest: rotated };
    }
    return { cart: await createActiveCart(deps, store, owner), rotatedGuest: null };
  }
  if (current.status === 'ABANDONED') {
    return { cart: await reviveCart(deps, store, owner, current, now), rotatedGuest: null };
  }
  return { cart: current, rotatedGuest: null };
}

async function reviveCart(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  cart: CartRow,
  now: Date,
): Promise<CartRow> {
  try {
    return await deps.cart.setStatus(cart.id, 'ACTIVE', now);
  } catch (err) {
    // Otro carrito tomó ACTIVE en carrera (índice parcial): se adopta.
    if (!isUniqueConflict(err)) {
      throw err;
    }
    const active = await deps.cart.findByOwner(store.id, owner.ownerKey, 'ACTIVE');
    if (active) {
      return active;
    }
    throw new AppError(409, 'CART_CONFLICT', 'No se pudo reactivar el carrito');
  }
}

async function checkedVariant(
  deps: CartDeps,
  store: ResolvedStore,
  variantId: string,
): Promise<{ productId: string }> {
  const found = await deps.storefront.findVariantsForValidation(store.tenantId, [variantId]);
  const variant = found[0];
  if (!variant) {
    throw new AppError(404, 'VARIANT_NOT_FOUND', 'La variante no existe en esta tienda');
  }
  if (variant.product.status !== 'PUBLISHED' || !variant.isActive) {
    throw new AppError(422, 'PRODUCT_UNAVAILABLE', 'El producto no está disponible');
  }
  return { productId: variant.product.id };
}

async function mutate(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  run: (db: ReturnType<typeof requireDb>, cart: CartRow, now: Date) => Promise<void>,
  now: Date = new Date(),
): Promise<EnsuredCart> {
  const db = requireDb();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ensured = await ensureActiveCart(deps, store, owner, now);
    const outcome = await db.$transaction(
      async (tx) => {
        // El lock explícito va primero y se revalida la fila: una fusión
        // concurrente pudo eliminar el carrito invitado tras el ensure. En ese
        // caso no se ejecuta `run` y se reintenta con un carrito fresco.
        await lockCartRow(tx, ensured.cart.id);
        const current = await tx.cart.findUnique({ where: { id: ensured.cart.id } });
        if (
          !current ||
          current.tenantId !== store.tenantId ||
          current.storeId !== store.id ||
          current.ownerKey !== ensured.cart.ownerKey ||
          current.status !== 'ACTIVE'
        ) {
          return null;
        }
        const touched = await tx.cart.update({
          where: { id: current.id },
          data: { lastActivityAt: now },
        });
        const before = cartSnapshotFingerprint(await buildCanonicalCartSnapshot(tx, touched));
        await run(tx as ReturnType<typeof requireDb>, touched, now);
        const after = cartSnapshotFingerprint(await buildCanonicalCartSnapshot(tx, touched));
        if (before !== after) {
          await invalidateManualQuotesForCartTx(
            tx,
            { tenantId: store.tenantId, storeId: store.id, cartId: touched.id },
            'cart_changed',
            now,
          );
        }
        return touched;
      },
      { maxWait: CART_TX_MAX_WAIT_MS, timeout: CART_TX_TIMEOUT_MS },
    );
    if (outcome) {
      return { cart: outcome, rotatedGuest: ensured.rotatedGuest };
    }
  }
  throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
}

export async function addCartItem(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  input: CartAddInput,
): Promise<EnsuredCart> {
  const { productId } = await checkedVariant(deps, store, input.variantId);
  return mutate(deps, store, owner, async (tx, cart) => {
    const total = await tx.cartItem.count({ where: { cartId: cart.id } });
    const incremented = await tx.cartItem.updateMany({
      where: { cartId: cart.id, variantId: input.variantId },
      data: { quantity: { increment: input.quantity } },
    });
    if (incremented.count === 0) {
      if (total >= MAX_CART_LINES) {
        throw new AppError(422, 'CART_TOO_MANY_LINES', 'El carrito admite hasta 50 líneas');
      }
      // Incremento atómico primero: ante carreras simultáneas una sola
      // creación prospera (unicidad [cartId, variantId]) y la otra suma.
      try {
        await tx.cartItem.create({
          data: {
            cartId: cart.id,
            productId,
            variantId: input.variantId,
            quantity: input.quantity,
          },
        });
      } catch (err) {
        if (!isUniqueConflict(err)) {
          throw err;
        }
        await tx.cartItem.updateMany({
          where: { cartId: cart.id, variantId: input.variantId },
          data: { quantity: { increment: input.quantity } },
        });
      }
    }
    await tx.cartItem.updateMany({
      where: { cartId: cart.id, variantId: input.variantId, quantity: { gt: MAX_LINE_QUANTITY } },
      data: { quantity: MAX_LINE_QUANTITY },
    });
  });
}

export async function updateCartItem(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  variantId: string,
  input: CartUpdateInput,
): Promise<EnsuredCart> {
  await checkedVariant(deps, store, variantId);
  return mutate(deps, store, owner, async (tx, cart) => {
    const updated = await tx.cartItem.updateMany({
      where: { cartId: cart.id, variantId },
      data: { quantity: input.quantity },
    });
    if (updated.count === 0) {
      throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'La línea no está en el carrito');
    }
  });
}

export async function removeCartItem(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  variantId: string,
): Promise<EnsuredCart> {
  return mutate(deps, store, owner, async (tx, cart) => {
    const removed = await tx.cartItem.deleteMany({ where: { cartId: cart.id, variantId } });
    if (removed.count === 0) {
      throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'La línea no está en el carrito');
    }
  });
}

export async function clearCart(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
): Promise<EnsuredCart> {
  return mutate(deps, store, owner, async (tx, cart) => {
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
  });
}

// Sincronización: reemplaza las líneas por las locales validadas. Política
// determinista: duplicados se suman (tope 99); inexistentes/inactivas se
// descartan (se informan); más de 50 válidas → 422 sin pérdida silenciosa.
// El stock insuficiente NO descarta: queda flaggeado en la vista canónica.
export interface SyncReport {
  dropped: Array<{ variantId: string; reason: 'NOT_FOUND' | 'UNAVAILABLE' }>;
}

export async function syncCart(
  deps: CartDeps,
  store: ResolvedStore,
  owner: CartOwner,
  input: CartSyncInput,
): Promise<{ ensured: EnsuredCart; report: SyncReport }> {
  const merged = new Map<string, number>();
  for (const item of input.items) {
    merged.set(
      item.variantId,
      Math.min(MAX_LINE_QUANTITY, (merged.get(item.variantId) ?? 0) + item.quantity),
    );
  }
  const variantIds = [...merged.keys()];
  const found = await deps.storefront.findVariantsForValidation(store.tenantId, variantIds);
  const byId = new Map(found.map((variant) => [variant.id, variant]));
  const dropped: SyncReport['dropped'] = [];
  const valid: Array<{ productId: string; variantId: string; quantity: number }> = [];
  for (const variantId of variantIds) {
    const variant = byId.get(variantId);
    if (!variant) {
      dropped.push({ variantId, reason: 'NOT_FOUND' });
      continue;
    }
    if (variant.product.status !== 'PUBLISHED' || !variant.isActive) {
      dropped.push({ variantId, reason: 'UNAVAILABLE' });
      continue;
    }
    valid.push({ productId: variant.product.id, variantId, quantity: merged.get(variantId) ?? 1 });
  }
  if (valid.length > MAX_CART_LINES) {
    throw new AppError(422, 'CART_TOO_MANY_LINES', 'El carrito admite hasta 50 líneas');
  }
  const ensured = await mutate(deps, store, owner, async (tx, cart) => {
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    if (valid.length > 0) {
      await tx.cartItem.createManyAndReturn({
        data: valid.map((line) => ({ cartId: cart.id, ...line })),
      });
    }
  });
  return { ensured, report: { dropped } };
}

// Fusión al iniciar sesión (D32): invitado → usuario, misma tienda, en una
// transacción. Idempotente: sin carrito invitado es no-op; el invitado se
// elimina tras fusionar, así un reintento no duplica cantidades.
export interface MergeReport {
  merged: boolean;
  moved: number;
  dropped: Array<{ variantId: string; reason: 'NOT_FOUND' | 'UNAVAILABLE' | 'LIMIT_EXCEEDED' }>;
}

export async function mergeGuestCart(
  deps: CartDeps,
  store: ResolvedStore,
  userId: string,
  guest: CartOwner,
  now: Date = new Date(),
): Promise<{ ensured: EnsuredCart; report: MergeReport }> {
  if (guest.kind !== 'guest') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Identidad anónima inválida');
  }
  const db = requireDb();
  const user = ownerForUser(userId);
  const guestCart = await deps.cart.findByOwner(store.id, guest.ownerKey, 'ACTIVE');
  const userEnsured = await ensureActiveCart(deps, store, user, now);
  if (!guestCart) {
    return { ensured: userEnsured, report: { merged: false, moved: 0, dropped: [] } };
  }
  const outcome = await db.$transaction(
    async (tx) => {
      // Orden canónico de locks de recuperación: Advisory(cartId, tenant) →
      // Cart(es) → CheckoutSession → Quote. Los dos carritos se bloquean en
      // orden determinista por id antes de tocar sesiones o cotizaciones.
      const cartIds = [...new Set([userEnsured.cart.id, guestCart.id])].sort();
      for (const cartId of cartIds) {
        await lockAbandonmentCart(
          tx,
          { cartId, tenantId: store.tenantId, storeId: store.id },
          'UPDATE',
        );
      }
      // El borrado del carrito invitado cascada a sus sesiones y cotizaciones;
      // bloquear las sesiones después del carrito respeta el orden
      // Cart → CheckoutSession de recuperación y despacho.
      await tx.$queryRaw`
        SELECT "id" FROM "checkout_sessions"
        WHERE "cartId" = ${guestCart.id}
          AND "tenantId" = ${store.tenantId}
          AND "storeId" = ${store.id}
        ORDER BY "id" ASC
        FOR UPDATE
      `;
      const lockedUser = await tx.cart.findUnique({ where: { id: userEnsured.cart.id } });
      if (
        !lockedUser ||
        lockedUser.tenantId !== store.tenantId ||
        lockedUser.storeId !== store.id ||
        lockedUser.ownerKey !== user.ownerKey
      ) {
        throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
      }
      const userEffective = effectiveStatus(lockedUser, now);
      if (
        lockedUser.status === 'EXPIRED' ||
        lockedUser.status === 'CONVERTED' ||
        userEffective === 'EXPIRED'
      ) {
        throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
      }
      const activeUser = await tx.cart.update({
        where: { id: lockedUser.id },
        data: { status: 'ACTIVE', lastActivityAt: now },
      });
      const lockedGuest = await tx.cart.findUnique({ where: { id: guestCart.id } });
      if (
        !lockedGuest ||
        lockedGuest.tenantId !== store.tenantId ||
        lockedGuest.storeId !== store.id ||
        lockedGuest.ownerKey !== guest.ownerKey ||
        lockedGuest.ownerUserId !== null
      ) {
        return {
          merged: false as const,
          userCart: activeUser,
          moved: 0,
          dropped: [] as MergeReport['dropped'],
        };
      }
      const guestEffective = effectiveStatus(lockedGuest, now);
      if (guestEffective !== 'ACTIVE' && guestEffective !== 'ABANDONED') {
        if (guestEffective !== lockedGuest.status) {
          await tx.cart.update({
            where: { id: lockedGuest.id },
            data: { status: guestEffective, lastActivityAt: now },
          });
        }
        return {
          merged: false as const,
          userCart: activeUser,
          moved: 0,
          dropped: [] as MergeReport['dropped'],
        };
      }
      // Un pedido existente referencia al carrito con FK Restrict. No se puede
      // borrar el carrito invitado sin romper esa garantía; se rechaza la
      // fusión completa de forma controlada antes de modificar líneas.
      const linkedOrder = await tx.order.findFirst({
        where: {
          cartId: lockedGuest.id,
          tenantId: store.tenantId,
          storeId: store.id,
        },
        select: { id: true },
      });
      if (linkedOrder) {
        throw new AppError(
          409,
          'GUEST_CART_HAS_ORDER',
          'El carrito invitado ya tiene un pedido asociado y no se puede fusionar',
        );
      }
      // Releer líneas y variantes dentro de la transacción, ya con ambos
      // carritos bloqueados: una mutación concurrente no puede perderse ni
      // dejar el objetivo calculado con datos viejos.
      const guestLines = await tx.cartItem.findMany({
        where: { cartId: lockedGuest.id },
        orderBy: { createdAt: 'asc' },
        select: { variantId: true, quantity: true },
      });
      const userLines = await tx.cartItem.findMany({
        where: { cartId: activeUser.id },
        orderBy: { createdAt: 'asc' },
        select: { variantId: true, quantity: true },
      });
      const variantIds = [...new Set([...guestLines, ...userLines].map((line) => line.variantId))];
      const found =
        variantIds.length === 0
          ? []
          : await tx.productVariant.findMany({
              where: { tenantId: store.tenantId, id: { in: variantIds } },
              select: {
                id: true,
                isActive: true,
                product: { select: { id: true, status: true } },
              },
            });
      const byId = new Map(found.map((variant) => [variant.id, variant]));
      const userQty = new Map(userLines.map((line) => [line.variantId, line.quantity]));
      const dropped: MergeReport['dropped'] = [];
      const target: Array<{ productId: string; variantId: string; quantity: number }> = [];
      for (const line of userLines) {
        const variant = byId.get(line.variantId);
        if (variant && variant.product.status === 'PUBLISHED' && variant.isActive) {
          target.push({
            productId: variant.product.id,
            variantId: line.variantId,
            quantity: line.quantity,
          });
        }
      }
      let moved = 0;
      for (const line of guestLines) {
        const variant = byId.get(line.variantId);
        if (!variant) {
          dropped.push({ variantId: line.variantId, reason: 'NOT_FOUND' });
          continue;
        }
        if (variant.product.status !== 'PUBLISHED' || !variant.isActive) {
          dropped.push({ variantId: line.variantId, reason: 'UNAVAILABLE' });
          continue;
        }
        const current = userQty.get(line.variantId) ?? 0;
        if (current > 0 && target.length >= MAX_CART_LINES) {
          // La línea ya existe: solo suma cantidad.
        } else if (current === 0 && target.length >= MAX_CART_LINES) {
          dropped.push({ variantId: line.variantId, reason: 'LIMIT_EXCEEDED' });
          continue;
        }
        const quantity = Math.min(MAX_LINE_QUANTITY, current + line.quantity);
        userQty.set(line.variantId, quantity);
        const slot = target.find((entry) => entry.variantId === line.variantId);
        if (slot) {
          slot.quantity = quantity;
        } else {
          target.push({ productId: variant.product.id, variantId: line.variantId, quantity });
        }
        moved += 1;
      }
      const before = cartSnapshotFingerprint(await buildCanonicalCartSnapshot(tx, activeUser));
      await tx.cartItem.deleteMany({ where: { cartId: activeUser.id } });
      if (target.length > 0) {
        await tx.cartItem.createManyAndReturn({
          data: target.map((line) => ({ cartId: activeUser.id, ...line })),
        });
      }
      const after = cartSnapshotFingerprint(await buildCanonicalCartSnapshot(tx, activeUser));
      const invalidations: Array<{ cartId: string; reason: string }> = [];
      if (before !== after) {
        invalidations.push({ cartId: activeUser.id, reason: 'cart_changed' });
      }
      // El carrito invitado desaparece: sus cotizaciones activas ya no pueden
      // sobrevivir a la fusión.
      invalidations.push({ cartId: lockedGuest.id, reason: 'cart_merged' });
      await invalidateManualQuotesForCartsTx(
        tx,
        { tenantId: store.tenantId, storeId: store.id },
        invalidations,
        now,
      );
      // Invalida la identidad anónima: el token viejo ya no resuelve carrito.
      // El invitado está bloqueado y revalidado, así que un reintento
      // concurrente no puede borrar dos veces la misma fila.
      await tx.cart.delete({ where: { id: lockedGuest.id }, select: { id: true } });
      return {
        merged: true as const,
        userCart: activeUser,
        moved,
        dropped,
      };
    },
    { maxWait: CART_TX_MAX_WAIT_MS, timeout: CART_TX_TIMEOUT_MS },
  );
  return {
    ensured: { cart: outcome.userCart, rotatedGuest: userEnsured.rotatedGuest },
    report: {
      merged: outcome.merged,
      moved: outcome.moved,
      dropped: outcome.dropped,
    },
  };
}
