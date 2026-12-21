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
  testTenantIds,
  uniqueEmail,
  uniqueTestSlug,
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
      name: 'Tetera Eléctrica',
      slug: `tetera-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Negra 1.7L',
          sku: `TE-${tag}`,
          price: '89000.00',
          stock: 4,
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

function checkoutHeader(cookies: Record<string, string>): Record<string, string> {
  const parts: Record<string, string> = {};
  if (cookies['cart']) {
    parts['cart'] = cookies['cart'] as string;
  }
  if (cookies['checkout']) {
    parts['checkout'] = cookies['checkout'] as string;
  }
  return { Cookie: cookieHeader(parts) };
}

// Carrito invitado con una línea; devuelve cookies con `cart`.
async function seedCart(storeSlug: string, variantId: string): Promise<Record<string, string>> {
  const res = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/cart/items`)
    .send({ variantId, quantity: 2 })
    .expect(200);
  return parseCookies(res);
}

const CONTACT = { name: 'Juan Pérez', email: 'juan@mail.com', phone: '+5491100000000' };
const ADDRESS = {
  street: 'Av. Siempre Viva',
  number: '742',
  city: 'CABA',
  province: 'Buenos Aires',
  postalCode: 'C1414',
};

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('co-a'), 'co-a', 'co-tienda-a');
  shopB = await setupStore(uniqueEmail('co-b'), 'co-b', 'co-tienda-b');
});

beforeEach(async () => {
  await cleanCatalogTables();
  const db = getPrisma();
  if (db) {
    await db.storePaymentConfig.deleteMany({
      where: { store: { tenantId: { in: await testTenantIds() } } },
    });
  }
});

describe('checkout: creación y consulta', () => {
  it('crea sesión con cookie HttpOnly y vista canónica del servidor', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const res = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(res) };
    expect(cookies['checkout']).toMatch(/^[0-9a-f]{64}$/);
    expect(cookies['checkout']).not.toBe(cookies['cart']);
    expect(res.headers['cache-control']).toBe('no-store');
    const raw = res.headers['set-cookie'];
    const joined = Array.isArray(raw) ? raw.join(';') : (raw ?? '');
    expect(joined).toMatch(/httponly/i);
    expect(res.body.data.session).toMatchObject({ status: 'ACTIVE', currentStep: 'CONTACT' });
    expect(res.body.data.cart.items[0]).toMatchObject({
      variantId,
      quantity: 2,
      ok: true,
      price: '89000.00',
    });
    expect(res.body.data.cart.subtotal).toBe('178000.00');

    const seen = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(200);
    expect(seen.headers['cache-control']).toBe('no-store');
    expect(seen.body.data.session.currentStep).toBe('CONTACT');
    expect(seen.body.data.cart.subtotal).toBe('178000.00');
  });

  it('persiste solo el hash del token de checkout', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const res = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const token = parseCookies(res)['checkout'] as string;
    const db = getPrisma();
    const session = await db!.checkoutSession.findFirstOrThrow({});
    expect(session.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(session.tokenHash).not.toBe(token);
    expect(JSON.stringify(session)).not.toContain(token);
  });

  it('es idempotente: reintentar devuelve la misma sesión', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const first = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(first) };
    const second = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(201);
    expect(parseCookies(second)['checkout']).toBeUndefined();
    const db = getPrisma();
    await expect(db!.checkoutSession.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
  });

  it('creaciones concurrentes dejan una sola ACTIVE', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const results = await Promise.all([
      request(app)
        .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(cartHeader(cartCookies)),
      request(app)
        .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(cartHeader(cartCookies)),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const db = getPrisma();
    await expect(db!.checkoutSession.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
  });
});

describe('checkout: aislamiento', () => {
  it('rechaza la sesión desde otra tienda o tenant', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(started) };
    await request(app)
      .get(`/api/v1/public/stores/${shopB.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(404);
    await request(app)
      .patch(`/api/v1/public/stores/${shopB.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: CONTACT })
      .expect(404);
  });

  it('no permite ver sesiones ajenas (usuario, invitado u otro token)', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(started) };

    // Otro usuario autenticado (con la cookie de checkout ajena, sin sesión propia válida).
    const buyer = await registerCookies(uniqueEmail('co-x'));
    const foreignHeaders = authedHeaders(buyer, false);
    foreignHeaders['Cookie'] =
      `${foreignHeaders['Cookie'] as string}; checkout=${cookies['checkout'] as string}`;
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(foreignHeaders)
      .expect(404);

    // Invitado con otro token de checkout.
    const other = await seedCart(shopA.storeSlug, variantId);
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader({ ...other, checkout: 'f'.repeat(64) }))
      .expect(404);

    // Sin token: el error de la ruta también viaja sin cache.
    const missing = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .expect(404);
    expect(missing.headers['cache-control']).toBe('no-store');
  });
});

describe('checkout: pasos y validación', () => {
  async function startGuest(): Promise<{ cookies: Record<string, string> }> {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    return { cookies: { ...cartCookies, ...parseCookies(started) } };
  }

  it('avanza CONTACT → ADDRESS con datos validados y reenvíos idempotentes', async () => {
    const { cookies } = await startGuest();
    const contact = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: CONTACT })
      .expect(200);
    expect(contact.body.data.session.currentStep).toBe('CONTACT');
    expect(contact.body.data.session.contact).toMatchObject({ email: 'juan@mail.com' });

    // Reenvío del mismo paso: idempotente.
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: CONTACT })
      .expect(200);

    const address = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'ADDRESS', data: ADDRESS })
      .expect(200);
    expect(address.body.data.session.currentStep).toBe('ADDRESS');
    expect(address.body.data.session.address).toMatchObject({ city: 'CABA' });
  });

  it('no permite saltar pasos ni avanzar sin datos previos', async () => {
    const { cookies } = await startGuest();
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'ADDRESS', data: ADDRESS })
      .expect(422);
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'REVIEW', data: {} })
      .expect(422);
  });

  it('rechaza contacto y dirección inválidos', async () => {
    const { cookies } = await startGuest();
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: { name: '', email: 'no-es-mail', phone: 'x' } })
      .expect(400);
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: CONTACT })
      .expect(200);
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'ADDRESS', data: { street: 'X' } })
      .expect(400);
  });

  it('ignora importes manipulados por el cliente', async () => {
    const { cookies } = await startGuest();
    const res = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: { ...CONTACT, price: '1.00', subtotal: '1.00', total: '1' } })
      .expect(200);
    expect(res.body.data.session.contact).not.toHaveProperty('price');
    expect(res.body.data.session.contact).not.toHaveProperty('subtotal');
    expect(res.body.data.cart.subtotal).toBe('178000.00');
  });

  it('registra retiro sin dirección y pago manual sin simular cobros', async () => {
    const { cookies } = await startGuest();
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: CONTACT })
      .expect(200);
    const address = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'ADDRESS', data: { fulfillment: 'pickup' } })
      .expect(200);
    expect(address.body.data.session).toMatchObject({ fulfillment: 'pickup', address: null });
    const shipping = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'SHIPPING', data: { method: 'pickup' } })
      .expect(200);
    expect(shipping.body.data.session).toMatchObject({ shippingMethod: 'pickup' });
    expect(shipping.body.data.shipping).toMatchObject({
      coverage: 'COVERED',
      methods: [expect.objectContaining({ method: 'pickup', total: '0.00' })],
    });
    const payment = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'PAYMENT', data: { method: 'cash' } })
      .expect(200);
    expect(payment.body.data.session).toMatchObject({ paymentMethod: 'cash' });
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'SHIPPING', data: { method: 'drone' } })
      .expect(400);
  });

  it('rechaza Mercado Pago porque todavía no existe cobro online', async () => {
    const { cookies } = await startGuest();
    for (const [step, data] of [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
    ] as const) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(checkoutHeader(cookies))
        .send({ step, data })
        .expect(200);
    }
    const res = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'PAYMENT', data: { method: 'mercadopago' } })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('expone la configuración de pagos y rechaza un método deshabilitado', async () => {
    const { cookies } = await startGuest();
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
        transferInstructions: 'Enviá el comprobante.',
      },
    });
    for (const [step, data] of [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
    ] as const) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(checkoutHeader(cookies))
        .send({ step, data })
        .expect(200);
    }
    const rejected = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'PAYMENT', data: { method: 'cash' } })
      .expect(422);
    expect(rejected.body.error).toMatchObject({
      code: 'PAYMENT_METHOD_UNAVAILABLE',
      message: 'El método de pago elegido no está disponible en esta tienda',
    });

    const accepted = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'PAYMENT', data: { method: 'transfer' } })
      .expect(200);
    expect(accepted.body.data.session).toMatchObject({ paymentMethod: 'transfer' });
    expect(accepted.body.data.payment).toEqual({
      cashEnabled: false,
      transferEnabled: true,
      transferAlias: 'negocio.alias',
      transferHolder: 'Comercio Demo',
      transferInstructions: 'Enviá el comprobante.',
    });
  });

  it('rechaza en REVIEW un método deshabilitado después de elegirlo', async () => {
    const { cookies } = await startGuest();
    for (const [step, data] of [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
      ['PAYMENT', { method: 'cash' }],
    ] as const) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(checkoutHeader(cookies))
        .send({ step, data })
        .expect(200);
    }
    const db = getPrisma();
    const store = await db!.store.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, slug: shopA.storeSlug },
    });
    await db!.storePaymentConfig.create({
      data: { storeId: store.id, cashEnabled: false, transferEnabled: true },
    });
    const res = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'REVIEW', data: {} })
      .expect(422);
    expect(res.body.error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
  });

  it('no ofrece entrega si la tienda no tiene zonas activas', async () => {
    const { cookies } = await startGuest();
    for (const [step, data] of [
      ['CONTACT', CONTACT],
      ['ADDRESS', ADDRESS],
    ] as const) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(checkoutHeader(cookies))
        .send({ step, data })
        .expect(200);
    }
    const res = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'SHIPPING', data: { method: 'local_delivery' } })
      .expect(503);
    expect(res.body.error.code).toBe('SHIPPING_UNAVAILABLE');
  });

  it('permite volver de SHIPPING a ADDRESS y completar con retiro', async () => {
    const { cookies } = await startGuest();
    for (const [step, data] of [
      ['CONTACT', CONTACT],
      ['ADDRESS', ADDRESS],
    ] as const) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(checkoutHeader(cookies))
        .send({ step, data })
        .expect(200);
    }
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'SHIPPING', data: { method: 'local_delivery' } })
      .expect(503);

    const back = await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'ADDRESS', data: { fulfillment: 'pickup' } })
      .expect(200);
    expect(back.body.data.session).toMatchObject({
      currentStep: 'ADDRESS',
      fulfillment: 'pickup',
      address: null,
      shippingMethod: null,
      paymentMethod: null,
      review: {
        subtotal: null,
        shippingTotal: null,
        shippingMethod: null,
        total: null,
      },
    });

    for (const [step, data] of [
      ['SHIPPING', { method: 'pickup' }],
      ['PAYMENT', { method: 'cash' }],
      ['REVIEW', {}],
    ] as const) {
      await request(app)
        .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
        .set(checkoutHeader(cookies))
        .send({ step, data })
        .expect(200);
    }
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout/order`)
      .set(checkoutHeader(cookies))
      .send({})
      .expect(201);
  });

  it('serializa avances concurrentes sin dejar un paso obsoleto', async () => {
    const { cookies } = await startGuest();
    const path = `/api/v1/public/stores/${shopA.storeSlug}/checkout`;
    const [resent, advanced] = await Promise.all([
      request(app)
        .patch(path)
        .set(checkoutHeader(cookies))
        .send({ step: 'CONTACT', data: CONTACT }),
      request(app)
        .patch(path)
        .set(checkoutHeader(cookies))
        .send({ step: 'ADDRESS', data: ADDRESS }),
    ]);
    expect([resent.status, advanced.status]).toEqual(expect.arrayContaining([200]));
    const seen = await request(app).get(path).set(checkoutHeader(cookies)).expect(200);
    expect(seen.body.data.session.currentStep).toBe('ADDRESS');
  });
});

describe('checkout: carrito y precios', () => {
  it('rechaza carrito vacío', async () => {
    await request(app).post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`).expect(422);
  });

  it('rechaza carrito inválido con motivos estructurados', async () => {
    const { variantId } = await setupProduct(shopA, { stock: 1 });
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    // seedCart pidió 2 con stock 1 → insuficiente.
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(422)
      .expect((res) => {
        expect(res.body.error.code).toBe('CART_INVALID');
      });
  });

  it('refleja cambios de precio y stock del servidor', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(started) };
    const db = getPrisma();
    await db!.productVariant.update({
      where: { id: variantId },
      data: { price: 99000, stock: 1 },
    });
    const seen = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(200);
    // Cantidad 2 con stock 1 → insuficiente: se informa, no se oculta.
    expect(seen.body.data.cart.items[0]).toMatchObject({
      reason: 'INSUFFICIENT_STOCK',
      price: '99000.00',
    });
    // Avanzar con carrito inválido se bloquea con motivos.
    await request(app)
      .patch(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step: 'CONTACT', data: CONTACT })
      .expect(422);
  });
});

describe('checkout: expiración y cancelación', () => {
  it('expira por TTL: no reactiva y limpia la cookie', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(started) };
    const db = getPrisma();
    const session = await db!.checkoutSession.findFirstOrThrow({});
    await db!.checkoutSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const gone = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(404);
    const raw = gone.headers['set-cookie'];
    const joined = Array.isArray(raw) ? raw.join(';') : (raw ?? '');
    expect(joined).toMatch(/checkout=;/);
    // El carrito sigue vigente: se puede iniciar otra compra.
    const fresh = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    expect(parseCookies(fresh)['checkout']).not.toBe(cookies['checkout']);
  });

  it('cancela sin invalidar el carrito', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(started) };
    await request(app)
      .delete(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(200);
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(404);
    // El carrito persistido sigue ahí.
    const cart = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/cart`)
      .set(cartHeader(cartCookies))
      .expect(200);
    expect(cart.body.data.items).toHaveLength(1);
  });

  it('la fusión tras login invalida la sesión de invitado sin reutilizarla', async () => {
    const { variantId } = await setupProduct(shopA);
    const cartCookies = await seedCart(shopA.storeSlug, variantId);
    const started = await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(cartHeader(cartCookies))
      .expect(201);
    const cookies = { ...cartCookies, ...parseCookies(started) };
    const buyer = await registerCookies(uniqueEmail('co-merge'));
    const mergeHeaders = authedHeaders(buyer, true);
    mergeHeaders['Cookie'] =
      `${mergeHeaders['Cookie'] as string}; cart=${cartCookies['cart'] as string}`;
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/merge`)
      .set(mergeHeaders)
      .expect(200);
    // El carrito invitado (y su sesión en cascada) desapareció.
    await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .expect(404);
  });
});

describe('checkout: CSRF', () => {
  it('exige CSRF en mutaciones con sesión, pero no al invitado', async () => {
    const { variantId } = await setupProduct(shopA);
    const buyer = await registerCookies(uniqueEmail('co-csrf'));
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/cart/items`)
      .set(authedHeaders(buyer, true))
      .send({ variantId, quantity: 1 })
      .expect(200);
    // Sin CSRF → 403 aunque la sesión sea válida.
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(authedHeaders(buyer, false))
      .expect(403);
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(authedHeaders(buyer, true))
      .expect(201);
  });
});
