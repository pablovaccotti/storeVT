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

async function setupProduct(fixture: Fixture): Promise<{ variantId: string }> {
  variantCounter += 1;
  const tag = `${Date.now()}-${variantCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Cafetera Eléctrica',
      slug: `cafetera-geo-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Roja 1L',
          sku: `GF-${tag}`,
          price: '120000.00',
          stock: 6,
        },
      ],
    })
    .expect(201);
  return { variantId: (res.body.data.product.variants[0] as { id: string }).id };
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

const CONTACT = { name: 'Ana Gómez', email: 'ana.geo@mail.com', phone: '+5491100000099' };

const LANUS = {
  street: 'Av. Hipólito Yrigoyen',
  number: '1234',
  city: 'Texto cliente que no manda',
  province: 'Provincia escrita por cliente',
  postalCode: '1824',
  provinceId: '06',
  municipalityId: '060434',
  localityId: '0643401003',
};

const SAAVEDRA_CABA = {
  street: 'Av. Cabildo',
  number: '2000',
  city: 'Saavedra',
  province: 'Ciudad Autónoma de Buenos Aires',
  postalCode: '1428',
  provinceId: '02',
  municipalityId: null,
  localityId: '0208401002',
};

const LOMA_VERDE_GENERAL_PAZ = {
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

function createOrder(storeSlug: string, cookies: Record<string, string>) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/order`)
    .set(bothHeader(cookies))
    .send({});
}

let shopA: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('geo-a'), 'geo-a', 'geo-tienda-a');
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

describe('B7.4 geografía oficial en checkout', () => {
  it('expone el catálogo Georef público de la tienda activa', async () => {
    const res = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/shipping/geography`)
      .expect(200);
    expect(res.body.data).toMatchObject({
      version: 'georef-2026-12-25',
      source: 'Georef API v2.0',
      consultedAt: '2026-12-25',
    });
    expect(res.body.data.provinces.map((p: { id: string }) => p.id)).toEqual(['06', '02']);
    const caba = res.body.data.provinces.find((p: { id: string }) => p.id === '02');
    expect(caba.municipalities).toEqual([]);
    expect(caba.localities).toHaveLength(49);
    const resInactive = await request(app)
      .get('/api/v1/public/stores/no-existe-geo/shipping/geography')
      .expect(404);
    expect(resInactive.body.error.code).toBe('STORE_NOT_FOUND');
  });

  it('Zona 1: valida IDs, canoniza la dirección y persiste IDs/georef en pedido y snapshot', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startCheckout(shopA.storeSlug, variantId);
    const db = getPrisma()!;

    const address = await advance(shopA.storeSlug, cookies, 'ADDRESS', {
      fulfillment: 'delivery',
      ...LANUS,
    }).expect(200);
    expect(address.body.data.session).toMatchObject({
      fulfillment: 'delivery',
      address: {
        city: 'Lanús Oeste',
        province: 'Buenos Aires',
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0643401003',
      },
    });
    const shipping = await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(200);
    expect(shipping.body.data.shipping).toMatchObject({
      coverage: 'COVERED',
      methods: [expect.objectContaining({ method: 'standard_shipping', total: '10000.00' })],
      georef: expect.objectContaining({
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0643401003',
        zone: 'ZONA_1',
      }),
    });
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
    await advance(shopA.storeSlug, cookies, 'REVIEW', {}).expect(200);

    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(created.body.data.order).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      fulfillment: 'delivery',
      shippingMethod: 'standard_shipping',
      subtotal: '120000.00',
      shippingTotal: '10000.00',
      total: '130000.00',
      address: {
        city: 'Lanús Oeste',
        province: 'Buenos Aires',
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0643401003',
      },
      shippingQuote: {
        method: 'standard_shipping',
        rate: '10000.00',
        georef: {
          provinceId: '06',
          municipalityId: '060434',
          localityId: '0643401003',
          zone: 'ZONA_1',
        },
      },
    });
    const orderId = created.body.data.order.id as string;
    const stored = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(stored.addressJson).toMatchObject({
      city: 'Lanús Oeste',
      province: 'Buenos Aires',
      provinceId: '06',
      municipalityId: '060434',
      localityId: '0643401003',
    });
    expect(stored.shippingQuoteJson).toMatchObject({
      method: 'standard_shipping',
      rate: '10000.00',
      georef: { provinceId: '06', municipalityId: '060434', zone: 'ZONA_1' },
    });
    await expect(
      db.stockReservation.findMany({
        where: { orderId },
        select: { status: true },
      }),
    ).resolves.toEqual([{ status: 'ACTIVE' }]);
    const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(5);
  });

  it('CABA usa Zona 3 separada, sin municipio y con tarifa 10000', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startCheckout(shopA.storeSlug, variantId);
    const db = getPrisma()!;

    const address = await advance(shopA.storeSlug, cookies, 'ADDRESS', {
      fulfillment: 'delivery',
      ...SAAVEDRA_CABA,
    }).expect(200);
    expect(address.body.data.session.address).toMatchObject({
      city: 'Saavedra',
      province: 'Ciudad Autónoma de Buenos Aires',
      provinceId: '02',
      municipalityId: null,
      localityId: '0208401002',
    });
    const shipping = await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(200);
    expect(shipping.body.data.shipping).toMatchObject({
      coverage: 'COVERED',
      methods: [expect.objectContaining({ method: 'standard_shipping', total: '10000.00' })],
      georef: expect.objectContaining({
        provinceId: '02',
        municipalityId: null,
        zone: 'ZONA_3',
      }),
    });
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
    await advance(shopA.storeSlug, cookies, 'REVIEW', {}).expect(200);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(created.body.data.order).toMatchObject({
      shippingTotal: '10000.00',
      address: { provinceId: '02', municipalityId: null, localityId: '0208401002' },
      shippingQuote: { georef: { zone: 'ZONA_3', municipalityId: null } },
    });
    const orderId = created.body.data.order.id as string;
    const stored = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(stored.shippingQuoteJson).toMatchObject({
      rate: '10000.00',
      georef: { provinceId: '02', municipalityId: null, zone: 'ZONA_3' },
    });
  });

  it('rechaza IDs inválidos o cruzados sin persistir dirección ni crear pedido/reserva', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startCheckout(shopA.storeSlug, variantId);
    const db = getPrisma()!;

    const invalid = await advance(shopA.storeSlug, cookies, 'ADDRESS', {
      fulfillment: 'delivery',
      ...LANUS,
      localityId: '0602801011',
    }).expect(422);
    expect(invalid.body.error.code).toBe('SHIPPING_GEOGRAPHY_INVALID');
    const view = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(view.body.data.session).toMatchObject({
      currentStep: 'CONTACT',
      address: null,
      fulfillment: null,
    });
    await expect(db.order.count()).resolves.toBe(0);
    await expect(db.stockReservation.count()).resolves.toBe(0);
    const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
  });

  it('Zona 4: solo cotización manual, sin tarifa, pedido, reserva ni movimiento de stock', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startCheckout(shopA.storeSlug, variantId);
    const db = getPrisma()!;

    const address = await advance(shopA.storeSlug, cookies, 'ADDRESS', {
      fulfillment: 'delivery',
      ...LOMA_VERDE_GENERAL_PAZ,
    }).expect(200);
    expect(address.body.data.session.address).toMatchObject({
      city: 'Loma Verde',
      province: 'Buenos Aires',
      provinceId: '06',
      municipalityId: '060343',
      localityId: '06343020',
    });

    const view = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(view.body.data.shipping).toMatchObject({
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: {
        reason: 'ZONE_4_MANUAL_QUOTE',
        distanceMeters: null,
      },
      georef: expect.objectContaining({ zone: 'ZONA_4', localityId: '06343020' }),
    });
    const manual = view.body.data.shipping.manualQuote as {
      whatsappUrl: string | null;
      contactEmail?: string | null;
      message: string;
    };
    expect(manual.message).toContain('Zona 4');
    expect(manual.message).not.toContain(CONTACT.email);
    expect(manual.message).not.toContain(CONTACT.phone);
    if (manual.whatsappUrl) {
      const text = decodeURIComponent(manual.whatsappUrl.split('?text=')[1] ?? '');
      expect(text).toContain('Loma Verde');
      expect(text).toContain('Zona 4');
      expect(text).not.toContain(CONTACT.email);
      expect(text).not.toContain(CONTACT.phone);
    }

    const ordersBefore = await db.order.count();
    const itemsBefore = await db.orderItem.count();
    const reservationsBefore = await db.stockReservation.count();
    const movementsBefore = await db.inventoryMovement.count();
    const ordersEventsBefore = await db.orderEvent.count();

    const shipping = await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(422);
    expect(shipping.body.error.code).toBe('SHIPPING_MANUAL_QUOTE_REQUIRED');
    const local = await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'local_delivery',
    }).expect(422);
    expect(local.body.error.code).toBe('SHIPPING_MANUAL_QUOTE_REQUIRED');
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(422);
    await createOrder(shopA.storeSlug, cookies).expect(422);

    await expect(db.order.count()).resolves.toBe(ordersBefore);
    await expect(db.orderItem.count()).resolves.toBe(itemsBefore);
    await expect(db.stockReservation.count()).resolves.toBe(reservationsBefore);
    await expect(db.inventoryMovement.count()).resolves.toBe(movementsBefore);
    await expect(db.orderEvent.count()).resolves.toBe(ordersEventsBefore);
    const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
    const store = await db.store.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, slug: shopA.storeSlug },
      select: { id: true },
    });
    const session = await db.checkoutSession.findFirstOrThrow({
      where: { storeId: store.id, status: 'ACTIVE' },
    });
    expect(session).toMatchObject({
      status: 'ACTIVE',
      fulfillmentType: 'DELIVERY',
      shippingMethod: null,
      paymentMethod: null,
    });
  });
});
