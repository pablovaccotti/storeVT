import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import { createAdminOrderRepository } from '../src/modules/admin-orders/repository.js';
import { cancelAdminOrder } from '../src/modules/admin-orders/service.js';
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

let app = createApp();
const PASSWORD = 'contrasena-segura-123';

interface Fixture {
  cookies: Record<string, string>;
  tenantId: string;
  storeSlug: string;
  ownerEmail: string;
}

async function setupStore(
  ownerEmail: string,
  tenantSlug: string,
  storeSlug: string,
): Promise<Fixture> {
  const registered = await request(app)
    .post('/api/v1/auth/register')
    .send({ email: ownerEmail, password: PASSWORD })
    .expect(201);
  const cookies = parseCookies(registered);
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
  return { cookies, tenantId, storeSlug, ownerEmail };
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
      slug: `cafetera-admin-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Roja 1L',
          sku: `CF-ADMIN-${tag}`,
          price: '120000.00',
          stock: 6,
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

async function startReviewSession(
  storeSlug: string,
  variantId: string,
  quantity = 1,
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
    ['ADDRESS', { fulfillment: 'pickup' }],
    ['SHIPPING', { method: 'pickup' }],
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

async function addMember(
  fixture: Fixture,
  role: 'ADMIN' | 'STAFF',
): Promise<Record<string, string>> {
  const email = uniqueEmail(role.toLowerCase());
  await request(app).post('/api/v1/auth/register').send({ email, password: PASSWORD }).expect(201);
  await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/memberships`)
    .set(authedHeaders(fixture.cookies, true))
    .send({ email, role })
    .expect(201);
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);
  return parseCookies(login);
}

function createOrder(storeSlug: string, cookies: Record<string, string>) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/order`)
    .set(bothHeader(cookies))
    .send({});
}

function ordersPath(fixture: Fixture): string {
  return `/api/v1/tenants/${fixture.tenantId}/orders`;
}

function orderAction(
  fixture: Fixture,
  orderId: string,
  action: string,
  body: Record<string, unknown> = {},
) {
  return request(app)
    .post(`${ordersPath(fixture)}/${orderId}/${action}`)
    .set(authedHeaders(fixture.cookies, true))
    .send(body);
}

let shopA: Fixture;
let shopB: Fixture;
let staffCookies: Record<string, string>;
let adminCookies: Record<string, string>;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('adm-or-a'), 'adm-or-a', 'adm-or-tienda-a');
  shopB = await setupStore(uniqueEmail('adm-or-b'), 'adm-or-b', 'adm-or-tienda-b');
  staffCookies = await addMember(shopA, 'STAFF');
  adminCookies = await addMember(shopA, 'ADMIN');
});

beforeEach(async () => {
  // Cada test estrena app y, con ella, su propio store del rate-limit global.
  app = createApp();
  await cleanCatalogTables();
  const db = getPrisma();
  if (db) {
    await db.tenant.updateMany({
      where: { id: { in: await testTenantIds() } },
      data: { orderSequence: 0 },
    });
  }
});

describe('admin de pedidos', () => {
  it('lista los pedidos del tenant con contacto, tienda y cantidad de ítems', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const res = await request(app)
      .get(ordersPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);

    expect(res.body.data).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(res.body.data.items[0]).toMatchObject({
      id: orderId,
      number: 1,
      status: 'PENDING',
      paymentStatus: 'PENDING',
      total: '240000.00',
      itemCount: 1,
      contact: { name: 'Ana Gómez', email: 'ana@mail.com', phone: '+5491100000011' },
      fulfillment: 'pickup',
      store: { slug: shopA.storeSlug },
    });
  });

  it('filtra por estado, pago y número sin salir del tenant', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    await createOrder(shopA.storeSlug, cookies).expect(201);

    const pending = await request(app)
      .get(`${ordersPath(shopA)}?status=PENDING&paymentStatus=PENDING&number=1`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(pending.body.data.total).toBe(1);

    const cancelled = await request(app)
      .get(`${ordersPath(shopA)}?status=CANCELLED`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(cancelled.body.data.total).toBe(0);

    const missing = await request(app)
      .get(`${ordersPath(shopA)}?number=999`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(missing.body.data.total).toBe(0);
  });

  it('filtra por cliente y período, y rechaza un rango invertido', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    await createOrder(shopA.storeSlug, cookies).expect(201);

    const byName = await request(app)
      .get(`${ordersPath(shopA)}?search=ana`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(byName.body.data.total).toBe(1);

    const byEmail = await request(app)
      .get(`${ordersPath(shopA)}?search=${encodeURIComponent('ana@mail.com')}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(byEmail.body.data.total).toBe(1);

    const withoutMatch = await request(app)
      .get(`${ordersPath(shopA)}?search=inesistente`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(withoutMatch.body.data.total).toBe(0);

    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();
    const inRange = await request(app)
      .get(`${ordersPath(shopA)}?${new URLSearchParams({ from, to }).toString()}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(inRange.body.data.total).toBe(1);

    const past = new Date(Date.now() - 7_200_000).toISOString();
    const pastRange = await request(app)
      .get(`${ordersPath(shopA)}?${new URLSearchParams({ to: past }).toString()}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(pastRange.body.data.total).toBe(0);

    await request(app)
      .get(`${ordersPath(shopA)}?${new URLSearchParams({ from: to, to: from }).toString()}`)
      .set(authedHeaders(shopA.cookies))
      .expect(400);
  });

  it('exporta CSV con los filtros, sin cachear y con alcance por tenant', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    await createOrder(shopA.storeSlug, cookies).expect(201);

    const res = await request(app)
      .get(`${ordersPath(shopA)}/export?search=ana`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);

    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toContain('attachment; filename="pedidos-');
    expect(res.headers['x-export-rows']).toBe('1');
    expect(res.headers['x-export-truncated']).toBe('false');
    expect(res.text).toContain('order_number,created_at,status');
    expect(res.text).toContain('Ana Gómez');
    expect(res.text).toContain('ana@mail.com');

    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos');
    }
    const audit = await db.auditLog.findFirst({
      where: { tenantId: shopA.tenantId, action: 'order.exported' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({
      rows: 1,
      truncated: false,
      filters: { search: true },
    });
    // La auditoría no debe guardar el texto buscado (posible email o teléfono).
    expect(JSON.stringify(audit?.metadata)).not.toContain('ana');

    const auditRes = await request(app)
      .get(`/api/v1/tenants/${shopA.tenantId}/audit?action=order.exported`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(auditRes.headers['cache-control']).toBe('no-store');
    expect(auditRes.body.data.total).toBe(1);
    expect(auditRes.body.data.items[0]).toMatchObject({
      action: 'order.exported',
      actor: { email: shopA.ownerEmail },
    });
    expect(JSON.stringify(auditRes.body.data.items)).not.toContain('ana@mail.com');

    const other = await request(app)
      .get(`${ordersPath(shopB)}/export`)
      .set(authedHeaders(shopB.cookies))
      .expect(200);
    expect(other.headers['x-export-rows']).toBe('0');
    expect(other.text).not.toContain('Ana Gómez');
  });

  it('reserva la auditoría a OWNER/ADMIN y al tenant propio', async () => {
    const staff = await addMember(shopA, 'STAFF');

    await request(app)
      .get(`/api/v1/tenants/${shopA.tenantId}/audit`)
      .set(authedHeaders(staff))
      .expect(403);

    // Ni siquiera es miembro del otro comercio: 404 sin revelar su existencia.
    await request(app)
      .get(`/api/v1/tenants/${shopB.tenantId}/audit`)
      .set(authedHeaders(staff))
      .expect(404);
  });

  it('devuelve el detalle con ítems, eventos y reserva', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const res = await request(app)
      .get(`${ordersPath(shopA)}/${orderId}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);

    expect(res.body.data.order).toMatchObject({
      id: orderId,
      number: 1,
      status: 'PENDING',
      paymentStatus: 'PENDING',
      fulfillment: 'pickup',
      total: '240000.00',
    });
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      variantId,
      productName: 'Cafetera Eléctrica',
      quantity: 2,
      lineTotal: '240000.00',
    });
    expect(res.body.data.events).toEqual(
      expect.arrayContaining([expect.objectContaining({ action: 'order.created' })]),
    );
    expect(res.body.data.reservation).toMatchObject({ status: 'ACTIVE', isActive: true });
  });

  it('devuelve el resumen agregado del tenant y los últimos pedidos', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const res = await request(app)
      .get(`${ordersPath(shopA)}/summary`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);

    expect(res.body.data.counts).toMatchObject({
      total: 1,
      pending: 1,
      confirmed: 0,
      cancelled: 0,
    });
    expect(res.body.data.payments).toMatchObject({ total: 1, pending: 1, approved: 0 });
    expect(res.body.data.latest[0]).toMatchObject({
      id: orderId,
      number: 1,
      status: 'PENDING',
      total: '240000.00',
    });

    const foreign = await request(app)
      .get(`${ordersPath(shopB)}/summary`)
      .set(authedHeaders(shopB.cookies))
      .expect(200);
    expect(foreign.body.data.counts.total).toBe(0);
  });

  it('no expone pedidos de otro tenant y exige sesión', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const foreignList = await request(app)
      .get(ordersPath(shopB))
      .set(authedHeaders(shopB.cookies))
      .expect(200);
    expect(foreignList.body.data.total).toBe(0);

    await request(app)
      .get(`${ordersPath(shopB)}/${orderId}`)
      .set(authedHeaders(shopB.cookies))
      .expect(404);

    await request(app).get(ordersPath(shopA)).expect(401);
  });
});

function testDb() {
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de pruebas');
  }
  return db;
}

describe('acciones administrativas de pedidos', () => {
  it('cancela un pedido pendiente, libera la reserva y no libera dos veces', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const db = testDb();

    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(4);

    const cancelled = await orderAction(shopA, orderId, 'cancel', {
      reason: 'Pago no recibido',
    }).expect(200);
    expect(cancelled.body.data.order).toMatchObject({ status: 'CANCELLED' });
    expect(cancelled.body.data.reservation).toMatchObject({ status: 'RELEASED', isActive: false });
    expect(cancelled.body.data.actions).toMatchObject({
      canCancel: false,
      canConfirmTransfer: false,
      statusTransitions: [],
    });

    const second = await orderAction(shopA, orderId, 'cancel', {
      reason: 'Pago no recibido',
    }).expect(422);
    expect(second.body.error.code).toBe('ORDER_NOT_CANCELLABLE');

    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(6);
    expect(
      await db.inventoryMovement.count({
        where: { reference: `order:${orderId}`, type: 'RELEASE' },
      }),
    ).toBe(1);
    expect(await db.stockReservation.count({ where: { orderId, status: 'RELEASED' } })).toBe(1);

    const detail = await request(app)
      .get(`${ordersPath(shopA)}/${orderId}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(detail.body.data.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'order.cancelled',
          metadata: expect.objectContaining({
            source: 'admin',
            actorUserId: expect.any(String),
            reason: 'Pago no recibido',
          }),
        }),
      ]),
    );
  });

  it('avanza estados solo al siguiente y registra cada cambio', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const confirmed = await orderAction(shopA, orderId, 'status', {
      status: 'CONFIRMED',
    }).expect(200);
    expect(confirmed.body.data.order).toMatchObject({
      status: 'CONFIRMED',
      paymentStatus: 'PENDING',
    });
    await orderAction(shopA, orderId, 'status', { status: 'PREPARING' }).expect(200);

    const skipped = await orderAction(shopA, orderId, 'status', { status: 'DELIVERED' }).expect(
      422,
    );
    expect(skipped.body.error.code).toBe('ORDER_TRANSITION_INVALID');

    const back = await orderAction(shopA, orderId, 'status', { status: 'CONFIRMED' }).expect(422);
    expect(back.body.error.code).toBe('ORDER_TRANSITION_INVALID');

    const shipmentPath = `${ordersPath(shopA)}/${orderId}/shipment`;
    await request(app)
      .put(shipmentPath)
      .set(authedHeaders(shopA.cookies, true))
      .send({ description: 'Preparar retiro antes de la entrega' })
      .expect(200);
    // El retiro no pasa por SHIPPED: se entrega directamente desde listo.
    const shippedRejected = await orderAction(shopA, orderId, 'status', {
      status: 'SHIPPED',
    }).expect(422);
    expect(shippedRejected.body.error.code).toBe('ORDER_TRANSITION_INVALID');
    await request(app)
      .post(`${shipmentPath}/events`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ status: 'READY_TO_DISPATCH' })
      .expect(200);
    const delivered = await orderAction(shopA, orderId, 'status', {
      status: 'DELIVERED',
    }).expect(200);
    expect(delivered.body.data.order.status).toBe('DELIVERED');
    expect(delivered.body.data.actions.statusTransitions).toEqual([]);
    expect(delivered.body.data.shipment).toMatchObject({ status: 'DELIVERED' });

    const db = testDb();
    expect(await db.orderEvent.count({ where: { orderId, action: 'order.status_changed' } })).toBe(
      3,
    );
    expect(await db.stockReservation.count({ where: { orderId, status: 'CONSUMED' } })).toBe(1);
  });

  it('registra el cobro en efectivo tras confirmar y no lo duplica', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const early = await orderAction(shopA, orderId, 'payment/cash/collect').expect(422);
    expect(early.body.error.code).toBe('PAYMENT_NOT_COLLECTABLE');

    await orderAction(shopA, orderId, 'status', { status: 'CONFIRMED' }).expect(200);
    const collected = await orderAction(shopA, orderId, 'payment/cash/collect').expect(200);
    expect(collected.body.data.order).toMatchObject({
      status: 'CONFIRMED',
      paymentStatus: 'APPROVED',
      paymentMethod: 'cash',
    });
    expect(collected.body.data.actions).toMatchObject({
      canCollectCash: false,
      statusTransitions: ['PREPARING'],
    });

    const duplicate = await orderAction(shopA, orderId, 'payment/cash/collect').expect(422);
    expect(duplicate.body.error.code).toBe('PAYMENT_NOT_COLLECTABLE');

    const db = testDb();
    expect(
      await db.orderEvent.count({ where: { orderId, action: 'payment.cash_collected' } }),
    ).toBe(1);
    expect(
      await db.orderEvent.findFirstOrThrow({
        where: { orderId, action: 'payment.cash_collected' },
      }),
    ).toMatchObject({
      metadata: expect.objectContaining({
        source: 'admin',
        previousPaymentStatus: 'PENDING',
        paymentStatus: 'APPROVED',
      }),
    });
    expect(await db.stockReservation.count({ where: { orderId, status: 'CONSUMED' } })).toBe(1);
  });

  it('confirma una transferencia una sola vez y confirma el pedido', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1, 'transfer');
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const beforePayment = await orderAction(shopA, orderId, 'status', {
      status: 'CONFIRMED',
    }).expect(422);
    expect(beforePayment.body.error.code).toBe('PAYMENT_REQUIRED');

    const confirmed = await orderAction(shopA, orderId, 'payment/transfer/confirm').expect(200);
    expect(confirmed.body.data.order).toMatchObject({
      status: 'CONFIRMED',
      paymentStatus: 'APPROVED',
    });
    expect(confirmed.body.data.actions.statusTransitions).toEqual(['PREPARING']);

    const duplicate = await orderAction(shopA, orderId, 'payment/transfer/confirm').expect(422);
    expect(duplicate.body.error.code).toBe('PAYMENT_NOT_CONFIRMABLE');

    const db = testDb();
    expect(
      await db.orderEvent.count({ where: { orderId, action: 'payment.transfer_confirmed' } }),
    ).toBe(1);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(5);
    expect(await db.stockReservation.count({ where: { orderId, status: 'CONSUMED' } })).toBe(1);
  });

  it('rechaza una transferencia con motivo y permite cancelar después', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2, 'transfer');
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    const missingReason = await orderAction(shopA, orderId, 'payment/transfer/reject').expect(400);
    expect(missingReason.body.error.code).toBe('VALIDATION_ERROR');

    const rejected = await orderAction(shopA, orderId, 'payment/transfer/reject', {
      reason: 'Comprobante inválido',
    }).expect(200);
    expect(rejected.body.data.order).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'REJECTED',
    });
    expect(rejected.body.data.actions).toMatchObject({
      canCancel: true,
      canConfirmTransfer: false,
      canRejectTransfer: false,
      statusTransitions: [],
    });

    const duplicate = await orderAction(shopA, orderId, 'payment/transfer/reject', {
      reason: 'Comprobante inválido',
    }).expect(422);
    expect(duplicate.body.error.code).toBe('PAYMENT_NOT_REJECTABLE');

    const db = testDb();
    expect(
      await db.orderEvent.findFirstOrThrow({
        where: { orderId, action: 'payment.transfer_rejected' },
      }),
    ).toMatchObject({ metadata: expect.objectContaining({ reason: 'Comprobante inválido' }) });
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(4);

    await orderAction(shopA, orderId, 'cancel', { reason: 'Transferencia rechazada' }).expect(200);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(6);
  });

  it('no confirma por el endpoint genérico un pago no acreditado', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const db = testDb();

    await db.order.update({
      where: { id: orderId },
      data: { paymentMethod: 'mercadopago' },
    });

    const blocked = await orderAction(shopA, orderId, 'status', { status: 'CONFIRMED' }).expect(
      422,
    );
    expect(blocked.body.error.code).toBe('PAYMENT_REQUIRED');

    const detail = await request(app)
      .get(`${ordersPath(shopA)}/${orderId}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(detail.body.data.order).toMatchObject({
      paymentMethod: 'mercadopago',
      paymentStatus: 'PENDING',
    });
    expect(detail.body.data.actions.statusTransitions).toEqual([]);
    expect(await db.stockReservation.count({ where: { orderId, status: 'ACTIVE' } })).toBe(1);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(5);

    await db.order.update({ where: { id: orderId }, data: { paymentMethod: null } });
    await orderAction(shopA, orderId, 'status', { status: 'CONFIRMED' }).expect(422);
    expect(await db.stockReservation.count({ where: { orderId, status: 'ACTIVE' } })).toBe(1);
  });

  it('no confirma con efectivo si la reserva venció y libera el stock', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 2);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const db = testDb();

    await db.stockReservation.updateMany({
      where: { orderId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const blocked = await orderAction(shopA, orderId, 'status', { status: 'CONFIRMED' }).expect(
      409,
    );
    expect(blocked.body.error.code).toBe('ORDER_RESERVATION_EXPIRED');

    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: 'CANCELLED',
      paymentStatus: 'PENDING',
    });
    expect(await db.stockReservation.count({ where: { orderId, status: 'EXPIRED' } })).toBe(1);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(6);
    expect(await db.orderEvent.count({ where: { orderId, action: 'order.expired' } })).toBe(1);
    expect(
      await db.inventoryMovement.count({
        where: { reference: `order:${orderId}`, type: 'RELEASE' },
      }),
    ).toBe(1);
  });

  it('no confirma una transferencia con reserva vencida', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1, 'transfer');
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const db = testDb();

    await db.stockReservation.updateMany({
      where: { orderId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const blocked = await orderAction(shopA, orderId, 'payment/transfer/confirm').expect(409);
    expect(blocked.body.error.code).toBe('ORDER_RESERVATION_EXPIRED');

    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: 'CANCELLED',
      paymentStatus: 'PENDING',
    });
    expect(await db.stockReservation.count({ where: { orderId, status: 'EXPIRED' } })).toBe(1);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(6);
  });

  it('no confirma un pedido sin reservas activas', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const db = testDb();

    await db.stockReservation.updateMany({
      where: { orderId },
      data: { status: 'RELEASED' },
    });

    const blocked = await orderAction(shopA, orderId, 'status', { status: 'CONFIRMED' }).expect(
      422,
    );
    expect(blocked.body.error.code).toBe('RESERVATION_REQUIRED');
    expect(await db.order.findUniqueOrThrow({ where: { id: orderId } })).toMatchObject({
      status: 'PENDING',
      paymentStatus: 'PENDING',
    });
    expect(await db.stockReservation.count({ where: { orderId, status: 'CONSUMED' } })).toBe(0);
  });

  it('STAFF lee pero no muta; ADMIN puede cancelar', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    await request(app)
      .get(`${ordersPath(shopA)}/${orderId}`)
      .set(authedHeaders(staffCookies))
      .expect(200);

    const forbidden = await request(app)
      .post(`${ordersPath(shopA)}/${orderId}/cancel`)
      .set(authedHeaders(staffCookies, true))
      .send({ reason: 'Intento de empleado' })
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    await request(app)
      .post(`${ordersPath(shopA)}/${orderId}/cancel`)
      .set(authedHeaders(adminCookies, true))
      .send({ reason: 'Cancelación autorizada' })
      .expect(200);
  });

  it('aísla mutaciones por tenant y exige sesión', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;

    await request(app)
      .post(`${ordersPath(shopB)}/${orderId}/cancel`)
      .set(authedHeaders(shopB.cookies, true))
      .send({ reason: 'Pedido ajeno' })
      .expect(404);

    await request(app)
      .post(`${ordersPath(shopA)}/${orderId}/cancel`)
      .send({ reason: 'Sin sesión' })
      .expect(401);

    await request(app)
      .post(`${ordersPath(shopA)}/inexistente/cancel`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ reason: 'No existe' })
      .expect(404);
  });
});

describe('gestión administrativa de envíos B7', () => {
  async function createPickupOrder(
    paymentMethod: 'cash' | 'transfer' = 'cash',
  ): Promise<{ orderId: string; number: number; cookies: Record<string, string> }> {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId, 1, paymentMethod);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    return {
      orderId: created.body.data.order.id as string,
      number: created.body.data.order.number as number,
      cookies,
    };
  }

  function shipmentPath(orderId: string): string {
    return `${ordersPath(shopA)}/${orderId}/shipment`;
  }

  function putShipment(
    orderId: string,
    cookies: Record<string, string>,
    body: Record<string, unknown>,
    csrf = true,
  ) {
    return request(app).put(shipmentPath(orderId)).set(authedHeaders(cookies, csrf)).send(body);
  }

  function postShipmentEvent(
    orderId: string,
    cookies: Record<string, string>,
    body: Record<string, unknown>,
    csrf = true,
  ) {
    return request(app)
      .post(`${shipmentPath(orderId)}/events`)
      .set(authedHeaders(cookies, csrf))
      .send(body);
  }

  it('rechaza despacho y entrega de un pedido pendiente sin pago confirmado', async () => {
    const { orderId } = await createPickupOrder();
    const blockedUpdate = await putShipment(orderId, shopA.cookies, {
      description: 'Intento sobre pedido pendiente',
    }).expect(422);
    expect(blockedUpdate.body.error.code).toBe('ORDER_NOT_SHIPPABLE');
    const blockedEvent = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'DELIVERED',
    }).expect(422);
    expect(blockedEvent.body.error.code).toBe('ORDER_NOT_SHIPPABLE');
  });

  it('habilita el envío de retiro recién cuando el pago fue confirmado', async () => {
    const { orderId } = await createPickupOrder('transfer');
    const blocked = await putShipment(orderId, shopA.cookies, {
      description: 'Transferencia aún sin acreditar',
    }).expect(422);
    expect(blocked.body.error.code).toBe('ORDER_NOT_SHIPPABLE');

    const confirmed = await orderAction(shopA, orderId, 'payment/transfer/confirm').expect(200);
    expect(confirmed.body.data.order).toMatchObject({
      status: 'CONFIRMED',
      paymentStatus: 'APPROVED',
    });
    const updated = await putShipment(orderId, shopA.cookies, {
      description: 'Pedido listo para retirar',
    }).expect(200);
    const shipment = updated.body.data.shipment ?? updated.body.data.order.shipment;
    expect(shipment).toMatchObject({
      method: 'pickup',
      status: 'PENDING_PREPARATION',
      carrierProvider: null,
      trackingCode: null,
      trackingUrl: null,
    });
    expect(shipment.allowedNextStatuses).not.toContain('DISPATCHED');

    await postShipmentEvent(orderId, shopA.cookies, { status: 'READY_TO_DISPATCH' }).expect(200);
    const delivered = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'DELIVERED',
      description: 'Entregado en mostrador',
    }).expect(200);
    expect(delivered.body.data.order).toMatchObject({
      status: 'DELIVERED',
      paymentStatus: 'APPROVED',
    });
    expect(delivered.body.data.shipment ?? delivered.body.data.order.shipment).toMatchObject({
      status: 'DELIVERED',
    });
  });

  it('mantiene flujo coherente de retiro: sin transportista y entrega directa desde listo', async () => {
    const { orderId } = await createPickupOrder();
    const confirmed = await orderAction(shopA, orderId, 'status', {
      status: 'CONFIRMED',
    }).expect(200);
    expect(confirmed.body.data.order).toMatchObject({
      status: 'CONFIRMED',
      paymentStatus: 'PENDING',
    });
    const initial = await request(app)
      .get(`${ordersPath(shopA)}/${orderId}`)
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(initial.body.data.order.shipment ?? initial.body.data.shipment).toBeNull();

    const updated = await putShipment(orderId, shopA.cookies, {
      estimatedDeliveryDate: '2026-12-30T12:00:00.000Z',
      description: 'Pedido listo para preparar',
    }).expect(200);
    const detail = updated.body.data;
    const shipment = detail.shipment ?? detail.order.shipment;
    expect(shipment).toMatchObject({
      status: 'PENDING_PREPARATION',
      isManual: true,
      method: 'pickup',
      trackingCode: null,
      carrierProvider: null,
      trackingUrl: null,
    });
    expect(shipment.events.length).toBeGreaterThanOrEqual(2);
    expect(shipment.allowedNextStatuses).toEqual(
      expect.arrayContaining(['PREPARING', 'READY_TO_DISPATCH', 'CANCELLED']),
    );
    expect(shipment.allowedNextStatuses).not.toContain('DISPATCHED');

    const insecure = await putShipment(orderId, shopA.cookies, {
      trackingUrl: 'javascript:alert(1)',
    }).expect(400);
    expect(insecure.body.error.code).toBe('VALIDATION_ERROR');

    const carrierRejected = await putShipment(orderId, shopA.cookies, {
      carrierProvider: 'andreani',
      trackingCode: 'AND-123',
    }).expect(422);
    expect(carrierRejected.body.error.code).toBe('SHIPMENT_CARRIER_NOT_ALLOWED');

    const ready = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'READY_TO_DISPATCH',
    }).expect(200);
    expect(ready.body.data.shipment ?? ready.body.data.order.shipment).toMatchObject({
      status: 'READY_TO_DISPATCH',
    });

    const dispatchRejected = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'DISPATCHED',
    }).expect(422);
    expect(dispatchRejected.body.error.code).toBe('SHIPMENT_TRANSITION_INVALID');

    const invalidTransition = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'PENDING_PREPARATION',
    }).expect(422);
    expect(invalidTransition.body.error.code).toBe('SHIPMENT_TRANSITION_INVALID');

    const forgedSource = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'DELIVERED',
      source: 'PROVIDER',
    }).expect(422);
    expect(forgedSource.body.error.code).toBe('SHIPMENT_SOURCE_INVALID');

    const noCsrf = await postShipmentEvent(
      orderId,
      shopA.cookies,
      { status: 'DELIVERED' },
      false,
    ).expect(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');

    const staffForbidden = await postShipmentEvent(orderId, staffCookies, {
      status: 'DELIVERED',
    }).expect(403);
    expect(staffForbidden.body.error.code).toBe('FORBIDDEN');

    const otherTenant = await request(app)
      .post(`${ordersPath(shopB)}/${orderId}/shipment/events`)
      .set(authedHeaders(shopB.cookies, true))
      .send({ status: 'DELIVERED' })
      .expect(404);
    expect(otherTenant.body.error.code).toBe('NOT_FOUND');

    const delivered = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'DELIVERED',
      description: 'Retirado en mostrador',
    }).expect(200);
    expect(delivered.body.data.order).toMatchObject({
      status: 'DELIVERED',
      paymentStatus: 'PENDING',
    });
    const deliveredShipment = delivered.body.data.shipment ?? delivered.body.data.order.shipment;
    expect(deliveredShipment).toMatchObject({ status: 'DELIVERED' });
    expect(deliveredShipment.deliveredAt).not.toBeNull();
    expect(deliveredShipment.allowedNextStatuses).toEqual([]);

    const terminal = await postShipmentEvent(orderId, shopA.cookies, {
      status: 'CANCELLED',
    }).expect(422);
    // Un pedido entregado vuelve inmutable su envío: ya no admite gestión.
    expect(terminal.body.error.code).toBe('ORDER_NOT_SHIPPABLE');
  });

  it('bloquea gestión de envío en pedidos cancelados', async () => {
    const { orderId } = await createPickupOrder();
    await orderAction(shopA, orderId, 'cancel', { reason: 'Cancelación previa' }).expect(200);
    const blocked = await putShipment(orderId, shopA.cookies, {
      trackingCode: 'NO-DEBE-GUARDARSE',
    }).expect(422);
    expect(blocked.body.error.code).toBe('ORDER_NOT_SHIPPABLE');
  });

  it('no libera stock al vencer la reserva ni cancela si un envío inconsistente ya fue despachado', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const number = created.body.data.order.number as number;
    const db = testDb();
    const order = await db.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { storeId: true },
    });
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(5);

    // Simula un dato histórico contradictorio: pedido PENDING con envío ya despachado.
    await db.shipment.create({
      data: {
        tenantId: shopA.tenantId,
        storeId: order.storeId,
        orderId,
        method: 'pickup',
        status: 'DISPATCHED',
        isManual: true,
      },
    });
    await db.stockReservation.updateMany({
      where: { orderId, status: 'ACTIVE' },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const [publicView, expiryView, ownerCancel, adminCancel, shipmentUpdate, shipmentEvent] =
      await Promise.all([
        request(app)
          .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`)
          .set(bothHeader(cookies)),
        request(app)
          .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`)
          .set(bothHeader(cookies)),
        request(app)
          .post(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}/cancel`)
          .set(bothHeader(cookies))
          .send({}),
        orderAction(shopA, orderId, 'cancel', { reason: 'Cancelación ordinaria' }),
        putShipment(orderId, shopA.cookies, { description: 'Intento de actualización' }),
        postShipmentEvent(orderId, shopA.cookies, { status: 'DELIVERED' }),
      ]);

    for (const view of [publicView, expiryView]) {
      expect(view.status).toBe(200);
      expect(view.body.data.order).toMatchObject({ status: 'PENDING', paymentStatus: 'PENDING' });
      expect(view.body.data.shipment).toBeNull();
    }
    expect(ownerCancel.status).toBe(422);
    expect(ownerCancel.body.error.code).toBe('ORDER_NOT_CANCELLABLE');
    expect(adminCancel.status).toBe(422);
    expect(adminCancel.body.error.code).toBe('ORDER_NOT_CANCELLABLE');
    expect(shipmentUpdate.status).toBe(422);
    expect(shipmentUpdate.body.error.code).toBe('ORDER_NOT_SHIPPABLE');
    expect(shipmentEvent.status).toBe(422);
    expect(shipmentEvent.body.error.code).toBe('ORDER_NOT_SHIPPABLE');

    expect(
      await db.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { status: true, paymentStatus: true },
      }),
    ).toEqual({ status: 'PENDING', paymentStatus: 'PENDING' });
    const reservations = await db.stockReservation.findMany({
      where: { orderId },
      select: { status: true },
    });
    expect(reservations).toEqual([{ status: 'ACTIVE' }]);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(5);
    expect(
      await db.inventoryMovement.count({
        where: { reference: `order:${orderId}`, type: 'RELEASE' },
      }),
    ).toBe(0);
    expect(await db.orderEvent.count({ where: { orderId, action: 'order.cancelled' } })).toBe(0);
  });

  it('revierte la cancelación administrativa completa si falla la auditoría', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, variantId);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const orderId = created.body.data.order.id as string;
    const db = testDb();
    const base = createAdminOrderRepository(db);
    const failing = {
      ...base,
      createEvent: vi.fn().mockRejectedValue(new Error('fallo de auditoría')),
    };

    await expect(
      cancelAdminOrder(failing, shopA.tenantId, orderId, 'u-test', {
        reason: 'Falla forzada para verificar rollback',
      }),
    ).rejects.toThrow('fallo de auditoría');

    expect(
      await db.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { status: true, paymentStatus: true },
      }),
    ).toEqual({ status: 'PENDING', paymentStatus: 'PENDING' });
    const reservations = await db.stockReservation.findMany({
      where: { orderId },
      select: { status: true },
    });
    expect(reservations).toEqual([{ status: 'ACTIVE' }]);
    expect((await db.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(5);
    expect(
      await db.inventoryMovement.count({
        where: { reference: `order:${orderId}`, type: 'RELEASE' },
      }),
    ).toBe(0);
    expect(await db.orderEvent.count({ where: { orderId, action: 'order.cancelled' } })).toBe(0);
  });
});
