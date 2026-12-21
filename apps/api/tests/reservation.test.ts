import { Client } from 'pg';
import type { Response } from 'superagent';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  cancelCheckout,
  checkoutDeps,
  ownerForGuestToken,
} from '../src/modules/storefront/checkout-service.js';
import { reservationTtlMs } from '../src/modules/storefront/order-service.js';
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
  productOverrides: Record<string, unknown> = {},
): Promise<{ variantId: string; productId: string }> {
  variantCounter += 1;
  const tag = `${Date.now()}-${variantCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Pava Eléctrica',
      slug: `pava-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Acero 1.8L',
          sku: `PV-${tag}`,
          price: '75000.00',
          stock: 6,
          ...variantOverrides,
        },
      ],
      ...productOverrides,
    })
    .expect(201);
  const product = res.body.data.product as { id: string; variants: Array<{ id: string }> };
  return { variantId: product.variants[0]!.id, productId: product.id };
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

const CONTACT = { name: 'Luis Díaz', email: 'luis@mail.com', phone: '+5491100000022' };

async function addLine(
  storeSlug: string,
  cookies: Record<string, string>,
  variantId: string,
  quantity: number,
): Promise<Record<string, string>> {
  const res = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/cart/items`)
    .set(bothHeader(cookies))
    .send({ variantId, quantity })
    .expect(200);
  return { ...cookies, ...parseCookies(res) };
}

async function startReviewSession(
  storeSlug: string,
  lines: Array<{ variantId: string; quantity: number }>,
  paymentMethod = 'cash',
): Promise<Record<string, string>> {
  let cookies: Record<string, string> = {};
  for (const line of lines) {
    cookies = await addLine(storeSlug, cookies, line.variantId, line.quantity);
  }
  const coRes = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout`)
    .set(bothHeader(cookies))
    .expect(201);
  cookies = { ...cookies, ...parseCookies(coRes) };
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

function createOrder(storeSlug: string, cookies: Record<string, string>) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/checkout/order`)
    .set(bothHeader(cookies))
    .send({});
}

function getOrder(storeSlug: string, number: number, cookies: Record<string, string>) {
  return request(app)
    .get(`/api/v1/public/stores/${storeSlug}/orders/${number}`)
    .set(bothHeader(cookies));
}

function cancelOrder(storeSlug: string, number: number, cookies: Record<string, string>) {
  return request(app)
    .post(`/api/v1/public/stores/${storeSlug}/orders/${number}/cancel`)
    .set(bothHeader(cookies))
    .send({});
}

async function expireReservations(): Promise<void> {
  const db = getPrisma();
  await db!.stockReservation.updateMany({
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
}

const LOCK_WAIT_TIMEOUT_MS = 3_000;
const pendingOperations = new Set<Promise<unknown>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function blockedPids(client: Client): Promise<number[]> {
  const result = await client.query<{ pid: number }>(
    `SELECT pid
     FROM pg_stat_activity
     WHERE datname = current_database()
       AND pid <> pg_backend_pid()
       AND cardinality(pg_blocking_pids(pid)) > 0`,
  );
  return result.rows.map((row) => row.pid);
}

async function waitForNewBlockedPid(
  client: Client,
  known: Set<number>,
  pending: Promise<unknown>,
  deadline: number,
): Promise<number | 'settled' | 'timeout'> {
  while (Date.now() < deadline) {
    const current = await blockedPids(client);
    const found = current.find((pid) => !known.has(pid));
    if (found !== undefined) {
      return found;
    }
    const settled = await Promise.race([
      pending.then(
        () => true,
        () => true,
      ),
      sleep(25).then(() => false),
    ]);
    if (settled) {
      return 'settled';
    }
  }
  return 'timeout';
}

function trackOperation<T>(operation: Promise<T>): Promise<T> {
  const tracked = operation.finally(() => {
    pendingOperations.delete(tracked);
  });
  tracked.catch(() => undefined);
  pendingOperations.add(tracked);
  return operation;
}

async function drainOperations(): Promise<void> {
  while (pendingOperations.size > 0) {
    await Promise.allSettled([...pendingOperations]);
  }
}

async function releaseLocker(locker: Client): Promise<void> {
  await locker.query('ROLLBACK').catch(() => undefined);
  await locker.end().catch(() => undefined);
}

async function settleOperations(operations: Array<Promise<unknown> | undefined>): Promise<void> {
  await Promise.allSettled(
    operations.filter((operation): operation is Promise<unknown> => operation !== undefined),
  );
}

function testDatabaseUrl(): string {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL no está definida en la suite de pruebas');
  }
  return url;
}

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('rv-a'), 'rv-a', 'rv-tienda-a');
  shopB = await setupStore(uniqueEmail('rv-b'), 'rv-b', 'rv-tienda-b');
});

beforeEach(async () => {
  await drainOperations();
  await cleanCatalogTables();
  const db = getPrisma();
  if (db) {
    await db.tenant.updateMany({
      where: { id: { in: await testTenantIds() } },
      data: { orderSequence: 0 },
    });
  }
});

describe('reserva: creación atómica', () => {
  it('reserva exitosa descuenta stock con RESERVE y reserva ACTIVE', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 2 }]);
    const res = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(res.body.data.order).toMatchObject({ status: 'PENDING', paymentStatus: 'PENDING' });
    expect(res.body.data.reservation.status).toBe('ACTIVE');
    expect(res.body.data.reservation.isActive).toBe(true);
    expect(typeof res.body.data.reservation.expiresAt).toBe('string');

    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(4);
    const reservations = await db!.stockReservation.findMany({});
    expect(reservations).toHaveLength(1);
    expect(reservations[0]).toMatchObject({ variantId, quantity: 2, status: 'ACTIVE' });
    const movements = await db!.inventoryMovement.findMany({
      where: { type: { in: ['RESERVE', 'RELEASE'] } },
    });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({
      variantId,
      type: 'RESERVE',
      quantity: -2,
      previousStock: 6,
      resultingStock: 4,
    });
    expect(movements[0]!.idempotencyKey).toMatch(/^reserve:[a-z0-9-]+:[a-z0-9-]+$/);
    expect((movements[0]!.idempotencyKey as string).length).toBeLessThanOrEqual(128);
  });

  it('stock insuficiente revierte todo sin parciales', async () => {
    const first = await setupProduct(shopA, { stock: 5 });
    const second = await setupProduct(shopA, { stock: 1 });
    // REVIEW pasa (1 ≤ stock 1); al crear, otro comprador agota la 2ª línea.
    const cookies = await startReviewSession(shopA.storeSlug, [
      { variantId: first.variantId, quantity: 1 },
      { variantId: second.variantId, quantity: 1 },
    ]);
    const db = getPrisma();
    await db!.productVariant.update({ where: { id: second.variantId }, data: { stock: 0 } });
    await createOrder(shopA.storeSlug, cookies).expect(422);
    await expect(db!.order.count()).resolves.toBe(0);
    await expect(db!.orderItem.count()).resolves.toBe(0);
    await expect(db!.stockReservation.count()).resolves.toBe(0);
    await expect(
      db!.inventoryMovement.count({ where: { type: { in: ['RESERVE', 'RELEASE'] } } }),
    ).resolves.toBe(0);
    // Sin descuento parcial: la primera variante conserva su stock.
    const untouched = await db!.productVariant.findUniqueOrThrow({
      where: { id: first.variantId },
    });
    expect(untouched.stock).toBe(5);
    const tenant = await db!.tenant.findUniqueOrThrow({ where: { id: shopA.tenantId } });
    expect(tenant.orderSequence).toBe(0);
    // La sesión no quedó COMPLETED por la operación fallida.
    const session = await db!.checkoutSession.findFirstOrThrow({});
    expect(session.status).toBe('ACTIVE');
  });

  it('pedido con varias variantes reserva todas', async () => {
    const a = await setupProduct(shopA, { stock: 10 });
    const b = await setupProduct(shopA, { stock: 10 });
    const c = await setupProduct(shopA, { stock: 10 });
    const cookies = await startReviewSession(shopA.storeSlug, [
      { variantId: a.variantId, quantity: 1 },
      { variantId: b.variantId, quantity: 2 },
      { variantId: c.variantId, quantity: 3 },
    ]);
    const res = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(res.body.data.items).toHaveLength(3);
    const db = getPrisma();
    await expect(db!.stockReservation.count()).resolves.toBe(3);
    await expect(db!.inventoryMovement.count({ where: { type: 'RESERVE' } })).resolves.toBe(3);
    for (const v of [a, b, c]) {
      const row = await db!.productVariant.findUniqueOrThrow({ where: { id: v.variantId } });
      expect(row.stock).toBeLessThan(10);
    }
  });
});

describe('reserva: concurrencia real', () => {
  it('dos pedidos por la última unidad: uno reserva, otro es rechazado', async () => {
    const { variantId } = await setupProduct(shopA, { stock: 1 });
    const cookiesA = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const cookiesB = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const results = await Promise.all([
      createOrder(shopA.storeSlug, cookiesA),
      createOrder(shopA.storeSlug, cookiesB),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 422]);
    const db = getPrisma();
    await expect(db!.order.count()).resolves.toBe(1);
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(0);
    await expect(db!.stockReservation.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
  });

  it('pedidos concurrentes con variantes en orden inverso no se bloquean', async () => {
    const a = await setupProduct(shopA, { stock: 10 });
    const b = await setupProduct(shopA, { stock: 10 });
    const cookiesA = await startReviewSession(shopA.storeSlug, [
      { variantId: a.variantId, quantity: 1 },
      { variantId: b.variantId, quantity: 1 },
    ]);
    const cookiesB = await startReviewSession(shopA.storeSlug, [
      { variantId: b.variantId, quantity: 1 },
      { variantId: a.variantId, quantity: 1 },
    ]);
    const results = await Promise.all([
      createOrder(shopA.storeSlug, cookiesA),
      createOrder(shopA.storeSlug, cookiesB),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const db = getPrisma();
    const rowA = await db!.productVariant.findUniqueOrThrow({ where: { id: a.variantId } });
    const rowB = await db!.productVariant.findUniqueOrThrow({ where: { id: b.variantId } });
    // Cada pedido reserva 1 unidad de cada variante: 10 − 2 = 8.
    expect(rowA.stock).toBe(8);
    expect(rowB.stock).toBe(8);
  });

  it('reintento idempotente devuelve el pedido con su reserva real', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const first = await createOrder(shopA.storeSlug, cookies).expect(201);
    const second = await createOrder(shopA.storeSlug, cookies).expect(200);
    expect(second.body.data.order.id).toBe(first.body.data.order.id);
    expect(second.body.data.reservation).toMatchObject({ status: 'ACTIVE', isActive: true });
    const db = getPrisma();
    await expect(db!.order.count()).resolves.toBe(1);
    await expect(db!.stockReservation.count()).resolves.toBe(1);
    await expect(db!.inventoryMovement.count({ where: { type: 'RESERVE' } })).resolves.toBe(1);
  });

  it('la confirmación retiene la sesión y bloquea una cancelación concurrente', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const db = getPrisma();
    const locker = new Client({ connectionString: testDatabaseUrl() });
    await locker.connect();
    let createPromise: Promise<Response> | undefined;
    let cancelPromise: Promise<Response> | undefined;
    let createBlocked = false;
    let cancelBlocked = false;
    try {
      await locker.query('BEGIN');
      await locker.query('SELECT "id" FROM "product_variants" WHERE "id" = $1 FOR UPDATE', [
        variantId,
      ]);
      const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
      const baseline = new Set(await blockedPids(locker));
      createPromise = trackOperation(createOrder(shopA.storeSlug, cookies).then((res) => res));
      const createOutcome = await waitForNewBlockedPid(locker, baseline, createPromise, deadline);
      if (typeof createOutcome !== 'number') {
        throw new Error(`createOrder no quedó bloqueado (${createOutcome})`);
      }
      createBlocked = true;
      const afterCreate = new Set(await blockedPids(locker));
      cancelPromise = trackOperation(
        request(app)
          .delete(`/api/v1/public/stores/${shopA.storeSlug}/checkout`)
          .set(bothHeader(cookies))
          .then((response) => response),
      );
      const cancelOutcome = await waitForNewBlockedPid(
        locker,
        afterCreate,
        cancelPromise,
        deadline,
      );
      if (typeof cancelOutcome !== 'number') {
        throw new Error(`cancelCheckout no quedó bloqueado (${cancelOutcome})`);
      }
      cancelBlocked = true;
    } finally {
      await releaseLocker(locker);
      await settleOperations([createPromise, cancelPromise]);
    }
    if (!createPromise || !cancelPromise) {
      throw new Error('No se iniciaron las solicitudes concurrentes');
    }
    const [created, cancelled] = await Promise.all([createPromise, cancelPromise]);
    expect(createBlocked).toBe(true);
    expect(cancelBlocked).toBe(true);
    expect(created.status).toBe(201);
    expect(cancelled.status).toBe(200);
    const session = await db!.checkoutSession.findFirstOrThrow({});
    expect(session.status).toBe('COMPLETED');
    await expect(db!.order.count()).resolves.toBe(1);
    await expect(db!.stockReservation.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
  });

  it('cancelación y expiración concurrentes generan un solo evento terminal', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 2 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    await expireReservations();
    const db = getPrisma();
    const reservation = await db!.stockReservation.findFirstOrThrow({
      where: { status: 'ACTIVE' },
    });
    const locker = new Client({ connectionString: testDatabaseUrl() });
    await locker.connect();
    let expiryPromise: Promise<Response> | undefined;
    let cancelPromise: Promise<Response> | undefined;
    let expiryBlocked = false;
    let cancelBlocked = false;
    try {
      await locker.query('BEGIN');
      await locker.query('SELECT "id" FROM "stock_reservations" WHERE "id" = $1 FOR UPDATE', [
        reservation.id,
      ]);
      const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
      const baseline = new Set(await blockedPids(locker));
      expiryPromise = trackOperation(getOrder(shopA.storeSlug, number, cookies).then((res) => res));
      const expiryOutcome = await waitForNewBlockedPid(locker, baseline, expiryPromise, deadline);
      if (typeof expiryOutcome !== 'number') {
        throw new Error(`La expiración no quedó bloqueada (${expiryOutcome})`);
      }
      expiryBlocked = true;
      const afterExpiry = new Set(await blockedPids(locker));
      cancelPromise = trackOperation(
        cancelOrder(shopA.storeSlug, number, cookies).then((response) => response),
      );
      const cancelOutcome = await waitForNewBlockedPid(
        locker,
        afterExpiry,
        cancelPromise,
        deadline,
      );
      if (typeof cancelOutcome !== 'number') {
        throw new Error(`La cancelación no quedó bloqueada (${cancelOutcome})`);
      }
      cancelBlocked = true;
    } finally {
      await releaseLocker(locker);
      await settleOperations([expiryPromise, cancelPromise]);
    }
    if (!expiryPromise || !cancelPromise) {
      throw new Error('No se iniciaron las solicitudes concurrentes');
    }
    const [expiryRes, cancelRes] = await Promise.all([expiryPromise, cancelPromise]);
    expect(expiryBlocked).toBe(true);
    expect(cancelBlocked).toBe(true);
    expect(expiryRes.status).toBe(200);
    expect(cancelRes.status).toBe(200);
    const orderId = created.body.data.order.id as string;
    const finalOrder = await db!.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(finalOrder.status).toBe('CANCELLED');
    const events = await db!.orderEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((event) => event.action)).toEqual(['order.created', 'order.expired']);
    await expect(db!.stockReservation.count({ where: { status: 'EXPIRED' } })).resolves.toBe(1);
    await expect(db!.stockReservation.count({ where: { status: 'ACTIVE' } })).resolves.toBe(0);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(1);
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
  });

  it('una cancelación con estado obsoleto no revierte una sesión COMPLETED', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const db = getPrisma();
    const active = await db!.checkoutSession.findFirstOrThrow({ where: { status: 'ACTIVE' } });
    const deps = checkoutDeps();
    const stale = await deps.checkout.findById(active.id);
    expect(stale?.status).toBe('ACTIVE');
    await createOrder(shopA.storeSlug, cookies).expect(201);
    await cancelCheckout(deps, {
      session: stale!,
      owner: ownerForGuestToken(cookies['cart'] as string),
    });
    const session = await db!.checkoutSession.findUniqueOrThrow({ where: { id: active.id } });
    expect(session.status).toBe('COMPLETED');
    await expect(db!.order.count()).resolves.toBe(1);
  });
});

describe('reserva: expiración perezosa', () => {
  it('antes del vencimiento sigue ACTIVE; después expira una sola vez', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 2 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;

    const fresh = await getOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(fresh.body.data.reservation).toMatchObject({ status: 'ACTIVE', isActive: true });

    await expireReservations();
    const expired = await getOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(expired.body.data.order.status).toBe('CANCELLED');
    expect(expired.body.data.reservation).toMatchObject({ status: 'EXPIRED', isActive: false });

    // Segunda lectura: sin segunda liberación.
    const db = getPrisma();
    await getOrder(shopA.storeSlug, number, cookies).expect(200);
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(1);
    const events = await db!.orderEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => e.action)).toEqual(['order.created', 'order.expired']);
  });

  it('límite exacto now == expiresAt ya venció', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    const db = getPrisma();
    await db!.stockReservation.updateMany({ data: { expiresAt: new Date(Date.now()) } });
    const seen = await getOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(seen.body.data.order.status).toBe('CANCELLED');
    expect(seen.body.data.reservation.status).toBe('EXPIRED');
  });

  it('reintento de pedido vencido no aparece como pagable', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    await createOrder(shopA.storeSlug, cookies).expect(201);
    await expireReservations();
    const retry = await createOrder(shopA.storeSlug, cookies).expect(200);
    expect(retry.body.data.order.status).toBe('CANCELLED');
    expect(retry.body.data.order.paymentStatus).toBe('PENDING');
    expect(retry.body.data.reservation).toMatchObject({ status: 'EXPIRED', isActive: false });
  });

  it('expiración parcial multi-variante: solo la reserva vencida se libera', async () => {
    const a = await setupProduct(shopA, { stock: 10 });
    const b = await setupProduct(shopA, { stock: 10 });
    const cookies = await startReviewSession(shopA.storeSlug, [
      { variantId: a.variantId, quantity: 2 },
      { variantId: b.variantId, quantity: 3 },
    ]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    const db = getPrisma();
    // En el flujo real ambas reservas comparten `expiresAt`; el servicio
    // evalúa el vencimiento fila por fila, así que se simula una sola
    // vencida para ejercer la rama de expiración parcial.
    const reservationA = await db!.stockReservation.findFirstOrThrow({
      where: { variantId: a.variantId },
    });
    await db!.stockReservation.update({
      where: { id: reservationA.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    // 1) Solo la reserva vencida cambia de estado; el pedido sigue PENDING.
    const partial = await getOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(partial.body.data.order.status).toBe('PENDING');
    // La vista agrega: ACTIVE manda sobre EXPIRED.
    expect(partial.body.data.reservation).toMatchObject({ status: 'ACTIVE', isActive: true });
    const rows = await db!.stockReservation.findMany({});
    expect(rows.find((r) => r.variantId === a.variantId)?.status).toBe('EXPIRED');
    expect(rows.find((r) => r.variantId === b.variantId)?.status).toBe('ACTIVE');
    // 2) Stock: la vencida vuelvió; la ACTIVA sigue retenida.
    const stockA = await db!.productVariant.findUniqueOrThrow({ where: { id: a.variantId } });
    const stockB = await db!.productVariant.findUniqueOrThrow({ where: { id: b.variantId } });
    expect(stockA.stock).toBe(10);
    expect(stockB.stock).toBe(7);
    // 3) stock = SUM(movimientos) por variante (D26).
    for (const variantId of [a.variantId, b.variantId]) {
      const checks = await db!.$queryRaw<Array<{ stock: number; total: unknown }>>`
        SELECT v."stock" AS stock, COALESCE(SUM(m."quantity"), 0) AS total
        FROM "product_variants" v LEFT JOIN "inventory_movements" m ON m."variantId" = v."id"
        WHERE v."id" = ${variantId} GROUP BY v."stock"`;
      expect(checks).toHaveLength(1);
      expect(Number(checks[0]!.total)).toBe(checks[0]!.stock);
    }

    // 4) Releer es idempotente: sin segunda liberación de la vencida.
    await getOrder(shopA.storeSlug, number, cookies).expect(200);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(1);

    // 5) La cancelación libera solo la reserva que seguía ACTIVE; la vencida
    // permanece EXPIRED y su stock no se incrementa por segunda vez.
    const cancelled = await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(cancelled.body.data.order.status).toBe('CANCELLED');
    const finalRows = await db!.stockReservation.findMany({});
    expect(finalRows.find((r) => r.variantId === a.variantId)?.status).toBe('EXPIRED');
    expect(finalRows.find((r) => r.variantId === b.variantId)?.status).toBe('RELEASED');
    const finalA = await db!.productVariant.findUniqueOrThrow({ where: { id: a.variantId } });
    const finalB = await db!.productVariant.findUniqueOrThrow({ where: { id: b.variantId } });
    expect(finalA.stock).toBe(10);
    expect(finalB.stock).toBe(10);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(2);

    // 6) Reintentos idempotentes: estados y stock sin cambios, sin ACTIVE.
    await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    await getOrder(shopA.storeSlug, number, cookies).expect(200);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(2);
    const again = await db!.stockReservation.findMany({});
    expect(again.filter((r) => r.status === 'ACTIVE')).toHaveLength(0);
    const events = await db!.orderEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => e.action)).toEqual(['order.created', 'order.cancelled']);
  });
});

describe('reserva: cancelación del dueño', () => {
  it('cancela con liberación atómica y evento', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 2 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    const res = await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(res.body.data.order.status).toBe('CANCELLED');
    expect(res.body.data.order.paymentStatus).toBe('PENDING');
    expect(res.body.data.reservation).toMatchObject({ status: 'RELEASED', isActive: false });

    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
    const release = await db!.inventoryMovement.findMany({ where: { type: 'RELEASE' } });
    expect(release).toHaveLength(1);
    expect(release[0]).toMatchObject({ quantity: 2, previousStock: 4, resultingStock: 6 });
    expect(release[0]!.idempotencyKey).toMatch(/^release:[a-z0-9-]+:[a-z0-9-]+$/);
    const events = await db!.orderEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => e.action)).toEqual(['order.created', 'order.cancelled']);
  });

  it('reintento de cancelación no duplica la liberación', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(1);
  });

  it('otro dueño recibe 404 sin revelar el pedido', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    const buyer = await registerCookies(uniqueEmail('rv-x'));
    await request(app)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}/cancel`)
      .set(authedHeaders(buyer, true))
      .send({})
      .expect(404);
    const db = getPrisma();
    const order = await db!.order.findFirstOrThrow({});
    expect(order.status).toBe('PENDING');
    await expect(db!.stockReservation.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
  });

  it('cancelación concurrente con expiración libera una sola vez', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 2 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    await expireReservations();
    const results = await Promise.all([
      cancelOrder(shopA.storeSlug, number, cookies),
      cancelOrder(shopA.storeSlug, number, cookies),
    ]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
    await expect(db!.inventoryMovement.count({ where: { type: 'RELEASE' } })).resolves.toBe(1);
    const final = await getOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(final.body.data.order.status).toBe('CANCELLED');
  });
});

describe('reserva: TTL y vista', () => {
  it('mantiene el TTL online para el futuro cobro con Mercado Pago', () => {
    // Mercado Pago está deshabilitado como método seleccionable, pero el TTL
    // online sigue definido para cuando exista la integración de cobro.
    expect(reservationTtlMs('mercadopago')).toBe(getEnv().RESERVATION_TTL_MINUTES * 60 * 1000);
  });

  it('TTL manual 60 minutos para cash y transfer', async () => {
    const { variantId } = await setupProduct(shopA);
    for (const method of ['cash', 'transfer']) {
      const cookies = await startReviewSession(
        shopA.storeSlug,
        [{ variantId, quantity: 1 }],
        method,
      );
      const res = await createOrder(shopA.storeSlug, cookies).expect(201);
      const minutes =
        (new Date(res.body.data.reservation.expiresAt as string).getTime() - Date.now()) / 60000;
      expect(minutes).toBeGreaterThan(58);
      expect(minutes).toBeLessThanOrEqual(60);
    }
  });

  it('la vista expone estado, vencimiento e indicador derivado', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const res = await createOrder(shopA.storeSlug, cookies).expect(201);
    expect(res.body.data.reservation).toEqual({
      status: 'ACTIVE',
      expiresAt: expect.any(String),
      isActive: true,
    });
  });

  it('sin re-reserva automática: cancelado no revive solo', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    // Releer no revive nada; un flujo nuevo sí puede reservar de nuevo.
    const seen = await getOrder(shopA.storeSlug, number, cookies).expect(200);
    expect(seen.body.data.reservation.status).toBe('RELEASED');
    const db = getPrisma();
    await expect(db!.stockReservation.count({ where: { status: 'ACTIVE' } })).resolves.toBe(0);
  });
});

describe('reserva: aislamiento', () => {
  it('tenant, tienda y variante no se cruzan', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    // Otra tienda del mismo… otro tenant: 404.
    await getOrder(shopB.storeSlug, number, cookies).expect(404);
    await cancelOrder(shopB.storeSlug, number, cookies).expect(404);
    const db = getPrisma();
    const reservations = await db!.stockReservation.findMany({
      include: { order: true, variant: true },
    });
    expect(reservations).toHaveLength(1);
    expect(reservations[0]!.tenantId).toBe(shopA.tenantId);
    expect(reservations[0]!.order.tenantId).toBe(shopA.tenantId);
    expect(reservations[0]!.order.storeId).not.toBe('');
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.tenantId).toBe(shopA.tenantId);
  });
});

describe('reserva: reconciliación D26 y consistencia', () => {
  it('stock = suma de movimientos por variante, sin doble conteo', async () => {
    const { variantId } = await setupProduct(shopA, { stock: 10 });
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 3 }]);
    await createOrder(shopA.storeSlug, cookies).expect(201);
    const db = getPrisma();
    // Suma directa SQL por variante (incluye alta inicial + RESERVE).
    const rows = await db!.$queryRaw<Array<{ stock: number; total: unknown }>>`
      SELECT v."stock" AS stock, COALESCE(SUM(m."quantity"), 0) AS total
      FROM "product_variants" v LEFT JOIN "inventory_movements" m ON m."variantId" = v."id"
      WHERE v."id" = ${variantId} GROUP BY v."stock"`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stock).toBe(7);
    expect(Number(rows[0]!.total)).toBe(7);
    // Las reservas NO se suman al stock: hold ya descontado una sola vez.
    const reserved = await db!.stockReservation.findMany({ where: { variantId } });
    const held = reserved
      .filter((r) => r.status === 'ACTIVE')
      .reduce((sum, r) => sum + r.quantity, 0);
    expect(held).toBe(3);
    expect(rows[0]!.stock).toBe(10 - held);
  });

  it('invariantes globales del test: sin negativos, sin huérfanos, sin pagados', async () => {
    const { variantId } = await setupProduct(shopA, { stock: 4 });
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 2 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    await cancelOrder(shopA.storeSlug, number, cookies).expect(200);
    const db = getPrisma();
    // Stock negativo: 0 filas.
    await expect(db!.productVariant.count({ where: { stock: { lt: 0 } } })).resolves.toBe(0);
    // Terminales con más de una liberación: 0.
    const dupes = await db!.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*) AS n FROM (
        SELECT "reference" FROM "inventory_movements" WHERE "type" = 'RELEASE'
        GROUP BY "reference" HAVING COUNT(*) > 1
      ) t`;
    expect(Number(dupes[0]!.n)).toBe(0);
    // ACTIVE con pedido CANCELLED: 0.
    await expect(
      db!.stockReservation.count({
        where: { status: 'ACTIVE', order: { status: 'CANCELLED' } },
      }),
    ).resolves.toBe(0);
    // Ningún pago aprobado ni movimientos de cantidad cero en este flujo.
    await expect(db!.order.count({ where: { NOT: { paymentStatus: 'PENDING' } } })).resolves.toBe(
      0,
    );
    await expect(
      db!.inventoryMovement.count({
        where: { type: { in: ['RESERVE', 'RELEASE'] }, quantity: 0 },
      }),
    ).resolves.toBe(0);
    // Referencias cruzadas de tenant: 0.
    const crossed = await db!.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*) AS n FROM "stock_reservations" r
      JOIN "orders" o ON o."id" = r."orderId"
      JOIN "product_variants" v ON v."id" = r."variantId"
      WHERE r."tenantId" <> o."tenantId" OR r."tenantId" <> v."tenantId"`;
    expect(Number(crossed[0]!.n)).toBe(0);
  });

  it('reinicio de instancia: el estado persistido sigue consistente', async () => {
    const { variantId } = await setupProduct(shopA);
    const cookies = await startReviewSession(shopA.storeSlug, [{ variantId, quantity: 1 }]);
    const created = await createOrder(shopA.storeSlug, cookies).expect(201);
    const number = created.body.data.order.number as number;
    // Nueva instancia de la API (sin estado en memoria compartido).
    const freshApp = createApp();
    const seen = await request(freshApp)
      .get(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}`)
      .set(bothHeader(cookies))
      .expect(200);
    expect(seen.body.data.reservation).toMatchObject({ status: 'ACTIVE', isActive: true });
    await request(freshApp)
      .post(`/api/v1/public/stores/${shopA.storeSlug}/orders/${number}/cancel`)
      .set(bothHeader(cookies))
      .send({})
      .expect(200);
    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(6);
  });
});
