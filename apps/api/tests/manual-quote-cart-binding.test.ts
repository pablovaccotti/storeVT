import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { getPrisma } from '../src/lib/prisma.js';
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

// Regresiones de vinculación carrito ↔ cotización manual Zona 4 (B7.4).
// Archivo separado para disponer de un presupuesto propio del rate-limit de
// cotizaciones manuales y no debilitar los límites de producción.

const app = createApp();
const PASSWORD = 'contraseña-segura-123';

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
      slug: `cafetera-binding-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: Array.from({ length: variantCount }, (_, index) => ({
        name: index === 0 ? 'Roja 1L' : `Azul ${index + 1}L`,
        sku: `MQB-${tag}-${index}`,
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

const CONTACT = { name: 'Ana Gómez', email: 'ana.z4@mail.com', phone: '+5491100000099' };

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
  const address = await advance(fixture.storeSlug, cookies, 'ADDRESS', {
    fulfillment: 'delivery',
    ...LOMA_VERDE,
  }).expect(200);
  expect(address.body.data.session.address).toMatchObject({
    city: 'Loma Verde',
    province: 'Buenos Aires',
    provinceId: '06',
    municipalityId: '060343',
    localityId: '06343020',
  });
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

async function acceptZ4Quote(fixture: Fixture, cookies: Record<string, string>) {
  const requested = await requestManualQuote(fixture.storeSlug, cookies).expect(201);
  const quoteId = requested.body.data.quote.id as string;
  const quoted = await quoteFromAdmin(fixture, quoteId);
  const token = tokenFromQuoteUrl(quoted.quoteUrl);
  await resolveManualQuote(fixture.storeSlug, cookies, token).expect(200);
  await acceptManualQuote(fixture.storeSlug, cookies, token).expect(200);
  return { quoteId, token };
}

async function advanceToReview(fixture: Fixture, cookies: Record<string, string>) {
  await advance(fixture.storeSlug, cookies, 'SHIPPING', {
    method: 'standard_shipping',
  }).expect(200);
  await advance(fixture.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
  await advance(fixture.storeSlug, cookies, 'REVIEW', {}).expect(200);
}

function expectNoPublicQuotePii(value: unknown, token?: string) {
  const serialized = JSON.stringify(value);
  for (const forbidden of [
    CONTACT.name,
    CONTACT.email,
    CONTACT.phone,
    LOMA_VERDE.street,
    LOMA_VERDE.city,
    'tokenHash',
    'cartSnapshotJson',
    'cartFingerprint',
    'customer',
    'destination',
  ]) {
    expect(serialized).not.toContain(forbidden);
  }
  if (token) expect(serialized).not.toContain(token);
}

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('binding-a'), 'binding-a', 'binding-tienda-a');
  shopB = await setupStore(uniqueEmail('binding-b'), 'binding-b', 'binding-tienda-b');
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

describe('vinculación carrito ↔ cotización manual Zona 4', () => {
  it('defecto exacto: 1 unidad y envío aceptado, agregar 4 invalida la cotización y bloquea la compra vieja', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shopA);
    const { quoteId, token } = await acceptZ4Quote(shopA, cookies);
    await advanceToReview(shopA, cookies);

    const sessionBefore = await db.checkoutSession.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, storeId: shopA.storeId, cartId },
    });
    expect(sessionBefore.currentStep).toBe('REVIEW');
    expect(Number(sessionBefore.reviewSubtotal)).toBe(120000);
    expect(Number(sessionBefore.reviewShippingTotal)).toBe(25000.5);

    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/items`)
      .set(bothHeader(cookies))
      .send({ variantId, quantity: 4 })
      .expect(200);

    const cartView = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/cart`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(cartView.body.data.items).toEqual([expect.objectContaining({ variantId, quantity: 5 })]);
    expect(cartView.body.data.subtotal).toBe('600000.00');

    const sessionAfter = await db.checkoutSession.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, storeId: shopA.storeId, cartId },
    });
    expect(sessionAfter.cartId).toBe(cartId);
    expect(sessionAfter.status).toBe('ACTIVE');
    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toMatchObject({
      id: cartId,
      status: 'ACTIVE',
    });
    await expect(db.cartItem.findMany({ where: { cartId } })).resolves.toEqual([
      expect.objectContaining({ variantId, quantity: 5 }),
    ]);

    const invalidated = await db.manualShippingQuote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    expect(invalidated).toMatchObject({
      status: 'INVALIDATED',
      orderId: null,
      tokenHash: null,
    });
    expect(Number(invalidated.amount)).toBe(25000.5);
    expect(invalidated.invalidatedAt).not.toBeNull();
    expect(invalidated.consumedAt).toBeNull();
    const invalidationAudit = await db.auditLog.findFirst({
      where: {
        tenantId: shopA.tenantId,
        entityId: quoteId,
        action: 'shipping.manual_quote.invalidated',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(invalidationAudit?.metadata).toMatchObject({
      previousStatus: 'ACCEPTED',
      reason: 'cart_changed',
    });

    const rejected = await createOrder(shopA.storeSlug, cookies);
    expect(rejected.status).toBe(422);
    expect(rejected.body.error.code).toBe('CART_CHANGED');
    await expect(db.order.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(0);
    await expect(db.stockReservation.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(
      0,
    );
    await expect(
      db.inventoryMovement.count({
        where: {
          tenantId: shopA.tenantId,
          variantId,
          type: { in: ['RESERVE', 'RELEASE'] },
        },
      }),
    ).resolves.toBe(0);
    await expect(
      db.productVariant.findUniqueOrThrow({ where: { id: variantId } }),
    ).resolves.toMatchObject({ stock: 6 });
    expect(
      (
        await db.manualShippingQuote.findUniqueOrThrow({
          where: { id: quoteId },
        })
      ).status,
    ).toBe('INVALIDATED');

    await resolveManualQuote(shopA.storeSlug, cookies, token).expect(404);
    await acceptManualQuote(shopA.storeSlug, cookies, token).expect(404);
  });

  it('invalidar al agregar otra línea conserva el cartId y el carrito actualizado', async () => {
    const db = getPrisma()!;
    const { cookies, variantIds, cartId } = await prepareZ4Checkout(shopA, 2);
    const [firstVariant, secondVariant] = variantIds as [string, string];
    const { quoteId } = await acceptZ4Quote(shopA, cookies);

    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/items`)
      .set(bothHeader(cookies))
      .send({ variantId: secondVariant, quantity: 2 })
      .expect(200);

    const cart = await db.cart.findUniqueOrThrow({ where: { id: cartId } });
    expect(cart.status).toBe('ACTIVE');
    const items = await db.cartItem.findMany({
      where: { cartId },
      orderBy: { variantId: 'asc' },
    });
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ variantId: firstVariant, quantity: 1 }),
        expect.objectContaining({ variantId: secondVariant, quantity: 2 }),
      ]),
    );
    expect(items).toHaveLength(2);
    const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quote.status).toBe('INVALIDATED');
    expect(quote.tokenHash).toBeNull();
  });

  it('invalidar al modificar cantidades conserva el cartId', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shopA);
    const { quoteId } = await acceptZ4Quote(shopA, cookies);

    const updated = await request(app)
      .put(`/api/v1/public/stores/${shopA.storeSlug}/cart/items/${variantId}`)
      .set(bothHeader(cookies))
      .send({ quantity: 2 })
      .expect(200);
    expect(updated.body.data.items).toEqual([expect.objectContaining({ variantId, quantity: 2 })]);

    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toMatchObject({
      id: cartId,
      status: 'ACTIVE',
    });
    const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quote.status).toBe('INVALIDATED');
  });

  it('invalidar al quitar la línea conserva el cartId', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shopA);
    const { quoteId } = await acceptZ4Quote(shopA, cookies);

    await request(app)
      .delete(`/api/v1/public/stores/${shopA.storeSlug}/cart/items/${variantId}`)
      .set(bothHeader(cookies))
      .expect(200);

    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toMatchObject({
      id: cartId,
      status: 'ACTIVE',
    });
    await expect(db.cartItem.count({ where: { cartId } })).resolves.toBe(0);
    const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quote.status).toBe('INVALIDATED');
  });

  it('invalidar al vaciar el carrito conserva el cartId', async () => {
    const db = getPrisma()!;
    const { cookies, cartId } = await prepareZ4Checkout(shopA);
    const { quoteId } = await acceptZ4Quote(shopA, cookies);

    await request(app)
      .delete(`/api/v1/public/stores/${shopA.storeSlug}/cart`)
      .set(bothHeader(cookies))
      .expect(200);

    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toMatchObject({
      id: cartId,
      status: 'ACTIVE',
    });
    await expect(db.cartItem.count({ where: { cartId } })).resolves.toBe(0);
    const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quote.status).toBe('INVALIDATED');
  });

  it('invalidar al cambiar variante o producto por sincronización conserva el cartId', async () => {
    const db = getPrisma()!;
    const { cookies, variantIds, cartId } = await prepareZ4Checkout(shopA, 2);
    const [firstVariant, secondVariant] = variantIds as [string, string];
    const { quoteId } = await acceptZ4Quote(shopA, cookies);

    const synced = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/sync`)
      .set(bothHeader(cookies))
      .send({ items: [{ variantId: secondVariant, quantity: 2 }] })
      .expect(200);
    expect(synced.body.data.items).toEqual([
      expect.objectContaining({ variantId: secondVariant, quantity: 2 }),
    ]);

    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toMatchObject({
      id: cartId,
      status: 'ACTIVE',
    });
    await expect(db.cartItem.findMany({ where: { cartId } })).resolves.toEqual([
      expect.objectContaining({ variantId: secondVariant, quantity: 2 }),
    ]);
    await expect(db.cartItem.count({ where: { cartId, variantId: firstVariant } })).resolves.toBe(
      0,
    );
    const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quote.status).toBe('INVALIDATED');
  });

  it('serializa compra concurrente con mutación del carrito y nunca vende 5 unidades con la cotización vieja', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shopA);
    const { quoteId } = await acceptZ4Quote(shopA, cookies);
    await advanceToReview(shopA, cookies);

    const [orderRes, addRes] = await Promise.all([
      createOrder(shopA.storeSlug, cookies),
      request(app)
        .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/items`)
        .set(bothHeader(cookies))
        .send({ variantId, quantity: 4 }),
    ]);
    expect(addRes.status).toBe(200);
    expect([201, 409, 422]).toContain(orderRes.status);

    await expect(db.cart.findUnique({ where: { id: cartId } })).resolves.toMatchObject({
      id: cartId,
      status: 'ACTIVE',
    });
    await expect(db.cartItem.findMany({ where: { cartId } })).resolves.toEqual([
      expect.objectContaining({ variantId, quantity: 5 }),
    ]);

    const quote = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(quote.status).not.toBe('ACCEPTED');
    const orders = await db.order.findMany({
      where: { tenantId: shopA.tenantId },
      include: { items: true },
    });
    if (orderRes.status === 201) {
      const orderId = orderRes.body.data.order.id as string;
      expect(orderRes.body.data.order).toMatchObject({
        id: orderId,
        subtotal: '120000.00',
        shippingTotal: '25000.50',
        total: '145000.50',
        status: 'PENDING',
      });
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ id: orderId });
      expect(Number(orders[0]?.subtotal)).toBe(120000);
      expect(Number(orders[0]?.shippingTotal)).toBe(25000.5);
      expect(Number(orders[0]?.total)).toBe(145000.5);
      expect(orders[0]?.items).toHaveLength(1);
      expect(orders[0]?.items[0]).toMatchObject({ variantId, quantity: 1 });
      expect(Number(orders[0]?.items[0]?.unitPrice)).toBe(120000);
      expect(orders[0]?.items.some((item) => item.quantity === 5)).toBe(false);
      expect(quote).toMatchObject({
        status: 'CONSUMED',
        orderId,
        tokenHash: null,
      });
      expect(quote.consumedAt).not.toBeNull();
      const reservations = await db.stockReservation.findMany({
        where: { orderId, tenantId: shopA.tenantId },
      });
      expect(reservations).toEqual([
        expect.objectContaining({ variantId, quantity: 1, status: 'ACTIVE' }),
      ]);
      await expect(
        db.productVariant.findUniqueOrThrow({ where: { id: variantId } }),
      ).resolves.toMatchObject({ stock: 5 });
      await expect(
        db.inventoryMovement.count({
          where: {
            tenantId: shopA.tenantId,
            variantId,
            type: { in: ['RESERVE', 'RELEASE'] },
          },
        }),
      ).resolves.toBe(1);
    } else {
      expect([409, 422]).toContain(orderRes.status);
      expect(['CART_CHANGED', 'MANUAL_QUOTE_INVALIDATED', 'MANUAL_QUOTE_REQUIRED']).toContain(
        orderRes.body.error.code,
      );
      expect(orders).toHaveLength(0);
      await expect(
        db.stockReservation.count({ where: { tenantId: shopA.tenantId } }),
      ).resolves.toBe(0);
      await expect(
        db.inventoryMovement.count({
          where: {
            tenantId: shopA.tenantId,
            variantId,
            type: { in: ['RESERVE', 'RELEASE'] },
          },
        }),
      ).resolves.toBe(0);
      await expect(
        db.productVariant.findUniqueOrThrow({ where: { id: variantId } }),
      ).resolves.toMatchObject({ stock: 6 });
      expect(quote).toMatchObject({
        status: 'INVALIDATED',
        orderId: null,
        tokenHash: null,
      });
      expect(quote.consumedAt).toBeNull();
    }
  });

  it('rechaza con 409 y persiste la invalidación si el snapshot quedó obsoleto con el mismo subtotal', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId } = await prepareZ4Checkout(shopA);
    const { quoteId } = await acceptZ4Quote(shopA, cookies);
    await advanceToReview(shopA, cookies);

    const variant = await db.productVariant.findUniqueOrThrow({
      where: { id: variantId },
      select: { productId: true },
    });
    await db.product.update({
      where: { id: variant.productId },
      data: { weightGrams: 7777 },
    });

    const rejected = await createOrder(shopA.storeSlug, cookies);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('MANUAL_QUOTE_INVALIDATED');
    await expect(db.order.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(0);
    await expect(db.stockReservation.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(
      0,
    );
    await expect(
      db.inventoryMovement.count({
        where: {
          tenantId: shopA.tenantId,
          variantId,
          type: { in: ['RESERVE', 'RELEASE'] },
        },
      }),
    ).resolves.toBe(0);
    await expect(
      db.productVariant.findUniqueOrThrow({ where: { id: variantId } }),
    ).resolves.toMatchObject({ stock: 6 });
    const invalidated = await db.manualShippingQuote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    expect(invalidated).toMatchObject({
      status: 'INVALIDATED',
      orderId: null,
      tokenHash: null,
    });
    expect(invalidated.invalidatedAt).not.toBeNull();
    expect(invalidated.consumedAt).toBeNull();
    const audit = await db.auditLog.findFirst({
      where: {
        tenantId: shopA.tenantId,
        entityId: quoteId,
        action: 'shipping.manual_quote.invalidated',
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({ reason: 'cart_changed' });
    const session = await db.checkoutSession.findFirstOrThrow({
      where: { cartId, tenantId: shopA.tenantId, storeId: shopA.storeId },
    });
    expect(session.status).toBe('ACTIVE');
    expect(session.currentStep).toBe('REVIEW');
  });

  it('expone contacto y vencimientos en admin, protege PII pública y respeta tenant y roles', async () => {
    const db = getPrisma()!;
    const { cookies, variantId, cartId, sessionId } = await prepareZ4Checkout(shopA);

    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    expectNoPublicQuotePii(requested.body.data);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    expect(JSON.stringify(quoted.quote)).not.toContain(token);

    const resolved = await resolveManualQuote(shopA.storeSlug, cookies, token).expect(200);
    expectNoPublicQuotePii(resolved.body.data, token);
    const accepted = await acceptManualQuote(shopA.storeSlug, cookies, token).expect(200);
    expectNoPublicQuotePii(accepted.body.data, token);

    const listBefore = await request(app)
      .get(adminQuoteBase(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(listBefore.body.data.checkoutTtlHours).toBe(getEnv().CHECKOUT_TTL_HOURS);
    expect(listBefore.body.data).toMatchObject({
      items: [
        expect.objectContaining({
          id: quoteId,
          status: 'ACCEPTED',
          customer: CONTACT,
          checkoutStatus: 'ACTIVE',
          checkoutExpiresAt: expect.any(String),
        }),
      ],
    });
    const detailUrl = `${adminQuoteBase(shopA)}/${quoteId}`;
    const detailBefore = await request(app)
      .get(detailUrl)
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(detailBefore.body.data).toMatchObject({
      checkoutTtlHours: getEnv().CHECKOUT_TTL_HOURS,
      quote: {
        id: quoteId,
        status: 'ACCEPTED',
        customer: CONTACT,
        checkoutStatus: 'ACTIVE',
        checkoutExpiresAt: expect.any(String),
        amount: '25000.50',
        expiresAt: expect.any(String),
        createdAt: expect.any(String),
      },
    });
    const adminSerialized = JSON.stringify(detailBefore.body.data);
    for (const forbidden of ['tokenHash', 'cartSnapshotJson', 'cartFingerprint', token]) {
      expect(adminSerialized).not.toContain(forbidden);
    }
    expect(detailBefore.body.data.quote).not.toHaveProperty('cartSnapshotJson');
    expect(detailBefore.body.data.quote).not.toHaveProperty('cartFingerprint');

    await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(200);
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
    await advance(shopA.storeSlug, cookies, 'REVIEW', {}).expect(200);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    expect(created.body.data.order).toMatchObject({
      id: orderId,
      subtotal: '120000.00',
      shippingTotal: '25000.50',
      total: '145000.50',
      paymentStatus: 'PENDING',
    });
    await expect(db.orderItem.findMany({ where: { orderId } })).resolves.toEqual([
      expect.objectContaining({ variantId, quantity: 1 }),
    ]);
    await expect(
      db.stockReservation.findMany({ where: { orderId, tenantId: shopA.tenantId } }),
    ).resolves.toEqual([expect.objectContaining({ variantId, quantity: 1, status: 'ACTIVE' })]);
    await expect(
      db.productVariant.findUniqueOrThrow({ where: { id: variantId } }),
    ).resolves.toMatchObject({ stock: 5 });
    const consumed = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(consumed).toMatchObject({ status: 'CONSUMED', orderId, tokenHash: null });
    expect(consumed.consumedAt).not.toBeNull();
    await expect(
      db.checkoutSession.findUniqueOrThrow({ where: { id: sessionId } }),
    ).resolves.toMatchObject({ status: 'COMPLETED', cartId });

    const detailConsumed = await request(app)
      .get(detailUrl)
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(detailConsumed.body.data.quote).toMatchObject({
      id: quoteId,
      status: 'CONSUMED',
      orderId,
      customer: CONTACT,
      checkoutStatus: 'COMPLETED',
      checkoutExpiresAt: expect.any(String),
    });

    await db.checkoutSession.update({
      where: { id: sessionId },
      data: { contactJson: { name: 'Ana Actualizada', email: null, phone: '' } },
    });
    const detailFallback = await request(app)
      .get(detailUrl)
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(detailFallback.body.data.quote.customer).toEqual({
      name: 'Ana Actualizada',
      email: CONTACT.email,
      phone: CONTACT.phone,
    });
    const listFallback = await request(app)
      .get(adminQuoteBase(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(listFallback.body.data.items).toEqual([
      expect.objectContaining({
        id: quoteId,
        customer: {
          name: 'Ana Actualizada',
          email: CONTACT.email,
          phone: CONTACT.phone,
        },
      }),
    ]);

    const audits = await db.auditLog.findMany({
      where: { tenantId: shopA.tenantId, entityId: quoteId },
    });
    expect(audits.length).toBeGreaterThan(0);
    const auditText = JSON.stringify(
      audits.map((event) => ({ action: event.action, metadata: event.metadata })),
    );
    for (const forbidden of [
      CONTACT.name,
      CONTACT.email,
      CONTACT.phone,
      LOMA_VERDE.street,
      LOMA_VERDE.city,
      token,
    ]) {
      expect(auditText).not.toContain(forbidden);
    }

    const otherList = await request(app)
      .get(adminQuoteBase(shopB))
      .set(authedHeaders(shopB.cookies, true))
      .expect(200);
    expect(otherList.body.data.items.some((item: { id: string }) => item.id === quoteId)).toBe(
      false,
    );
    await request(app)
      .get(`${adminQuoteBase(shopB)}/${quoteId}`)
      .set(authedHeaders(shopB.cookies, true))
      .expect(404);
    await request(app)
      .put(`${adminQuoteBase(shopB)}/${quoteId}`)
      .set(authedHeaders(shopB.cookies, true))
      .send({
        amount: '1000.00',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      })
      .expect(404);
    const crossPath = await request(app)
      .get(detailUrl)
      .set(authedHeaders(shopB.cookies))
      .expect((res) => {
        expect([403, 404]).toContain(res.status);
      });
    expect(['FORBIDDEN', 'NOT_FOUND']).toContain(crossPath.body.error.code);

    const adminEmail = uniqueEmail('binding-admin');
    await registerCookies(adminEmail);
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: PASSWORD })
      .expect(200);
    const adminCookies = parseCookies(adminLogin);
    await request(app)
      .post(`/api/v1/tenants/${shopA.tenantId}/memberships`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    const adminList = await request(app)
      .get(adminQuoteBase(shopA))
      .set(authedHeaders(adminCookies))
      .expect(200);
    expect(adminList.body.data.items).toEqual([
      expect.objectContaining({ id: quoteId, status: 'CONSUMED' }),
    ]);
    const adminDetail = await request(app)
      .get(detailUrl)
      .set(authedHeaders(adminCookies))
      .expect(200);
    expect(adminDetail.body.data.quote).toMatchObject({
      id: quoteId,
      customer: {
        name: 'Ana Actualizada',
        email: CONTACT.email,
        phone: CONTACT.phone,
      },
    });

    const adminRow = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(adminRow.tokenHash).toBeNull();
    expect(adminRow.cartFingerprint).not.toBeNull();
    expect(adminRow.cartSnapshotJson).not.toBeNull();
  });
});
