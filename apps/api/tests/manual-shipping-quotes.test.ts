import { createHash } from 'node:crypto';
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

// Cobertura de integración AUTORADA para B7.4 (cotizaciones manuales Zona 4).
// Requiere PostgreSQL real de TEST y no se ejecutó en esta remediación.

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

async function setupProduct(fixture: Fixture): Promise<{ variantId: string }> {
  variantCounter += 1;
  const tag = `${Date.now()}-${variantCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Cafetera Eléctrica',
      slug: `cafetera-cotizacion-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Roja 1L',
          sku: `MQ-${tag}`,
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

const LANUS = {
  street: 'Av. Hipólito Yrigoyen',
  number: '1234',
  city: 'Lanús Oeste',
  province: 'Buenos Aires',
  postalCode: '1824',
  provinceId: '06',
  municipalityId: '060434',
  localityId: '0643401003',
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

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function prepareZ4Checkout(fixture: Fixture) {
  const { variantId } = await setupProduct(fixture);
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
  return { cookies, variantId };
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

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('cotiza-a'), 'cotiza-a', 'cotiza-tienda-a');
  shopB = await setupStore(uniqueEmail('cotiza-b'), 'cotiza-b', 'cotiza-tienda-b');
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

describe('B7.4 cotizaciones manuales Zona 4', () => {
  it('completa solicitud, cotización admin, aceptación explícita y consumo atómico al crear el pedido', async () => {
    const db = getPrisma()!;
    const { cookies, variantId } = await prepareZ4Checkout(shopA);

    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    expect(requested.body.data.quote).toMatchObject({
      status: 'REQUESTED',
      amount: null,
      currency: 'ARS',
      expiresAt: null,
      acceptedAt: null,
    });
    expect(requested.body.data.quote).not.toHaveProperty('destination');
    expect(requested.body.data.quote).not.toHaveProperty('tokenHash');
    const quoteId = requested.body.data.quote.id as string;

    const requestedAgain = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    expect(requestedAgain.body.data.quote.id).toBe(quoteId);
    await expect(db.manualShippingQuote.count({ where: { id: quoteId } })).resolves.toBe(1);
    const storedRequested = await db.manualShippingQuote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    expect(storedRequested).toMatchObject({
      status: 'REQUESTED',
      amount: null,
      currency: 'ARS',
      tokenHash: null,
    });
    expect(storedRequested.destinationJson).toMatchObject({
      city: 'Loma Verde',
      province: 'Buenos Aires',
      provinceId: '06',
      municipalityId: '060343',
      localityId: '06343020',
    });

    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    expect(quoted.quote).toMatchObject({
      id: quoteId,
      status: 'QUOTED',
      amount: '25000.50',
      currency: 'ARS',
    });
    expect(quoted.quote).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(quoted.quote)).not.toContain(token);

    const storedQuoted = await db.manualShippingQuote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    expect(storedQuoted.status).toBe('QUOTED');
    expect(storedQuoted.tokenHash).toBe(hashToken(token));
    expect(storedQuoted.tokenHash).not.toBe(token);
    expect(storedQuoted.expiresAt).not.toBeNull();

    const detail = await request(app)
      .get(`${adminQuoteBase(shopA)}/${quoteId}`)
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(detail.body.data.quote.status).toBe('QUOTED');
    expect(detail.body.data.quote).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(detail.body.data)).not.toContain(token);
    const list = await request(app)
      .get(adminQuoteBase(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(list.body.data.items).toEqual([
      expect.objectContaining({ id: quoteId, status: 'QUOTED', amount: '25000.50' }),
    ]);
    expect(JSON.stringify(list.body.data)).not.toContain(token);

    const resolved = await resolveManualQuote(shopA.storeSlug, cookies, token).expect(200);
    expect(resolved.body.data.quote).toMatchObject({
      id: quoteId,
      status: 'QUOTED',
      amount: '25000.50',
      currency: 'ARS',
    });
    expect(resolved.body.data.quote).not.toHaveProperty('destination');
    expect(resolved.body.data.quote).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(resolved.body.data)).not.toContain(token);

    const accepted = await acceptManualQuote(shopA.storeSlug, cookies, token).expect(200);
    expect(accepted.body.data.quote).toMatchObject({
      id: quoteId,
      status: 'ACCEPTED',
      amount: '25000.50',
      currency: 'ARS',
    });
    expect(accepted.body.data.quote.acceptedAt).toEqual(expect.any(String));

    await expect(db.order.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(0);
    await expect(db.stockReservation.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(
      0,
    );
    await expect(
      db.inventoryMovement.count({
        where: { variantId, type: { in: ['RESERVE', 'RELEASE'] } },
      }),
    ).resolves.toBe(0);
    const variantBefore = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variantBefore.stock).toBe(6);
    const sessionBefore = await db.checkoutSession.findFirstOrThrow({
      where: { storeId: shopA.storeId, status: 'ACTIVE' },
    });
    expect(sessionBefore).toMatchObject({
      // El checkout queda en ADDRESS hasta que la persona avance a SHIPPING.
      currentStep: 'ADDRESS',
      shippingMethod: null,
      paymentMethod: null,
      reviewSubtotal: null,
      reviewShippingTotal: null,
    });

    const view = await request(app)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(view.body.data.shipping).toMatchObject({
      coverage: 'COVERED',
      methods: [
        expect.objectContaining({
          method: 'standard_shipping',
          total: '25000.50',
          baseTotal: '25000.50',
          freeShippingApplied: false,
          zoneId: null,
        }),
      ],
      manualQuoteAgreement: {
        id: quoteId,
        amount: '25000.50',
        currency: 'ARS',
      },
    });
    expect(view.body.data.session.manualQuote).toMatchObject({
      id: quoteId,
      status: 'ACCEPTED',
      amount: '25000.50',
    });

    await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(200);
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
    await advance(shopA.storeSlug, cookies, 'REVIEW', {}).expect(200);

    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const order = created.body.data.order as Record<string, unknown>;
    const orderId = order.id as string;
    expect(order).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      fulfillment: 'delivery',
      shippingMethod: 'standard_shipping',
      subtotal: '120000.00',
      shippingTotal: '25000.50',
      total: '145000.50',
      address: {
        city: 'Loma Verde',
        province: 'Buenos Aires',
        provinceId: '06',
        municipalityId: '060343',
        localityId: '06343020',
      },
      shippingQuote: {
        method: 'standard_shipping',
        rate: '25000.50',
        georef: { zone: 'ZONA_4', localityId: '06343020' },
        manualQuote: {
          id: quoteId,
          amount: '25000.50',
          currency: 'ARS',
        },
      },
    });

    const storedOrder = await db.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(storedOrder.shippingQuoteJson).toMatchObject({
      method: 'standard_shipping',
      rate: '25000.50',
      destination: {
        city: 'Loma Verde',
        provinceId: '06',
        municipalityId: '060343',
        localityId: '06343020',
      },
      manualQuote: { id: quoteId, amount: '25000.50', currency: 'ARS' },
    });

    const consumed = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(consumed).toMatchObject({
      status: 'CONSUMED',
      orderId,
      currency: 'ARS',
    });
    expect(consumed.tokenHash).toBeNull();
    expect(consumed.consumedAt).not.toBeNull();

    await expect(
      db.stockReservation.findMany({ where: { orderId }, select: { status: true } }),
    ).resolves.toEqual([{ status: 'ACTIVE' }]);
    await expect(
      db.inventoryMovement.count({
        where: { variantId, type: { in: ['RESERVE', 'RELEASE'] } },
      }),
    ).resolves.toBe(1);
    const variantAfter = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variantAfter.stock).toBe(5);

    const audits = await db.auditLog.findMany({
      where: { tenantId: shopA.tenantId, entityId: quoteId },
      select: { action: true },
    });
    expect(audits.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'shipping.manual_quote.requested',
        'shipping.manual_quote.quoted',
        'shipping.manual_quote.accessed',
        'shipping.manual_quote.accepted',
        'shipping.manual_quote.consumed',
      ]),
    );

    await resolveManualQuote(shopA.storeSlug, cookies, token).expect(404);
    await acceptManualQuote(shopA.storeSlug, cookies, token).expect(404);

    const retried = await createOrder(shopA.storeSlug, cookies).expect(200);
    expect(retried.body.data.order.id).toBe(orderId);
    await expect(db.order.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(1);
    await expect(db.stockReservation.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(
      1,
    );
    await expect(
      db.inventoryMovement.count({
        where: { tenantId: shopA.tenantId, type: { in: ['RESERVE', 'RELEASE'] } },
      }),
    ).resolves.toBe(1);
    const consumedAgain = await db.manualShippingQuote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    expect(consumedAgain.status).toBe('CONSUMED');
  });

  it('aísla la cotización por sesión y tenant, rota el enlace e invalida sin permitir reutilización', async () => {
    const db = getPrisma()!;
    const customerA = await prepareZ4Checkout(shopA);
    const customerB = await prepareZ4Checkout(shopA);
    const requestA = await requestManualQuote(shopA.storeSlug, customerA.cookies).expect(201);
    const requestB = await requestManualQuote(shopA.storeSlug, customerB.cookies).expect(201);
    const quoteAId = requestA.body.data.quote.id as string;
    const quoteBId = requestB.body.data.quote.id as string;
    expect(quoteAId).not.toBe(quoteBId);

    const quoted = await quoteFromAdmin(shopA, quoteAId);
    const originalToken = tokenFromQuoteUrl(quoted.quoteUrl);

    await resolveManualQuote(shopA.storeSlug, customerB.cookies, originalToken).expect(404);
    await acceptManualQuote(shopA.storeSlug, customerB.cookies, originalToken).expect(404);

    const crossTenant = await request(app)
      .get(`${adminQuoteBase(shopB)}/${quoteAId}`)
      .set(authedHeaders(shopB.cookies, true))
      .expect(404);
    expect(crossTenant.body.error.code).toBe('NOT_FOUND');
    await request(app)
      .put(`${adminQuoteBase(shopB)}/${quoteAId}`)
      .set(authedHeaders(shopB.cookies, true))
      .send({
        amount: '1.00',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      })
      .expect(404);

    const rotated = await request(app)
      .post(`${adminQuoteBase(shopA)}/${quoteAId}/link`)
      .set(authedHeaders(shopA.cookies, true))
      .send({})
      .expect(200);
    const rotatedToken = tokenFromQuoteUrl(rotated.body.data.quoteUrl as string);
    expect(rotatedToken).not.toBe(originalToken);
    await resolveManualQuote(shopA.storeSlug, customerA.cookies, originalToken).expect(404);
    await resolveManualQuote(shopA.storeSlug, customerA.cookies, rotatedToken).expect(200);

    const invalidated = await request(app)
      .post(`${adminQuoteBase(shopA)}/${quoteAId}/invalidate`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ reason: 'El cliente cambió de decisión' })
      .expect(200);
    expect(invalidated.body.data.quote).toMatchObject({
      id: quoteAId,
      status: 'INVALIDATED',
    });
    expect(invalidated.body.data.quote).not.toHaveProperty('tokenHash');
    await resolveManualQuote(shopA.storeSlug, customerA.cookies, rotatedToken).expect(404);
    await acceptManualQuote(shopA.storeSlug, customerA.cookies, rotatedToken).expect(404);

    const stored = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteAId } });
    expect(stored.status).toBe('INVALIDATED');
    expect(stored.tokenHash).toBeNull();
    expect(stored.invalidatedAt).not.toBeNull();
    const actions = await db.auditLog.findMany({
      where: { tenantId: shopA.tenantId, entityId: quoteAId },
      select: { action: true },
    });
    expect(actions.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'shipping.manual_quote.quoted',
        'shipping.manual_quote.link_rotated',
        'shipping.manual_quote.invalidated',
      ]),
    );

    // La cotización de B sigue viva e independiente.
    const storedB = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteBId } });
    expect(storedB.status).toBe('REQUESTED');
  });

  it('expira la cotización vencida al resolverla y audita el vencimiento', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);
    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);

    await db.manualShippingQuote.update({
      where: { id: quoteId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const expired = await resolveManualQuote(shopA.storeSlug, cookies, token).expect(410);
    expect(expired.body.error.code).toBe('MANUAL_QUOTE_EXPIRED');
    const stored = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(stored.status).toBe('EXPIRED');
    expect(stored.tokenHash).toBeNull();
    expect(stored.expiredAt).not.toBeNull();
    await expect(
      db.auditLog.count({
        where: {
          tenantId: shopA.tenantId,
          entityId: quoteId,
          action: 'shipping.manual_quote.expired',
        },
      }),
    ).resolves.toBe(1);

    const detail = await request(app)
      .get(`${adminQuoteBase(shopA)}/${quoteId}`)
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(detail.body.data.quote.status).toBe('EXPIRED');
    await acceptManualQuote(shopA.storeSlug, cookies, token).expect(404);
  });

  it('invalida la cotización viva si cambia la dirección y permite pedir una nueva', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);
    const first = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const firstId = first.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, firstId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);

    await advance(shopA.storeSlug, cookies, 'ADDRESS', {
      fulfillment: 'delivery',
      ...LOMA_VERDE,
      street: 'Calle 11',
      number: '745',
    }).expect(200);

    const storedFirst = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: firstId } });
    expect(storedFirst.status).toBe('INVALIDATED');
    expect(storedFirst.tokenHash).toBeNull();
    await resolveManualQuote(shopA.storeSlug, cookies, token).expect(404);
    await expect(
      db.auditLog.count({
        where: {
          tenantId: shopA.tenantId,
          entityId: firstId,
          action: 'shipping.manual_quote.invalidated',
        },
      }),
    ).resolves.toBeGreaterThanOrEqual(1);

    const second = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    expect(second.body.data.quote.id).not.toBe(firstId);
    expect(second.body.data.quote.status).toBe('REQUESTED');
  });

  it('serializa solicitudes concurrentes en una única cotización viva por checkout', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);

    const responses = await Promise.all([
      requestManualQuote(shopA.storeSlug, cookies),
      requestManualQuote(shopA.storeSlug, cookies),
      requestManualQuote(shopA.storeSlug, cookies),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(201);
    }
    const ids = new Set(responses.map((response) => response.body.data.quote.id as string));
    expect(ids.size).toBe(1);
    const quoteId = [...ids][0] as string;

    const rows = await db.manualShippingQuote.findMany({
      where: { tenantId: shopA.tenantId, storeId: shopA.storeId },
      select: { id: true, status: true, checkoutId: true },
    });
    const active = rows.filter((row) => ['REQUESTED', 'QUOTED', 'ACCEPTED'].includes(row.status));
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: quoteId, status: 'REQUESTED' });
    await expect(
      db.auditLog.count({
        where: {
          tenantId: shopA.tenantId,
          entityId: quoteId,
          action: 'shipping.manual_quote.requested',
        },
      }),
    ).resolves.toBe(1);
  });

  it('rechaza solicitudes fuera de Zona 4 y roles sin permiso administrativo', async () => {
    const db = getPrisma()!;
    const { variantId } = await setupProduct(shopA);
    const cookies = await startCheckout(shopA.storeSlug, variantId);
    await advance(shopA.storeSlug, cookies, 'ADDRESS', {
      fulfillment: 'delivery',
      ...LANUS,
    }).expect(200);

    const notRequired = await requestManualQuote(shopA.storeSlug, cookies).expect(422);
    expect(notRequired.body.error.code).toBe('MANUAL_QUOTE_NOT_REQUIRED');
    await expect(
      db.manualShippingQuote.count({ where: { tenantId: shopA.tenantId } }),
    ).resolves.toBe(0);

    const staffEmail = uniqueEmail('cotiza-staff');
    await registerCookies(staffEmail);
    const staffLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(200);
    const staffCookies = parseCookies(staffLogin);
    await request(app)
      .post(`/api/v1/tenants/${shopA.tenantId}/memberships`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);

    const listForbidden = await request(app)
      .get(adminQuoteBase(shopA))
      .set(authedHeaders(staffCookies))
      .expect(403);
    expect(listForbidden.body.error.code).toBe('FORBIDDEN');
    const quoteForbidden = await request(app)
      .put(`${adminQuoteBase(shopA)}/quote-inexistente`)
      .set(authedHeaders(staffCookies, true))
      .send({
        amount: '25000.00',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      })
      .expect(403);
    expect(quoteForbidden.body.error.code).toBe('FORBIDDEN');
    await request(app).get(adminQuoteBase(shopA)).expect(401);
  });

  it('rechaza importes inválidos y vencimientos pasados sin persistir cotización', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);
    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    for (const amount of ['0', '0.00', '-10', 'abc', '10.999']) {
      const invalid = await request(app)
        .put(`${adminQuoteBase(shopA)}/${quoteId}`)
        .set(authedHeaders(shopA.cookies, true))
        .send({ amount, expiresAt })
        .expect(400);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }
    const past = await request(app)
      .put(`${adminQuoteBase(shopA)}/${quoteId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ amount: '25000.00', expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .expect(422);
    expect(past.body.error.code).toBe('MANUAL_QUOTE_EXPIRY_INVALID');

    const stored = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(stored).toMatchObject({ status: 'REQUESTED', amount: null, tokenHash: null });
  });

  it('serializa dos aceptaciones simultáneas y audita una sola aceptación', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);
    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);

    const [first, second] = await Promise.all([
      acceptManualQuote(shopA.storeSlug, cookies, token),
      acceptManualQuote(shopA.storeSlug, cookies, token),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.data.quote.status).toBe('ACCEPTED');
    expect(second.body.data.quote.status).toBe('ACCEPTED');
    expect(second.body.data.quote.acceptedAt).toBe(first.body.data.quote.acceptedAt);
    await expect(
      db.auditLog.count({
        where: {
          tenantId: shopA.tenantId,
          entityId: quoteId,
          action: 'shipping.manual_quote.accepted',
        },
      }),
    ).resolves.toBe(1);
  });

  it('rechaza actualizar una cotización ya aceptada y conserva el precio aceptado', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);
    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await acceptManualQuote(shopA.storeSlug, cookies, token).expect(200);

    const conflict = await request(app)
      .put(`${adminQuoteBase(shopA)}/${quoteId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        amount: '30000.00',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      })
      .expect(409);
    expect(conflict.body.error.code).toBe('MANUAL_QUOTE_NOT_EDITABLE');
    const stored = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(stored.status).toBe('ACCEPTED');
    expect(stored.amount?.toFixed(2)).toBe('25000.50');
  });

  it('revierte el consumo si falla la compra y conserva la cotización aceptada', async () => {
    const db = getPrisma()!;
    const { cookies, variantId } = await prepareZ4Checkout(shopA);
    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await resolveManualQuote(shopA.storeSlug, cookies, token).expect(200);
    await acceptManualQuote(shopA.storeSlug, cookies, token).expect(200);
    await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(200);
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
    await advance(shopA.storeSlug, cookies, 'REVIEW', {}).expect(200);

    await db.productVariant.update({ where: { id: variantId }, data: { stock: 0 } });
    const failed = await createOrder(shopA.storeSlug, cookies).expect(422);
    expect(failed.body.error.code).toBe('CART_INVALID');
    await expect(db.order.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(0);
    await expect(db.stockReservation.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(
      0,
    );
    await expect(
      db.inventoryMovement.count({
        where: { variantId, type: { in: ['RESERVE', 'RELEASE'] } },
      }),
    ).resolves.toBe(0);
    const stillAccepted = await db.manualShippingQuote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    expect(stillAccepted).toMatchObject({ status: 'ACCEPTED', orderId: null });
    expect(stillAccepted.consumedAt).toBeNull();
    expect(stillAccepted.tokenHash).toBe(hashToken(token));
    await expect(
      db.auditLog.count({
        where: {
          tenantId: shopA.tenantId,
          entityId: quoteId,
          action: 'shipping.manual_quote.consumed',
        },
      }),
    ).resolves.toBe(0);

    await db.productVariant.update({ where: { id: variantId }, data: { stock: 6 } });
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const consumed = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(consumed).toMatchObject({ status: 'CONSUMED', orderId });
  });

  it('serializa dos compras simultáneas y una única cotización consume un solo pedido', async () => {
    const db = getPrisma()!;
    const { cookies } = await prepareZ4Checkout(shopA);
    const requested = await requestManualQuote(shopA.storeSlug, cookies).expect(201);
    const quoteId = requested.body.data.quote.id as string;
    const quoted = await quoteFromAdmin(shopA, quoteId);
    const token = tokenFromQuoteUrl(quoted.quoteUrl);
    await resolveManualQuote(shopA.storeSlug, cookies, token).expect(200);
    await acceptManualQuote(shopA.storeSlug, cookies, token).expect(200);
    await advance(shopA.storeSlug, cookies, 'SHIPPING', {
      method: 'standard_shipping',
    }).expect(200);
    await advance(shopA.storeSlug, cookies, 'PAYMENT', { method: 'cash' }).expect(200);
    await advance(shopA.storeSlug, cookies, 'REVIEW', {}).expect(200);

    const responses = await Promise.all([
      createOrder(shopA.storeSlug, cookies),
      createOrder(shopA.storeSlug, cookies),
    ]);
    for (const response of responses) {
      expect([200, 201]).toContain(response.status);
    }
    const ids = new Set(responses.map((response) => response.body.data.order.id as string));
    expect(ids.size).toBe(1);
    const orderId = [...ids][0] as string;
    await expect(db.order.count({ where: { tenantId: shopA.tenantId } })).resolves.toBe(1);
    await expect(db.stockReservation.count({ where: { orderId } })).resolves.toBe(1);
    await expect(
      db.inventoryMovement.count({
        where: { tenantId: shopA.tenantId, type: { in: ['RESERVE', 'RELEASE'] } },
      }),
    ).resolves.toBe(1);
    const consumed = await db.manualShippingQuote.findUniqueOrThrow({ where: { id: quoteId } });
    expect(consumed).toMatchObject({ status: 'CONSUMED', orderId });
    await expect(
      db.auditLog.count({
        where: {
          tenantId: shopA.tenantId,
          entityId: quoteId,
          action: 'shipping.manual_quote.consumed',
        },
      }),
    ).resolves.toBe(1);
  });
});
