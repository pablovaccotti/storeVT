import { Client } from 'pg';
import request from 'supertest';
import type { Response as SuperResponse } from 'superagent';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import { hashToken } from '../src/modules/identity/tokens.js';
import { createNotificationDispatchRepository } from '../src/modules/abandoned/notification-dispatch-repository.js';
import { createRecoveryRepository } from '../src/modules/abandoned/recovery-repository.js';
import { cartDeps, generateAbandonToken } from '../src/modules/storefront/cart-service.js';
import {
  authedHeaders,
  cleanCatalogTables,
  cleanIdentityTables,
  cookieHeader,
  parseCookies,
  requireTestDb,
  testTenantIds,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

// Regresiones deterministas de orden de locks (B7.4):
// Advisory(cartId, tenant) -> Cart(es) -> CheckoutSession -> Quote, y Cart -> Quote
// en mutaciones. La coordinaci?n usa locks de fila externos reales y observa
// esperas en pg_stat_activity; no usa mocks ni demoras arbitrarias.

const app = createApp();
const PASSWORD = 'contraseña-segura-123';
const LOCK_WAIT_TIMEOUT_MS = 6_000;

interface Fixture {
  cookies: Record<string, string>;
  tenantId: string;
  storeId: string;
  storeSlug: string;
}

async function registerCookies(email: string): Promise<Record<string, string>> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD })
    .expect(201);
  return parseCookies(res);
}

async function setupStore(
  ownerEmail: string,
  tenantSlug: string,
  storeSlug: string,
): Promise<Fixture> {
  const cookies = await registerCookies(ownerEmail);
  const tenantRes = await request(app)
    .post('/api/v1/tenants')
    .set(authedHeaders(cookies, true))
    .send({ name: `Comercio ${tenantSlug}`, slug: uniqueTestSlug(tenantSlug) })
    .expect(201);
  const tenantId = tenantRes.body.data.tenant.id as string;
  const storeRes = await request(app)
    .post(`/api/v1/tenants/${tenantId}/stores`)
    .set(authedHeaders(cookies, true))
    .send({ name: `Tienda ${storeSlug}`, slug: storeSlug })
    .expect(201);
  return {
    cookies,
    tenantId,
    storeId: storeRes.body.data.store.id as string,
    storeSlug,
  };
}

let variantCounter = 0;

async function setupProduct(
  fixture: Fixture,
  variantCount = 1,
): Promise<{ variantId: string; variantIds: string[] }> {
  variantCounter += 1;
  const tag = `${Date.now()}-${variantCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Cafetera Eléctrica',
      slug: `cafetera-lock-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: Array.from({ length: variantCount }, (_, index) => ({
        name: index === 0 ? 'Roja 1L' : `Azul ${index + 1}L`,
        sku: `LOCK-${tag}-${index}`,
        price: '120000.00',
        stock: 6,
      })),
    })
    .expect(201);
  const variantIds = (res.body.data.product.variants as Array<{ id: string }>).map(
    (variant) => variant.id,
  );
  return { variantId: variantIds[0] as string, variantIds };
}

function bothHeader(cookies: Record<string, string>): Record<string, string> {
  const parts: Record<string, string> = {};
  if (cookies['cart']) parts['cart'] = cookies['cart'] as string;
  if (cookies['checkout']) parts['checkout'] = cookies['checkout'] as string;
  return { Cookie: cookieHeader(parts) };
}

const CONTACT = { name: 'Ana Gómez', email: 'ana.lock@mail.com', phone: '+5491100000099' };

const LOMA_VERDE = {
  street: 'Calle 10',
  number: '742',
  city: 'Loma Verde',
  province: 'Buenos Aires',
  postalCode: '1745',
  provinceId: '06',
  municipalityId: '060343',
  localityId: '06343020',
};

async function startCheckout(
  storeSlug: string,
  variantId: string,
): Promise<Record<string, string>> {
  const cartRes = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/cart/items`)
    .send({ variantId, quantity: 1 })
    .expect(200);
  const cartCookies = parseCookies(cartRes);
  const coRes = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout`)
    .set({ Cookie: cookieHeader({ cart: cartCookies['cart'] ?? '' }) })
    .expect(201);
  const cookies = { ...cartCookies, ...parseCookies(coRes) };
  await request(app)
    .patch(`/api/v1/public/stores/${storeSlug}/checkout`)
    .set(bothHeader(cookies))
    .send({ step: 'CONTACT', data: CONTACT })
    .expect(200);
  return cookies;
}

function advance(storeSlug: string, cookies: Record<string, string>, step: string, data: unknown) {
  return request(app)
    .patch(`/api/v1/public/stores/${storeSlug}/checkout`)
    .set(bothHeader(cookies))
    .send({ step, data });
}

function requestManualQuote(storeSlug: string, cookies: Record<string, string>) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/manual-quote`)
    .set(bothHeader(cookies))
    .send({});
}

function resolveManualQuote(storeSlug: string, cookies: Record<string, string>, token: string) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/manual-quote/resolve`)
    .set(bothHeader(cookies))
    .send({ token });
}

function acceptManualQuote(storeSlug: string, cookies: Record<string, string>, token: string) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/manual-quote/accept`)
    .set(bothHeader(cookies))
    .send({ token });
}

function createOrder(storeSlug: string, cookies: Record<string, string>) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/order`)
    .set(bothHeader(cookies))
    .send({});
}

function addGuestItem(
  storeSlug: string,
  cookies: Record<string, string>,
  variantId: string,
  quantity: number,
) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/cart/items`)
    .set(bothHeader(cookies))
    .send({ variantId, quantity });
}

function adminQuoteBase(fixture: Fixture): string {
  return `/api/v1/tenants/${fixture.tenantId}/stores/${fixture.storeId}/shipping/quotes`;
}

function tokenFromQuoteUrl(quoteUrl: string): string {
  const parsed = new URL(quoteUrl);
  expect(parsed.search).toBe('');
  const token = parsed.hash.replace(/^#quote=/, '');
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  return token;
}

async function prepareZ4Checkout(fixture: Fixture, variantCount = 1) {
  const { variantId, variantIds } = await setupProduct(fixture, variantCount);
  const cookies = await startCheckout(fixture.storeSlug, variantId);
  await advance(fixture.storeSlug, cookies, 'ADDRESS', {
    fulfillment: 'delivery',
    ...LOMA_VERDE,
  }).expect(200);
  const db = getPrisma()!;
  const session = await db.checkoutSession.findFirstOrThrow({
    where: { tenantId: fixture.tenantId, storeId: fixture.storeId, status: 'ACTIVE' },
    orderBy: { createdAt: 'desc' },
  });
  return {
    cookies,
    variantId,
    variantIds,
    cartId: session.cartId,
    sessionId: session.id,
  };
}

async function quoteFromAdmin(
  fixture: Fixture,
  quoteId: string,
  amount = '25000.50',
  expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
) {
  const res = await request(app)
    .put(`${adminQuoteBase(fixture)}/${quoteId}`)
    .set(authedHeaders(fixture.cookies, true))
    .send({ amount, expiresAt })
    .expect(200);
  return res.body.data as {
    quote: Record<string, unknown>;
    quoteUrl: string;
  };
}

async function advanceToReview(fixture: Fixture, cookies: Record<string, string>) {
  await advance(fixture.storeSlug, cookies, 'SHIPPING', {
    method: 'standard_shipping',
  }).expect(200);
  await advance(fixture.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
  await advance(fixture.storeSlug, cookies, 'REVIEW', {}).expect(200);
}

const pendingRequests = new Set<Promise<unknown>>();

function launch<T>(req: PromiseLike<T>): Promise<T> {
  const started = Promise.resolve(req);
  started.catch(() => undefined);
  pendingRequests.add(started);
  return started;
}

async function blockedBy(client: Client, lockerPid: number): Promise<number[]> {
  const result = await client.query<{ pid: number }>(
    `WITH RECURSIVE waiting AS (
       SELECT pid, pg_blocking_pids(pid) AS blockers
       FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid()
     ),
     blocked AS (
       SELECT pid FROM waiting WHERE $1::integer = ANY(blockers)
       UNION
       SELECT w.pid FROM waiting w JOIN blocked b ON b.pid = ANY(w.blockers)
     )
     SELECT pid FROM blocked ORDER BY pid`,
    [lockerPid],
  );
  return result.rows.map((row) => Number(row.pid));
}

async function waitForBlockedCount(client: Client, lockerPid: number, expected: number) {
  const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const pids = await blockedBy(client, lockerPid);
    if (pids.length >= expected) return pids;
    // Espera activa por una condición observable en PostgreSQL.
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const last = await blockedBy(client, lockerPid);
  throw new Error(
    `Se esperaban ${expected} backends bloqueados por ${lockerPid} y se observaron ${last.length}`,
  );
}

interface CartLockContext {
  locker: Client;
  lockerPid: number;
  release: () => Promise<void>;
}

interface RowLockContext extends CartLockContext {
  end: () => Promise<void>;
}

async function openRowLock(
  table: 'carts' | 'checkout_sessions',
  id: string,
): Promise<RowLockContext> {
  const locker = new Client({ connectionString: process.env.DATABASE_URL });
  await locker.connect();
  const pidResult = await locker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  const lockerPid = Number(pidResult.rows[0]?.pid);
  await locker.query('BEGIN');
  await locker.query('SELECT "id" FROM "' + table + '" WHERE "id" = $1 FOR UPDATE', [id]);
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await locker.query('ROLLBACK');
  };
  const end = async () => {
    try {
      await release();
    } finally {
      await locker.end();
    }
  };
  return { locker, lockerPid, release, end };
}

async function withCartLock<T>(
  cartId: string,
  run: (ctx: CartLockContext) => Promise<T>,
): Promise<T> {
  const locker = new Client({ connectionString: process.env.DATABASE_URL });
  await locker.connect();
  const pidResult = await locker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
  const lockerPid = Number(pidResult.rows[0]?.pid);
  await locker.query('BEGIN');
  await locker.query('SELECT "id" FROM "carts" WHERE "id" = $1 FOR UPDATE', [cartId]);
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await locker.query('ROLLBACK');
  };
  try {
    return await run({ locker, lockerPid, release });
  } finally {
    try {
      await release();
    } finally {
      await locker.end();
    }
  }
}

async function expectNoBlockedBy(ctx: CartLockContext): Promise<void> {
  await expect.poll(() => blockedBy(ctx.locker, ctx.lockerPid)).toEqual([]);
}

let shop: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shop = await setupStore(uniqueEmail('lock-order-owner'), 'lock-order', 'lock-order-tienda');
});

beforeEach(async () => {
  await cleanCatalogTables();
  const db = getPrisma();
  if (db) {
    await db.storePaymentConfig.deleteMany({
      where: { store: { tenantId: { in: await testTenantIds() } } },
    });
    await db.tenant.updateMany({
      where: { id: { in: await testTenantIds() } },
      data: { orderSequence: 0 },
    });
  }
});

afterEach(async () => {
  await Promise.allSettled([...pendingRequests]);
  pendingRequests.clear();
});

describe('orden de locks carrito/cotizaciones con PostgreSQL real', () => {
  it('fusión vs mutación del invitado con cotización viva no produce deadlock ni pierde la mutación', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shop);
    const requested = await requestManualQuote(shop.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shop, quoteId);
    expect(tokenFromQuoteUrl(quoted.quoteUrl)).toMatch(/^[a-f0-9]{64}$/);
    const authCookies = await registerCookies(uniqueEmail('lock-merge-guest'));

    await withCartLock(cartId, async (ctx) => {
      let mutationRequest: Promise<SuperResponse> | undefined;
      let mergeRequest: Promise<SuperResponse> | undefined;
      try {
        mutationRequest = launch(addGuestItem(shop.storeSlug, cookies, variantId, 2));
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 1);
        mergeRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
            .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
            .send({}),
        );
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 2);
      } finally {
        await ctx.release();
      }

      const mutationRes = await mutationRequest!;
      const mergeRes = await mergeRequest!;
      expect(mutationRes.status).toBe(200);
      expect(mergeRes.status).toBe(200);
      expect(mergeRes.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });

      const userCart = await db.cart.findFirstOrThrow({
        where: { storeId: shop.storeId, ownerUserId: { not: null }, status: 'ACTIVE' },
      });
      const lines = await db.cartItem.findMany({
        where: { cartId: userCart.id },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 3 }]);
      await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toBeNull();
      // El borrado del carrito invitado cascada a su CheckoutSession y a la
      // cotización; la invalidación previa queda registrada en auditoría.
      await expect(
        db.manualShippingQuote.findUnique({ where: { id: quoteId } }),
      ).resolves.toBeNull();
      await expect(
        db.auditLog.count({
          where: {
            tenantId: shop.tenantId,
            entityId: quoteId,
            action: 'shipping.manual_quote.invalidated',
          },
        }),
      ).resolves.toBeGreaterThanOrEqual(1);
      await expectNoBlockedBy(ctx);
    });
  });

  it('fusión vs mutación del carrito destino conserva ambas mutaciones y no pisa líneas', async () => {
    const db = getPrisma()!;
    const { variantIds } = await setupProduct(shop, 2);
    const [variantA, variantB] = variantIds as [string, string];
    const guestAdded = await addGuestItem(shop.storeSlug, {}, variantA, 2).expect(200);
    const guestCookies = parseCookies(guestAdded);
    const authCookies = await registerCookies(uniqueEmail('lock-merge-dest'));
    await request(app)
      .post(`/api/v1/public/stores/${shop.storeSlug}/cart/items`)
      .set(authedHeaders(authCookies, true))
      .send({ variantId: variantA, quantity: 1 })
      .expect(200);
    const userCart = await db.cart.findFirstOrThrow({
      where: { storeId: shop.storeId, ownerUserId: { not: null }, status: 'ACTIVE' },
    });
    const guestCart = await db.cart.findFirstOrThrow({
      where: {
        storeId: shop.storeId,
        guestTokenHash: hashToken(guestCookies.cart as string),
        status: 'ACTIVE',
      },
    });

    await withCartLock(userCart.id, async (ctx) => {
      let mutationRequest: Promise<SuperResponse> | undefined;
      let mergeRequest: Promise<SuperResponse> | undefined;
      try {
        mutationRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/items`)
            .set(authedHeaders(authCookies, true))
            .send({ variantId: variantB, quantity: 3 }),
        );
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 1);
        mergeRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
            .set(authedHeaders({ ...authCookies, cart: guestCookies.cart as string }, true))
            .send({}),
        );
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 2);
      } finally {
        await ctx.release();
      }

      const mutationRes = await mutationRequest!;
      const mergeRes = await mergeRequest!;
      expect(mutationRes.status).toBe(200);
      expect(mergeRes.status).toBe(200);
      const lines = await db.cartItem.findMany({
        where: { cartId: userCart.id },
        select: { variantId: true, quantity: true },
      });
      expect(Object.fromEntries(lines.map((line) => [line.variantId, line.quantity]))).toEqual({
        [variantA]: 3,
        [variantB]: 3,
      });
      await expect(db.cart.findUnique({ where: { id: guestCart.id } })).resolves.toBeNull();
      await expectNoBlockedBy(ctx);
    });
  });

  it('mutación del carrito vs aceptación de cotización invalida la cotización y no la consume', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    const requested = await requestManualQuote(shop.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shop, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await resolveManualQuote(shop.storeSlug, cookies, token).expect(200);

    await withCartLock(cartId, async (ctx) => {
      let mutationRequest: Promise<SuperResponse> | undefined;
      let acceptRequest: Promise<SuperResponse> | undefined;
      try {
        mutationRequest = launch(addGuestItem(shop.storeSlug, cookies, variantId, 4));
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 1);
        acceptRequest = launch(acceptManualQuote(shop.storeSlug, cookies, token));
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 2);
      } finally {
        await ctx.release();
      }

      const mutationRes = await mutationRequest!;
      const acceptRes = await acceptRequest!;
      expect(mutationRes.status).toBe(200);
      expect(acceptRes.status).toBe(404);
      const lines = await db.cartItem.findMany({
        where: { cartId },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 5 }]);
      const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
      expect(quote.status).toBe('INVALIDATED');
      expect(quote.tokenHash).toBeNull();
      expect(quote.acceptedAt).toBeNull();
      expect(quote.consumedAt).toBeNull();
      await expect(db.order.count({ where: { storeId: shop.storeId } })).resolves.toBe(0);
      await expect(
        db.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } }),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
      const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
      expect(variant.stock).toBe(6);
      await expect(
        db.inventoryMovement.count({ where: { variantId, type: 'RESERVE' } }),
      ).resolves.toBe(0);
      await expect(db.stockReservation.count({ where: { variantId } })).resolves.toBe(0);
      await expectNoBlockedBy(ctx);
    });
  });

  it('avance de checkout vs mutación no persiste envío con el carrito viejo', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    const requested = await requestManualQuote(shop.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shop, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await resolveManualQuote(shop.storeSlug, cookies, token).expect(200);
    await acceptManualQuote(shop.storeSlug, cookies, token).expect(200);

    await withCartLock(cartId, async (ctx) => {
      let mutationRequest: Promise<SuperResponse> | undefined;
      let advanceRequest: Promise<SuperResponse> | undefined;
      try {
        mutationRequest = launch(addGuestItem(shop.storeSlug, cookies, variantId, 4));
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 1);
        advanceRequest = launch(
          advance(shop.storeSlug, cookies, 'SHIPPING', { method: 'standard_shipping' }),
        );
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 2);
      } finally {
        await ctx.release();
      }

      const mutationRes = await mutationRequest!;
      const advanceRes = await advanceRequest!;
      expect(mutationRes.status).toBe(200);
      expect(advanceRes.status).toBeGreaterThanOrEqual(400);
      expect(advanceRes.status).toBeLessThan(500);
      const lines = await db.cartItem.findMany({
        where: { cartId },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 5 }]);
      const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
      expect(quote.status).toBe('INVALIDATED');
      const session = await db.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } });
      expect(session.currentStep).toBe('ADDRESS');
      expect(session.shippingMethod).toBeNull();
      expect(session.reviewSubtotal).toBeNull();
      expect(session.shippingQuotedAt).toBeNull();
      await expectNoBlockedBy(ctx);
    });
  });

  it('creación de pedido vs mutación no crea pedido ni reservas con datos obsoletos', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    const requested = await requestManualQuote(shop.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shop, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await resolveManualQuote(shop.storeSlug, cookies, token).expect(200);
    await acceptManualQuote(shop.storeSlug, cookies, token).expect(200);
    await advanceToReview(shop, cookies);

    await withCartLock(cartId, async (ctx) => {
      let mutationRequest: Promise<SuperResponse> | undefined;
      let orderRequest: Promise<SuperResponse> | undefined;
      try {
        mutationRequest = launch(addGuestItem(shop.storeSlug, cookies, variantId, 4));
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 1);
        orderRequest = launch(createOrder(shop.storeSlug, cookies));
        await waitForBlockedCount(ctx.locker, ctx.lockerPid, 2);
      } finally {
        await ctx.release();
      }

      const mutationRes = await mutationRequest!;
      const orderRes = await orderRequest!;
      expect(mutationRes.status).toBe(200);
      expect(orderRes.status).toBe(422);
      const lines = await db.cartItem.findMany({
        where: { cartId },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 5 }]);
      const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
      expect(quote.status).toBe('INVALIDATED');
      expect(quote.consumedAt).toBeNull();
      const session = await db.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } });
      expect(session.status).toBe('ACTIVE');
      expect(session.currentStep).toBe('REVIEW');
      await expect(db.order.count({ where: { storeId: shop.storeId } })).resolves.toBe(0);
      const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
      expect(variant.stock).toBe(6);
      await expect(
        db.inventoryMovement.count({ where: { variantId, type: 'RESERVE' } }),
      ).resolves.toBe(0);
      await expect(db.stockReservation.count({ where: { variantId } })).resolves.toBe(0);
      await expectNoBlockedBy(ctx);
    });
  });

  it('fusión vs recuperación por token no produce deadlock y la recuperación no revive el invitado', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    await db.cart.update({
      where: { id: cartId },
      data: { status: 'ABANDONED' },
    });
    const token = await generateAbandonToken(cartDeps(), cartId, shop.tenantId);
    await db.cart.update({
      where: { id: cartId },
      data: { status: 'ACTIVE', lastActivityAt: new Date() },
    });
    const authEmail = uniqueEmail('lock-merge-recover');
    const authCookies = await registerCookies(authEmail);
    const sessionLock = await openRowLock('checkout_sessions', sessionId);
    try {
      let mergeRequest: Promise<SuperResponse> | undefined;
      let recoveryRequest: Promise<SuperResponse> | undefined;
      try {
        mergeRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
            .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
            .send({}),
        );
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 1);
        recoveryRequest = launch(
          request(app).post(`/api/v1/public/stores/${shop.storeSlug}/cart/recover`).send({ token }),
        );
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 2);
      } finally {
        await sessionLock.release();
      }

      const mergeRes = await mergeRequest!;
      const recoveryRes = await recoveryRequest!;
      expect(mergeRes.status).toBe(200);
      expect(mergeRes.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });
      expect(recoveryRes.status).toBe(409);
      expect(recoveryRes.body.error.code).toBe('RECOVERY_UNAVAILABLE');
      const userCart = await db.cart.findFirstOrThrow({
        where: { storeId: shop.storeId, ownerUserId: { not: null }, status: 'ACTIVE' },
      });
      const lines = await db.cartItem.findMany({
        where: { cartId: userCart.id },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 1 }]);
      await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toBeNull();
      await expect(db.abandonToken.count({ where: { cartId } })).resolves.toBe(0);
      await expectNoBlockedBy(sessionLock);
    } finally {
      await sessionLock.end();
    }
  });

  it('fusión vs creación de intento de recuperación respeta el prefijo advisory+Cart y no deja deadlock', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    const authEmail = uniqueEmail('lock-merge-attempt');
    const authCookies = await registerCookies(authEmail);
    const user = await db.user.findUniqueOrThrow({ where: { email: authEmail } });
    await request(app)
      .post(`/api/v1/public/stores/${shop.storeSlug}/cart/items`)
      .set(authedHeaders(authCookies, true))
      .send({ variantId, quantity: 1 })
      .expect(200);
    const userCart = await db.cart.findFirstOrThrow({
      where: { storeId: shop.storeId, ownerKey: `u:${user.id}`, status: 'ACTIVE' },
    });
    await db.cart.update({
      where: { id: userCart.id },
      data: { lastActivityAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    const actorEmail = uniqueEmail('lock-actor-attempt');
    await registerCookies(actorEmail);
    const actor = await db.user.findUniqueOrThrow({ where: { email: actorEmail } });
    const userLock = await openRowLock('carts', userCart.id);
    const sessionLock = await openRowLock('checkout_sessions', sessionId);
    try {
      let mergeRequest: Promise<SuperResponse> | undefined;
      let attemptPromise:
        ReturnType<ReturnType<typeof createRecoveryRepository>['createAttempt']> | undefined;
      try {
        mergeRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
            .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
            .send({}),
        );
        await waitForBlockedCount(userLock.locker, userLock.lockerPid, 1);
        await db.cart.update({
          where: { id: cartId },
          data: { status: 'ABANDONED' },
        });
        attemptPromise = launch(
          createRecoveryRepository(db).createAttempt({
            tenantId: shop.tenantId,
            storeId: shop.storeId,
            cartId,
            actorUserId: actor.id,
            origin: 'MANUAL',
          }),
        );
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 1);
        await userLock.release();
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 2);
        await sessionLock.release();
      } finally {
        await userLock.release();
        await sessionLock.release();
      }

      const attemptOutcome = await attemptPromise!;
      const mergeRes = await mergeRequest!;
      expect(attemptOutcome.consent).toBe('MISSING');
      expect(attemptOutcome.record).toMatchObject({ status: 'BLOCKED', result: 'NO_CONSENT' });
      expect(attemptOutcome.record.notifications).toHaveLength(0);
      expect(mergeRes.status).toBe(200);
      expect(mergeRes.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });
      const lines = await db.cartItem.findMany({
        where: { cartId: userCart.id },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 2 }]);
      await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toBeNull();
      await expect(
        db.recoveryAttempt.findUnique({ where: { id: attemptOutcome.record.id } }),
      ).resolves.toBeNull();
      await expectNoBlockedBy(sessionLock);
    } finally {
      await userLock.end();
      await sessionLock.end();
    }
  });

  it('fusión vs claim de despacho de notificación serializa por advisory+Cart y no deja deadlock', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    await db.cart.update({
      where: { id: cartId },
      data: { status: 'ABANDONED' },
    });
    await db.checkoutSession.update({
      where: { id: sessionId },
      data: { contactJson: { ...CONTACT, recoveryOptIn: true } },
    });
    const actorEmail = uniqueEmail('lock-actor-claim');
    await registerCookies(actorEmail);
    const actor = await db.user.findUniqueOrThrow({ where: { email: actorEmail } });
    const created = await createRecoveryRepository(db).createAttempt({
      tenantId: shop.tenantId,
      storeId: shop.storeId,
      cartId,
      actorUserId: actor.id,
      origin: 'MANUAL',
    });
    expect(created.consent).toBe('GRANTED');
    expect(created.record).toMatchObject({ status: 'PENDING', result: 'PENDING_PROVIDER' });
    const notificationId = created.record.notifications[0]?.id;
    expect(notificationId).toBeTruthy();
    const attemptId = created.record.id;
    await db.cart.update({
      where: { id: cartId },
      data: { status: 'ACTIVE', lastActivityAt: new Date() },
    });
    const authEmail = uniqueEmail('lock-merge-claim');
    const authCookies = await registerCookies(authEmail);
    const user = await db.user.findUniqueOrThrow({ where: { email: authEmail } });
    await request(app)
      .post(`/api/v1/public/stores/${shop.storeSlug}/cart/items`)
      .set(authedHeaders(authCookies, true))
      .send({ variantId, quantity: 1 })
      .expect(200);
    const userCart = await db.cart.findFirstOrThrow({
      where: { storeId: shop.storeId, ownerKey: `u:${user.id}`, status: 'ACTIVE' },
    });
    await db.cart.update({
      where: { id: userCart.id },
      data: { lastActivityAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    const userLock = await openRowLock('carts', userCart.id);
    const sessionLock = await openRowLock('checkout_sessions', sessionId);
    try {
      let mergeRequest: Promise<SuperResponse> | undefined;
      let claimPromise: Promise<string> | undefined;
      try {
        mergeRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
            .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
            .send({}),
        );
        await waitForBlockedCount(userLock.locker, userLock.lockerPid, 1);
        await db.cart.update({
          where: { id: cartId },
          data: { status: 'ABANDONED' },
        });
        claimPromise = launch(
          createNotificationDispatchRepository(db).claimWithConsent(
            {
              id: notificationId!,
              tenantId: shop.tenantId,
              storeId: shop.storeId,
              cartId,
              attemptId,
            },
            new Date(),
            60_000,
          ),
        );
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 1);
        await userLock.release();
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 2);
        await sessionLock.release();
      } finally {
        await userLock.release();
        await sessionLock.release();
      }

      const claimOutcome = await claimPromise!;
      const mergeRes = await mergeRequest!;
      expect(claimOutcome).toBe('GRANTED');
      expect(mergeRes.status).toBe(200);
      expect(mergeRes.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });
      const lines = await db.cartItem.findMany({
        where: { cartId: userCart.id },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 2 }]);
      await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toBeNull();
      await expect(
        db.notificationLog.findUnique({ where: { id: notificationId! } }),
      ).resolves.toBeNull();
      await expect(db.recoveryAttempt.findUnique({ where: { id: attemptId } })).resolves.toBeNull();
      await expectNoBlockedBy(sessionLock);
    } finally {
      await userLock.end();
      await sessionLock.end();
    }
  });

  it('fusión vs envío autorizado de despacho no produce deadlock ni envío duplicado', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shop);
    await db.cart.update({
      where: { id: cartId },
      data: { status: 'ABANDONED' },
    });
    await db.checkoutSession.update({
      where: { id: sessionId },
      data: { contactJson: { ...CONTACT, recoveryOptIn: true } },
    });
    const actorEmail = uniqueEmail('lock-actor-send');
    await registerCookies(actorEmail);
    const actor = await db.user.findUniqueOrThrow({ where: { email: actorEmail } });
    const created = await createRecoveryRepository(db).createAttempt({
      tenantId: shop.tenantId,
      storeId: shop.storeId,
      cartId,
      actorUserId: actor.id,
      origin: 'MANUAL',
    });
    expect(created.consent).toBe('GRANTED');
    const notificationId = created.record.notifications[0]?.id;
    expect(notificationId).toBeTruthy();
    const attemptId = created.record.id;
    const target = {
      id: notificationId!,
      tenantId: shop.tenantId,
      storeId: shop.storeId,
      cartId,
      attemptId,
    };
    const dispatchRepo = createNotificationDispatchRepository(db);
    await expect(dispatchRepo.claimWithConsent(target, new Date(), 60_000)).resolves.toBe(
      'GRANTED',
    );
    await db.cart.update({
      where: { id: cartId },
      data: { status: 'ACTIVE', lastActivityAt: new Date() },
    });
    const authEmail = uniqueEmail('lock-merge-send');
    const authCookies = await registerCookies(authEmail);
    const user = await db.user.findUniqueOrThrow({ where: { email: authEmail } });
    await request(app)
      .post(`/api/v1/public/stores/${shop.storeSlug}/cart/items`)
      .set(authedHeaders(authCookies, true))
      .send({ variantId, quantity: 1 })
      .expect(200);
    const userCart = await db.cart.findFirstOrThrow({
      where: { storeId: shop.storeId, ownerKey: `u:${user.id}`, status: 'ACTIVE' },
    });
    await db.cart.update({
      where: { id: userCart.id },
      data: { lastActivityAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    const userLock = await openRowLock('carts', userCart.id);
    const sessionLock = await openRowLock('checkout_sessions', sessionId);
    try {
      let mergeRequest: Promise<SuperResponse> | undefined;
      let sendPromise: ReturnType<typeof dispatchRepo.runAuthorizedSend> | undefined;
      let sendCalls = 0;
      try {
        mergeRequest = launch(
          request(app)
            .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
            .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
            .send({}),
        );
        await waitForBlockedCount(userLock.locker, userLock.lockerPid, 1);
        await db.cart.update({
          where: { id: cartId },
          data: { status: 'ABANDONED' },
        });
        sendPromise = launch(
          dispatchRepo.runAuthorizedSend(
            target,
            async () => {
              sendCalls += 1;
              return {
                status: 'SENT_CONFIRMED' as const,
                provider: 'test',
                externalId: 'ext-lock',
              };
            },
            { timeoutMs: 1_000 },
          ),
        );
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 1);
        await userLock.release();
        await waitForBlockedCount(sessionLock.locker, sessionLock.lockerPid, 2);
        await sessionLock.release();
      } finally {
        await userLock.release();
        await sessionLock.release();
      }

      const sendOutcome = await sendPromise!;
      const mergeRes = await mergeRequest!;
      expect(sendCalls).toBe(1);
      expect(sendOutcome).toEqual({
        kind: 'SENT',
        provider: 'test',
        externalId: 'ext-lock',
      });
      expect(mergeRes.status).toBe(200);
      expect(mergeRes.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });
      const lines = await db.cartItem.findMany({
        where: { cartId: userCart.id },
        select: { variantId: true, quantity: true },
      });
      expect(lines).toEqual([{ variantId, quantity: 2 }]);
      await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toBeNull();
      await expect(
        db.notificationLog.findUnique({ where: { id: notificationId! } }),
      ).resolves.toBeNull();
      await expect(db.recoveryAttempt.findUnique({ where: { id: attemptId } })).resolves.toBeNull();
      await expectNoBlockedBy(sessionLock);
    } finally {
      await userLock.end();
      await sessionLock.end();
    }
  });

  it('fusión con carrito invitado que ya tiene pedido devuelve 409 controlado sin fusión parcial', async () => {
    const db = getPrisma()!;
    const { cookies, cartId, sessionId } = await prepareZ4Checkout(shop);
    const requested = await requestManualQuote(shop.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shop, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await resolveManualQuote(shop.storeSlug, cookies, token).expect(200);
    await acceptManualQuote(shop.storeSlug, cookies, token).expect(200);
    await advanceToReview(shop, cookies);
    await createOrder(shop.storeSlug, cookies).expect(201);
    const order = await db.order.findFirstOrThrow({
      where: { cartId, storeId: shop.storeId },
    });
    const guestLinesBefore = await db.cartItem.findMany({
      where: { cartId },
      select: { variantId: true, quantity: true },
      orderBy: { variantId: 'asc' },
    });
    const guestCartBefore = await db.cart.findUniqueOrThrow({ where: { id: cartId } });
    const quoteBefore = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    const sessionBefore = await db.checkoutSession.findUniqueOrThrow({
      where: { id: sessionId },
    });
    const authEmail = uniqueEmail('lock-merge-order');
    const authCookies = await registerCookies(authEmail);
    const user = await db.user.findUniqueOrThrow({ where: { email: authEmail } });

    const mergeRes = await request(app)
      .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
      .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
      .send({});
    expect(mergeRes.status).toBe(409);
    expect(mergeRes.body.error.code).toBe('GUEST_CART_HAS_ORDER');
    const guestCartAfter = await db.cart.findUniqueOrThrow({ where: { id: cartId } });
    expect(guestCartAfter).toMatchObject({
      id: guestCartBefore.id,
      status: guestCartBefore.status,
      ownerKey: guestCartBefore.ownerKey,
      guestTokenHash: guestCartBefore.guestTokenHash,
    });
    await expect(
      db.cartItem.findMany({
        where: { cartId },
        select: { variantId: true, quantity: true },
        orderBy: { variantId: 'asc' },
      }),
    ).resolves.toEqual(guestLinesBefore);
    const quoteAfter = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quoteAfter).toMatchObject({
      status: quoteBefore.status,
      tokenHash: quoteBefore.tokenHash,
      consumedAt: quoteBefore.consumedAt,
    });
    const sessionAfter = await db.checkoutSession.findUniqueOrThrow({
      where: { id: sessionId },
    });
    expect(sessionAfter).toMatchObject({
      status: sessionBefore.status,
      currentStep: sessionBefore.currentStep,
    });
    const userCart = await db.cart.findFirst({
      where: { storeId: shop.storeId, ownerKey: `u:${user.id}` },
    });
    if (userCart) {
      await expect(db.cartItem.count({ where: { cartId: userCart.id } })).resolves.toBe(0);
    }
    await expect(db.order.count({ where: { storeId: shop.storeId } })).resolves.toBe(1);
    await expect(db.order.findUnique({ where: { id: order.id } })).resolves.toMatchObject({
      cartId,
    });
  });

  it('mutación tardía con cookie invitada vieja tras la fusión crea un carrito fresco sin resucitar el anterior', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shop);
    const requested = await requestManualQuote(shop.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    await quoteFromAdmin(shop, quoteId);
    const authCookies = await registerCookies(uniqueEmail('lock-late-merge'));
    const mergeRes = await request(app)
      .post(`/api/v1/public/stores/${shop.storeSlug}/cart/merge`)
      .set(authedHeaders({ ...authCookies, cart: cookies.cart as string }, true))
      .send({});
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });
    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toBeNull();
    await expect(db.manualShippingQuote.count({ where: { cartId } })).resolves.toBe(0);

    const lateRes = await addGuestItem(shop.storeSlug, cookies, variantId, 2);
    expect(lateRes.status).toBe(200);
    const oldTokenHash = hashToken(cookies.cart as string);
    const freshGuestCart = await db.cart.findFirst({
      where: { storeId: shop.storeId, guestTokenHash: oldTokenHash },
    });
    expect(freshGuestCart).not.toBeNull();
    expect(freshGuestCart!.id).not.toBe(cartId);
    expect(freshGuestCart!.ownerUserId).toBeNull();
    expect(freshGuestCart!.status).toBe('ACTIVE');
    await expect(
      db.cartItem.findMany({
        where: { cartId: freshGuestCart!.id },
        select: { variantId: true, quantity: true },
      }),
    ).resolves.toEqual([{ variantId, quantity: 2 }]);
    await expect(db.checkoutSession.count({ where: { cartId: freshGuestCart!.id } })).resolves.toBe(
      0,
    );
    await expect(
      db.manualShippingQuote.count({ where: { cartId: freshGuestCart!.id } }),
    ).resolves.toBe(0);
    await expect(db.cart.count({ where: { storeId: shop.storeId } })).resolves.toBe(2);
  });

  it('mutación con cookie invitada vencida rota el token y crea un carrito nuevo', async () => {
    const db = getPrisma()!;
    const { variantId } = await setupProduct(shop, 1);
    const added = await addGuestItem(shop.storeSlug, {}, variantId, 1);
    expect(added.status).toBe(200);
    const oldCookies = parseCookies(added);
    const oldToken = oldCookies.cart as string;
    const oldTokenHash = hashToken(oldToken);
    const oldCart = await db.cart.findFirstOrThrow({
      where: { storeId: shop.storeId, guestTokenHash: oldTokenHash },
    });
    await db.cart.update({
      where: { id: oldCart.id },
      data: { lastActivityAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    const freshRes = await addGuestItem(shop.storeSlug, oldCookies, variantId, 1);
    expect(freshRes.status).toBe(200);
    const freshCookies = parseCookies(freshRes);
    const freshToken = freshCookies.cart as string;
    expect(freshToken).toBeTruthy();
    expect(freshToken).not.toBe(oldToken);
    const freshTokenHash = hashToken(freshToken);
    const oldCartAfter = await db.cart.findUniqueOrThrow({ where: { id: oldCart.id } });
    expect(oldCartAfter.status).toBe('EXPIRED');
    expect(oldCartAfter.guestTokenHash).toBe(oldTokenHash);
    const freshCart = await db.cart.findFirstOrThrow({
      where: { storeId: shop.storeId, guestTokenHash: freshTokenHash },
    });
    expect(freshCart.id).not.toBe(oldCart.id);
    expect(freshCart.status).toBe('ACTIVE');
    await expect(
      db.cartItem.findMany({
        where: { cartId: freshCart.id },
        select: { variantId: true, quantity: true },
      }),
    ).resolves.toEqual([{ variantId, quantity: 1 }]);
    await expect(db.cart.count({ where: { storeId: shop.storeId } })).resolves.toBe(2);
  });
});
