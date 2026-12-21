import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  authedHeaders,
  cleanCatalogTables,
  cleanIdentityTables,
  cookieHeader,
  parseCookies,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
  testTenantIds,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contraseña-segura-123';

interface Fixture {
  cookies: Record<string, string>;
  tenantId: string;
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
  await request(app)
    .post(`/api/v1/tenants/${tenantId}/stores`)
    .set(authedHeaders(cookies, true))
    .send({ name: `Tienda ${storeSlug}`, slug: storeSlug })
    .expect(201);
  return { cookies, tenantId, storeSlug };
}

let variantCounter = 0;

async function setupProduct(
  fixture: Fixture,
  variantOverrides: Record<string, unknown> = {},
): Promise<{ variantId: string }> {
  variantCounter += 1;
  const tag = `${Date.now()}-${variantCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Cafetera Eléctrica',
      slug: `cafetera-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Roja 1L',
          sku: `CF-${tag}`,
          price: '120000.00',
          stock: 6,
          ...variantOverrides,
        },
      ],
    })
    .expect(201);
  return { variantId: (res.body.data.product.variants[0] as { id: string }).id };
}

function cartHeader(cookies: Record<string, string>): Record<string, string> {
  return { Cookie: cookieHeader({ cart: cookies['cart'] ?? '' }) };
}

function bothHeader(cookies: Record<string, string>): Record<string, string> {
  const parts: Record<string, string> = {};
  if (cookies['cart']) {
    parts['cart'] = cookies['cart'] as string;
  }
  if (cookies['checkout']) {
    parts['checkout'] = cookies['checkout'] as string;
  }
  return { Cookie: cookieHeader(parts) };
}

const CONTACT = { name: 'Ana Gómez', email: 'ana@mail.com', phone: '+5491100000011' };
const ADDRESS = {
  street: 'Calle Falsa',
  number: '123',
  city: 'Rosario',
  province: 'Santa Fe',
  postalCode: 'S2000',
};

// Sesión invitada llevada hasta REVIEW; devuelve cookies con cart+checkout.
async function startReviewSession(
  storeSlug: string,
  variantId: string,
  quantity = 1,
  fulfillment: 'pickup' | 'delivery' = 'pickup',
  paymentMethod: 'cash' | 'transfer' = 'cash',
): Promise<Record<string, string>> {
  const cartRes = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/cart/items`)
    .send({ variantId, quantity })
    .expect(200);
  const cartCookies = parseCookies(cartRes);
  const coRes = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout`)
    .set(cartHeader(cartCookies))
    .expect(201);
  const cookies = { ...cartCookies, ...parseCookies(coRes) };
  const steps: Array<[string, unknown]> = [
    ['CONTACT', CONTACT],
    ['ADDRESS', fulfillment === 'pickup' ? { fulfillment: 'pickup' } : ADDRESS],
    ['SHIPPING', { method: fulfillment === 'pickup' ? 'pickup' : 'local_delivery' }],
    ['PAYMENT', { method: paymentMethod }],
    ['REVIEW', {}],
  ];
  for (const [step, data] of steps) {
    await request(app)
      .patch(`/api/v1/public/stores/${storeSlug}/checkout`)
      .set(bothHeader(cookies))
      .send({ step, data })
      .expect(200);
  }
  return cookies;
}

function createOrder(storeSlug: string, cookies: Record<string, string>, body: object = {}) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/order`)
    .set(bothHeader(cookies))
    .send(body);
}

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('or-a'), 'or-a', 'or-tienda-a');
  shopB = await setupStore(uniqueEmail('or-b'), 'or-b', 'or-tienda-b');
});

beforeEach(async () => {
  await cleanCatalogTables();
  // Aislamiento de numeración entre tests (en producción la secuencia nunca
  // se reutiliza; aquí cada test parte de 1 para aserciones deterministas).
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

describe('pedido PENDING: creación', () => {
  it('crea desde REVIEW válido con snapshot server-side', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const res = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(res.body.data.order).toMatchObject({
      number: 1,
      status: 'PENDING',
      paymentStatus: 'PENDING',
      currency: 'ARS',
      subtotal: '240000.00',
      shippingTotal: '0.00',
      total: '240000.00',
      shippingMethod: 'pickup',
      paymentMethod: 'cash',
    });
    expect(res.body.data.order).toMatchObject({
      contact: { email: 'ana@mail.com' },
      address: null,
      fulfillment: 'pickup',
    });
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      variantId,
      productName: 'Cafetera Eléctrica',
      variantName: 'Roja 1L',
      unitPrice: '120000.00',
      quantity: 2,
      lineTotal: '240000.00',
    });
    expect(res.body.data.items[0].sku).toMatch(/^CF-/);

    const db = getPrisma();
    const events = await db!.orderEvent.findMany({});
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: 'order.created' });

    // La sesión quedó COMPLETED (conversión, no pago); el carrito intacto.
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(bothHeader(cookies))
      .expect(404);
    const cart = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/cart`)
      .set(cartHeader(cookies))
      .expect(200);
    expect(cart.body.data.items).toHaveLength(1);
  });

  it('cobra la tarifa de la zona y conserva el fulfillment de entrega', async () => {
    const { variantId } = await setupProduct(shopA);
    const db = getPrisma();
    const store = await db!.store.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, slug: shopA.storeSlug },
    });
    await db!.$transaction(async (tx) => {
      const zone = await tx.shippingZone.create({
        data: {
          tenantId: shopA.tenantId,
          storeId: store.id,
          name: 'Rosario',
          provinceCode: 'S',
          city: 'Rosario',
          cityKey: 'ROSARIO',
          postalCodePrefix: '2000',
          isActive: true,
        },
        select: { id: true },
      });
      await tx.shippingZoneMethod.createManyAndReturn({
        data: [
          { zoneId: zone.id, method: 'local_delivery', price: '5000.00', isActive: true },
          { zoneId: zone.id, method: 'standard_shipping', price: '10000.00', isActive: true },
        ],
        select: { id: true },
      });
    });
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1, 'delivery');
    const res = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(res.body.data.order).toMatchObject({
      fulfillment: 'delivery',
      address: { city: 'Rosario' },
      shippingMethod: 'local_delivery',
      subtotal: '120000.00',
      shippingTotal: '5000.00',
      total: '125000.00',
    });
  });

  it('ignora totales manipulados y no permite marcar pagado', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const res = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout/order`)
      .set(bothHeader(cookies))
      .send({ total: '1.00', subtotal: '1.00', status: 'APPROVED', paymentStatus: 'APPROVED' })
      .expect(201);
    expect(res.body.data.order).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      total: '120000.00',
    });
  });

  it('expone los datos para transferir en el pedido y en su consulta', async () => {
    const { variantId } = await setupProduct(shopA);
    const db = getPrisma();
    const store = await db!.store.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, slug: shopA.storeSlug },
    });
    await db!.storePaymentConfig.create({
      data: {
        storeId: store.id,
        cashEnabled: false,
        transferEnabled: true,
        transferAlias: 'negocio.alias',
        transferHolder: 'Comercio Demo',
        transferInstructions: 'Enviá el comprobante por WhatsApp.',
      },
    });
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1, 'pickup', 'transfer');
    const res = await createOrder(shopA.storeSlug, cookies).expect(201);
    const expectedPayment = {
      cashEnabled: false,
      transferEnabled: true,
      transferAlias: 'negocio.alias',
      transferHolder: 'Comercio Demo',
      transferInstructions: 'Enviá el comprobante por WhatsApp.',
    };
    expect(res.body.data.payment).toEqual(expectedPayment);
    expect(res.body.data.order).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      paymentMethod: 'transfer',
    });
    const seen = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${res.body.data.order.number}`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(seen.body.data.payment).toEqual(expectedPayment);
  });

  it('rechaza crear el pedido si la tienda deshabilita el método elegido', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const db = getPrisma();
    const store = await db!.store.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, slug: shopA.storeSlug },
    });
    await db!.storePaymentConfig.create({
      data: { storeId: store.id, cashEnabled: false, transferEnabled: true },
    });
    const res = await createOrder(shopA.storeSlug, cookies).expect(422);
    expect(res.body.error).toMatchObject({
      code: 'PAYMENT_METHOD_UNAVAILABLE',
      message: 'El método de pago elegido ya no está disponible en esta tienda: volvé a elegirlo',
    });
    await expect(db!.order.count()).resolves.toBe(0);
    const tenant = await db!.tenant.findUniqueOrThrow({ where: { id: shopA.tenantId } });
    expect(tenant.orderSequence).toBe(0);
  });

  it('numera secuencial por tenant', async () => {
    const { variantId } = await setupProduct(shopA);
    const first = await startReviewSession(shopA.storeSlug, variantId, 1);
    await createOrder(shopA.storeSlug, first).expect(201);
    const second = await startReviewSession(shopA.storeSlug, variantId, 1);
    const res = await createOrder(shopA.storeSlug, second).expect(201);
    expect(res.body.data.order.number).toBe(2);

    const other = await setupProduct(shopB);
    const foreign = await startReviewSession(shopB.storeSlug, other.variantId, 1);
    const resB = await createOrder(shopB.storeSlug, foreign).expect(201);
    expect(resB.body.data.order.number).toBe(1);
  });

  it('el snapshot no cambia si el catálogo cambia después', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    await db!.productVariant.update({
      where: { id: variantId },
      data: { price: 999999, name: 'Otro nombre' },
    });
    await db!.product.update({
      where: { id: variant.productId },
      data: { name: 'Otro producto' },
    });
    const seen = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(seen.body.data.items[0]).toMatchObject({
      productName: 'Cafetera Eléctrica',
      variantName: 'Roja 1L',
      unitPrice: '120000.00',
    });
    expect(seen.body.data.order.total).toBe('120000.00');
  });
});

describe('pedido PENDING: rechazos', () => {
  it('rechaza checkout incompleto, vencido o cancelado', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartRes = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/items`)
      .send({ variantId, quantity: 1 })
      .expect(200);
    const cartCookies = parseCookies(cartRes);
    const coRes = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(coRes) };
    // Incompleto (CONTACT): 422.
    await createOrder(shopA.storeSlug, cookies).expect(422);

    // Vencido: 410.
    const db = getPrisma();
    const session = await db!.checkoutSession.findFirstOrThrow({});
    await db!.checkoutSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await createOrder(shopA.storeSlug, cookies).expect(404);

    // Cancelado: 404.
    const fresh = await startReviewSession(shopA.storeSlug, variantId, 1);
    await request(app)
      .delete(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(bothHeader(fresh))
      .expect(200);
    await createOrder(shopA.storeSlug, fresh).expect(404);
  });

  it('rechaza carrito vacío o inválido', async () => {
    // Vacío: sin carrito.
    await request(app).post(`/api/v1/public/stores/${shopA.storeSlug}/checkout/order`).expect(404);
    // Inválido: stock insuficiente tras REVIEW.
    const { variantId } = await setupProduct(shopA, { stock: 2 });
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const db = getPrisma();
    await db!.productVariant.update({ where: { id: variantId }, data: { stock: 0 } });
    await createOrder(shopA.storeSlug, cookies).expect(422);
  });

  it('rechaza precio cambiado antes de crear', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const db = getPrisma();
    await db!.productVariant.update({ where: { id: variantId }, data: { price: 130000 } });
    await createOrder(shopA.storeSlug, cookies)
      .expect(422)
      .expect((res) => expect(res.body.error.code).toBe('CART_CHANGED'));
  });
});

describe('pedido PENDING: aislamiento', () => {
  it('no expone pedidos ajenos (tienda, usuario, invitado)', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;

    // Otra tienda.
    await request(app)
      .get(`/api/v1/public/stores/${shopB.storeSlug}/orders/${number}`)
      .set(bothHeader(cookies))
      .expect(404);
    // Otro usuario autenticado.
    const buyer = await registerCookies(uniqueEmail('or-x'));
    const foreign = authedHeaders(buyer, false);
    foreign['Cookie'] = `${foreign['Cookie'] as string}; checkout=${cookies['checkout'] as string}`;
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`)
      .set(foreign)
      .expect(404);
    // Invitado con otro token.
    await request(app).get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`).expect(404);
    // Número inexistente.
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/9999`)
      .set(bothHeader(cookies))
      .expect(404);
  });

  it('no permite crear desde sesión de otra tienda', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    await createOrder(shopB.storeSlug, cookies).expect(404);
  });
});

describe('pedido PENDING: idempotencia y concurrencia', () => {
  it('reintento tras respuesta perdida devuelve el mismo pedido', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const first = await createOrder(shopA.storeSlug, cookies).expect(201);
    const second = await createOrder(shopA.storeSlug, cookies).expect(200);
    expect(second.body.data.order.id).toBe(first.body.data.order.id);
    expect(second.body.data.order.number).toBe(first.body.data.order.number);
    const db = getPrisma();
    await expect(db!.order.count()).resolves.toBe(1);
  });

  it('dos solicitudes concurrentes generan un solo pedido, ítems y evento', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const results = await Promise.all([
      createOrder(shopA.storeSlug, cookies),
      createOrder(shopA.storeSlug, cookies),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 201]);
    expect(results[0]!.body.data.order.id).toBe(results[1]!.body.data.order.id);
    const db = getPrisma();
    const orders = await db!.order.findMany({ include: { items: true, events: true } });
    expect(orders).toHaveLength(1);
    expect(orders[0]!.items).toHaveLength(1);
    expect(orders[0]!.items[0]).toMatchObject({ quantity: 2 });
    expect(orders[0]!.items[0]!.lineTotal.toString()).toBe('240000');
    expect(orders[0]!.events).toHaveLength(1);
    // Sin huérfanos: cada ítem/evento pertenece al único pedido.
    await expect(db!.orderItem.count()).resolves.toBe(1);
    await expect(db!.orderEvent.count()).resolves.toBe(1);
    await expect(db!.stockReservation.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(4);
    const tenant = await db!.tenant.findUniqueOrThrow({ where: { id: shopA.tenantId } });
    expect(tenant.orderSequence).toBe(1);
  });

  it('no deja parciales: el número no avanza en fallos', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    const db = getPrisma();
    await db!.productVariant.update({ where: { id: variantId }, data: { stock: 0 } });
    await createOrder(shopA.storeSlug, cookies).expect(422);
    await expect(db!.order.count()).resolves.toBe(0);
    await expect(db!.orderItem.count()).resolves.toBe(0);
    await expect(db!.orderEvent.count()).resolves.toBe(0);
    const tenant = await db!.tenant.findUniqueOrThrow({ where: { id: shopA.tenantId } });
    expect(tenant.orderSequence).toBe(0);
  });
});

describe('pedido PENDING: CSRF', () => {
  it('exige CSRF en creación con sesión, pero no al invitado', async () => {
    const { variantId } = await setupProduct(shopA);
    const buyer = await registerCookies(uniqueEmail('or-csrf'));
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/items`)
      .set(authedHeaders(buyer, true))
      .send({ variantId, quantity: 1 })
      .expect(200);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(authedHeaders(buyer, true))
      .expect(201);
    const buyerCheckout = parseCookies(started)['checkout'] as string;
    const steps: Array<[string, unknown]> = [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
      ['PAYMENT', { method: 'cash' }],
      ['REVIEW', {}],
    ];
    for (const [step, data] of steps) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set({
          ...authedHeaders(buyer, true),
          Cookie: `${authedHeaders(buyer, true)['Cookie'] as string}; checkout=${buyerCheckout}`,
        })
        .send({ step, data })
        .expect(200);
    }
    const headers = authedHeaders(buyer, false);
    headers['Cookie'] = `${headers['Cookie'] as string}; checkout=${buyerCheckout}`;
    // Sin CSRF → 403.
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout/order`)
      .set(headers)
      .send({})
      .expect(403);
    // Con CSRF → 201.
    const withCsrf = authedHeaders(buyer, true);
    withCsrf['Cookie'] = `${withCsrf['Cookie'] as string}; checkout=${buyerCheckout}`;
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout/order`)
      .set(withCsrf)
      .send({})
      .expect(201);
  });
});

describe('pedido PENDING: cabeceras de cache', () => {
  it('expone Cache-Control no-store con datos personales y en errores de la ruta', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1);
    // Creación (201): la vista incluye contacto y dirección.
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(created.headers['cache-control']).toBe('no-store');
    const number = created.body.data.order.number as number;
    // Consulta exitosa del propio pedido.
    const seen = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(seen.headers['cache-control']).toBe('no-store');
    // Error del mismo endpoint (pedido inexistente): la cabecera ya estaba
    // fijada por el middleware antes del handler.
    const missing = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/9999`)
      .set(bothHeader(cookies))
      .expect(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    // Cancelación (200): misma vista con datos personales.
    const cancelled = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}/cancel`)
      .set(bothHeader(cookies))
      .send({})
      .expect(200);
    expect(cancelled.headers['cache-control']).toBe('no-store');
  });
});
