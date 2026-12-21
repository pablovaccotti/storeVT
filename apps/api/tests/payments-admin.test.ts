import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import { createIdentityRepository } from '../src/modules/identity/repository.js';
import { createPaymentRepository } from '../src/modules/payments/repository.js';
import { updatePaymentSettings } from '../src/modules/payments/service.js';
import { lockStorePaymentConfigShared } from '../src/modules/storefront/payment-config.js';
import {
  authedHeaders,
  cleanIdentityTables,
  cookieHeader,
  parseCookies,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contrasena-segura-123';

interface Fixture {
  cookies: Record<string, string>;
  tenantId: string;
  storeId: string;
  storeSlug: string;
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

function paymentPath(fixture: Fixture): string {
  return `/api/v1/tenants/${fixture.tenantId}/stores/${fixture.storeId}/payment`;
}

function paymentPathOf(tenantId: string, storeId: string): string {
  return `/api/v1/tenants/${tenantId}/stores/${storeId}/payment`;
}

const VALID = {
  cashEnabled: true,
  transferEnabled: true,
  transferAlias: '  negocio.alias  ',
  transferHolder: '  Comercio Demo  ',
  transferInstructions: '  Enviá el comprobante por WhatsApp.  ',
};

const ENABLED = {
  cashEnabled: true,
  transferEnabled: true,
  transferAlias: null,
  transferHolder: null,
  transferInstructions: null,
};

const DISABLED_CASH = {
  cashEnabled: false,
  transferEnabled: true,
  transferAlias: null,
  transferHolder: null,
  transferInstructions: null,
};

const CONTACT = { name: 'Juan Pérez', email: 'juan@mail.com', phone: '+5491100000000' };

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

let lockVariantCounter = 0;

async function setupLockProduct(shop: Fixture): Promise<string> {
  lockVariantCounter += 1;
  const tag = `${Date.now()}-${lockVariantCounter}`;
  const created = await request(app)
    .post(`/api/v1/tenants/${shop.tenantId}/products`)
    .set(authedHeaders(shop.cookies, true))
    .send({
      name: 'Producto bloqueo',
      slug: `lock-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Única',
          sku: `LOCK-${tag}`,
          price: '10000.00',
          stock: 5,
        },
      ],
    })
    .expect(201);
  return created.body.data.product.variants[0].id as string;
}

async function prepareGuestCheckout(
  shop: Fixture,
  variantId: string,
  steps: Array<[string, unknown]>,
): Promise<Record<string, string>> {
  const cartRes = await request(app)
    .post(`/api/v1/public/stores/${shop.storeSlug}/cart/items`)
    .send({ variantId, quantity: 1 })
    .expect(200);
  const cartCookies = parseCookies(cartRes);
  const checkoutRes = await request(app)
    .post(`/api/v1/public/stores/${shop.storeSlug}/checkout`)
    .set(cartHeader(cartCookies))
    .expect(201);
  const cookies = { ...cartCookies, ...parseCookies(checkoutRes) };
  for (const [step, data] of steps) {
    await request(app)
      .patch(`/api/v1/public/stores/${shop.storeSlug}/checkout`)
      .set(checkoutHeader(cookies))
      .send({ step, data })
      .expect(200);
  }
  return cookies;
}

async function withPaymentConfigRowLock<T>(
  storeId: string,
  fn: (release: () => void) => Promise<T>,
): Promise<T> {
  const db = getPrisma();
  let releaseLock!: () => void;
  const releasePromise = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  let locked!: () => void;
  const lockReady = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const holder = db!.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "store_payment_configs"
      WHERE "storeId" = ${storeId}
      FOR UPDATE
    `;
    if (rows.length === 0) {
      throw new Error('No existe StorePaymentConfig para bloquear');
    }
    locked();
    await releasePromise;
  });
  await lockReady;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      releaseLock();
    }
  };
  try {
    return await fn(release);
  } finally {
    release();
    await holder;
  }
}

async function waitForConfigRowLockWait(): Promise<boolean> {
  const db = getPrisma();
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const rows = await db!.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%store_payment_configs%'
    `;
    if ((rows[0]?.count ?? 0) > 0) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

async function waitForSharedStoreLockWait(): Promise<boolean> {
  const db = getPrisma();
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const rows = await db!.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%FOR SHARE%'
        AND query ILIKE '%"stores"%'
    `;
    if ((rows[0]?.count ?? 0) > 0) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('pay-a'), 'pay-a', 'pay-tienda-a');
  shopB = await setupStore(uniqueEmail('pay-b'), 'pay-b', 'pay-tienda-b');
});

describe('admin de pagos manuales', () => {
  it('devuelve ambos métodos habilitados sin datos bancarios cuando no hay configuración', async () => {
    const res = await request(app)
      .get(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data.settings).toEqual({
      cashEnabled: true,
      transferEnabled: true,
      transferAlias: null,
      transferHolder: null,
      transferInstructions: null,
    });
  });

  it('exige sesión y CSRF para modificar la configuración', async () => {
    await request(app).get(paymentPath(shopA)).expect(401);
    await request(app).put(paymentPath(shopA)).send(VALID).expect(401);
    await request(app)
      .put(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies, false))
      .send(VALID)
      .expect(403);
    const db = getPrisma();
    expect(await db!.storePaymentConfig.count({ where: { storeId: shopA.storeId } })).toBe(0);
  });

  it('rechaza deshabilitar ambos métodos sin persistir cambios', async () => {
    const res = await request(app)
      .put(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send({
        cashEnabled: false,
        transferEnabled: false,
        transferAlias: null,
        transferHolder: null,
        transferInstructions: null,
      })
      .expect(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Habilitá al menos un método de pago',
    });
    const listed = await request(app)
      .get(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.settings).toMatchObject({
      cashEnabled: true,
      transferEnabled: true,
    });
    const db = getPrisma();
    expect(await db!.storePaymentConfig.count({ where: { storeId: shopA.storeId } })).toBe(0);
  });

  it('revierte la configuración si falla la auditoría transaccional', async () => {
    const db = getPrisma();
    const ownerMembership = await db!.membership.findFirstOrThrow({
      where: { tenantId: shopA.tenantId, role: 'OWNER' },
    });
    const paymentRepo = createPaymentRepository(db!);
    const failingIdentity = {
      ...createIdentityRepository(db!),
      insertAuditTx: vi.fn().mockRejectedValue(new Error('fallo de auditoría simulado')),
    };
    let error: unknown;
    try {
      await updatePaymentSettings(
        paymentRepo,
        failingIdentity,
        shopA.tenantId,
        shopA.storeId,
        ownerMembership.userId,
        {
          cashEnabled: false,
          transferEnabled: true,
          transferAlias: 'no.debe.persistir',
          transferHolder: null,
          transferInstructions: null,
        },
        { ip: null, userAgent: null },
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain('fallo de auditoría simulado');
    expect(await db!.storePaymentConfig.count({ where: { storeId: shopA.storeId } })).toBe(0);
    expect(
      await db!.auditLog.count({
        where: { tenantId: shopA.tenantId, action: 'payment.settings_updated' },
      }),
    ).toBe(0);
  });

  it('guarda datos normalizados, registra auditoría y permite leerlos', async () => {
    const saved = await request(app)
      .put(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send(VALID)
      .expect(200);
    expect(saved.body.data.settings).toEqual({
      cashEnabled: true,
      transferEnabled: true,
      transferAlias: 'negocio.alias',
      transferHolder: 'Comercio Demo',
      transferInstructions: 'Enviá el comprobante por WhatsApp.',
    });
    const listed = await request(app)
      .get(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.settings).toEqual(saved.body.data.settings);

    const db = getPrisma();
    const audit = await db!.auditLog.findFirst({
      where: { tenantId: shopA.tenantId, action: 'payment.settings_updated' },
    });
    expect(audit).toMatchObject({
      entity: 'StorePaymentConfig',
      entityId: shopA.storeId,
      metadata: expect.objectContaining({ cashEnabled: true, transferEnabled: true }),
    });
  });

  it('permite dejar solo transferencia y borrar campos opcionales con espacios', async () => {
    const res = await request(app)
      .put(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send({
        cashEnabled: false,
        transferEnabled: true,
        transferAlias: '   ',
        transferHolder: '',
        transferInstructions: null,
      })
      .expect(200);
    expect(res.body.data.settings).toEqual({
      cashEnabled: false,
      transferEnabled: true,
      transferAlias: null,
      transferHolder: null,
      transferInstructions: null,
    });
  });

  it('aísla por tenant: otra tienda no puede leer ni modificar la configuración ajena', async () => {
    const before = await request(app)
      .get(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    await request(app)
      .get(paymentPathOf(shopB.tenantId, shopA.storeId))
      .set(authedHeaders(shopB.cookies))
      .expect(404);
    await request(app)
      .put(paymentPathOf(shopB.tenantId, shopA.storeId))
      .set(authedHeaders(shopB.cookies, true))
      .send(VALID)
      .expect(404);
    await request(app)
      .get(paymentPathOf(shopB.tenantId, shopA.storeId))
      .set(authedHeaders(shopA.cookies))
      .expect(404);
    const after = await request(app)
      .get(paymentPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(after.body.data.settings).toEqual(before.body.data.settings);
  });

  it('reserva leer y modificar la configuración a OWNER/ADMIN', async () => {
    const staffEmail = uniqueEmail('pay-staff');
    const staffRegistered = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(201);
    const staffCookies = parseCookies(staffRegistered);
    await request(app)
      .post(`/api/v1/tenants/${shopB.tenantId}/memberships`)
      .set(authedHeaders(shopB.cookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);

    const adminEmail = uniqueEmail('pay-admin');
    const adminRegistered = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: adminEmail, password: PASSWORD })
      .expect(201);
    const adminCookies = parseCookies(adminRegistered);
    await request(app)
      .post(`/api/v1/tenants/${shopB.tenantId}/memberships`)
      .set(authedHeaders(shopB.cookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);

    await request(app).get(paymentPath(shopB)).set(authedHeaders(staffCookies)).expect(403);
    await request(app)
      .put(paymentPath(shopB))
      .set(authedHeaders(staffCookies, true))
      .send(VALID)
      .expect(403);

    const read = await request(app)
      .get(paymentPath(shopB))
      .set(authedHeaders(adminCookies))
      .expect(200);
    expect(read.body.data.settings).toMatchObject({
      cashEnabled: true,
      transferEnabled: true,
    });
    const saved = await request(app)
      .put(paymentPath(shopB))
      .set(authedHeaders(adminCookies, true))
      .send(VALID)
      .expect(200);
    expect(saved.body.data.settings).toMatchObject({
      transferAlias: 'negocio.alias',
      transferHolder: 'Comercio Demo',
    });
  });

  it('serializa la actualización con el lock compartido de checkout/pedido', async () => {
    const shop = await setupStore(uniqueEmail('pay-lock'), 'pay-lock', 'pay-tienda-lock');
    const db = getPrisma();
    let releaseLock!: () => void;
    const release = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let locked!: () => void;
    const lockReady = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holder = db!.$transaction(async (tx) => {
      await lockStorePaymentConfigShared(tx, shop.tenantId, shop.storeId);
      locked();
      await release;
    });

    let settled = false;
    let pending: Promise<{ status: number }> | undefined;
    try {
      await lockReady;
      pending = request(app)
        .put(paymentPath(shop))
        .set(authedHeaders(shop.cookies, true))
        .send(VALID)
        .then((res) => {
          settled = true;
          return res;
        });

      let blocked = false;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const rows = await db!.$queryRaw<Array<{ count: number }>>`
          SELECT count(*)::int AS count
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock'
            AND query ILIKE '%FOR UPDATE%'
            AND query ILIKE '%"stores"%'
        `;
        if ((rows[0]?.count ?? 0) > 0) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(blocked).toBe(true);
      expect(settled).toBe(false);
    } finally {
      releaseLock();
      await holder;
    }

    const res = await pending!;
    expect(res.status).toBe(200);
    expect(settled).toBe(true);
  });

  it('bloquea el checkout en FOR SHARE mientras un PUT de pagos mantiene FOR UPDATE', async () => {
    const shop = await setupStore(uniqueEmail('pay-lock-co'), 'pay-lock-co', 'pay-tienda-lock-co');
    await request(app)
      .put(paymentPath(shop))
      .set(authedHeaders(shop.cookies, true))
      .send(ENABLED)
      .expect(200);
    const variantId = await setupLockProduct(shop);
    const cookies = await prepareGuestCheckout(shop, variantId, [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
    ]);

    await withPaymentConfigRowLock(shop.storeId, async (release) => {
      let putSettled = false;
      const putPromise = request(app)
        .put(paymentPath(shop))
        .set(authedHeaders(shop.cookies, true))
        .send(DISABLED_CASH)
        .then((res) => {
          putSettled = true;
          return res;
        });
      expect(await waitForConfigRowLockWait()).toBe(true);
      expect(putSettled).toBe(false);

      let checkoutSettled = false;
      let checkoutPromise: Promise<{ status: number; body: Record<string, unknown> }> | undefined;
      try {
        checkoutPromise = request(app)
          .patch(`/api/v1/public/stores/${shop.storeSlug}/checkout`)
          .set(checkoutHeader(cookies))
          .send({ step: 'PAYMENT', data: { method: 'cash' } })
          .then((res) => {
            checkoutSettled = true;
            return res;
          }) as Promise<{ status: number; body: Record<string, unknown> }>;
        expect(await waitForSharedStoreLockWait()).toBe(true);
        expect(checkoutSettled).toBe(false);
      } finally {
        release();
      }

      const [putRes, checkoutRes] = await Promise.all([putPromise, checkoutPromise!]);
      expect(putRes.status).toBe(200);
      expect(checkoutRes.status).toBe(422);
      expect(checkoutRes.body.error).toMatchObject({
        code: 'PAYMENT_METHOD_UNAVAILABLE',
      });
    });
  });

  it('bloquea la revisión del checkout en FOR SHARE mientras un PUT de pagos mantiene FOR UPDATE', async () => {
    const shop = await setupStore(
      uniqueEmail('pay-lock-review'),
      'pay-lock-review',
      'pay-tienda-lock-review',
    );
    await request(app)
      .put(paymentPath(shop))
      .set(authedHeaders(shop.cookies, true))
      .send(ENABLED)
      .expect(200);
    const variantId = await setupLockProduct(shop);
    const cookies = await prepareGuestCheckout(shop, variantId, [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
      ['PAYMENT', { method: 'cash' }],
    ]);

    await withPaymentConfigRowLock(shop.storeId, async (release) => {
      let putSettled = false;
      const putPromise = request(app)
        .put(paymentPath(shop))
        .set(authedHeaders(shop.cookies, true))
        .send(DISABLED_CASH)
        .then((res) => {
          putSettled = true;
          return res;
        });
      expect(await waitForConfigRowLockWait()).toBe(true);
      expect(putSettled).toBe(false);

      let reviewSettled = false;
      let reviewPromise: Promise<{ status: number; body: Record<string, unknown> }> | undefined;
      try {
        reviewPromise = request(app)
          .patch(`/api/v1/public/stores/${shop.storeSlug}/checkout`)
          .set(checkoutHeader(cookies))
          .send({ step: 'REVIEW', data: {} })
          .then((res) => {
            reviewSettled = true;
            return res;
          }) as Promise<{ status: number; body: Record<string, unknown> }>;
        expect(await waitForSharedStoreLockWait()).toBe(true);
        expect(reviewSettled).toBe(false);
      } finally {
        release();
      }

      const [putRes, reviewRes] = await Promise.all([putPromise, reviewPromise!]);
      expect(putRes.status).toBe(200);
      expect(reviewRes.status).toBe(422);
      expect(reviewRes.body.error).toMatchObject({
        code: 'PAYMENT_METHOD_UNAVAILABLE',
      });

      const db = getPrisma();
      const session = await db!.checkoutSession.findFirstOrThrow({
        where: { tenantId: shop.tenantId, storeId: shop.storeId },
      });
      expect(session).toMatchObject({
        status: 'ACTIVE',
        currentStep: 'PAYMENT',
        paymentMethod: 'cash',
      });
    });
  });

  it('bloquea la creación del pedido en FOR SHARE mientras un PUT de pagos mantiene FOR UPDATE', async () => {
    const shop = await setupStore(
      uniqueEmail('pay-lock-order'),
      'pay-lock-order',
      'pay-tienda-lock-order',
    );
    await request(app)
      .put(paymentPath(shop))
      .set(authedHeaders(shop.cookies, true))
      .send(ENABLED)
      .expect(200);
    const variantId = await setupLockProduct(shop);
    const cookies = await prepareGuestCheckout(shop, variantId, [
      ['CONTACT', CONTACT],
      ['ADDRESS', { fulfillment: 'pickup' }],
      ['SHIPPING', { method: 'pickup' }],
      ['PAYMENT', { method: 'cash' }],
      ['REVIEW', {}],
    ]);

    await withPaymentConfigRowLock(shop.storeId, async (release) => {
      let putSettled = false;
      const putPromise = request(app)
        .put(paymentPath(shop))
        .set(authedHeaders(shop.cookies, true))
        .send(DISABLED_CASH)
        .then((res) => {
          putSettled = true;
          return res;
        });
      expect(await waitForConfigRowLockWait()).toBe(true);
      expect(putSettled).toBe(false);

      let orderSettled = false;
      let orderPromise: Promise<{ status: number; body: Record<string, unknown> }> | undefined;
      try {
        orderPromise = request(app)
          .post(`/api/v1/public/stores/${shop.storeSlug}/checkout/order`)
          .set(checkoutHeader(cookies))
          .send({})
          .then((res) => {
            orderSettled = true;
            return res;
          }) as Promise<{ status: number; body: Record<string, unknown> }>;
        expect(await waitForSharedStoreLockWait()).toBe(true);
        expect(orderSettled).toBe(false);
      } finally {
        release();
      }

      const [putRes, orderRes] = await Promise.all([putPromise, orderPromise!]);
      expect(putRes.status).toBe(200);
      expect(orderRes.status).toBe(422);
      expect(orderRes.body.error).toMatchObject({
        code: 'PAYMENT_METHOD_UNAVAILABLE',
      });

      const db = getPrisma();
      const session = await db!.checkoutSession.findFirstOrThrow({
        where: { tenantId: shop.tenantId, storeId: shop.storeId },
      });
      expect(session).toMatchObject({ status: 'ACTIVE', currentStep: 'REVIEW' });
      expect(await db!.order.count({ where: { tenantId: shop.tenantId } })).toBe(0);
    });
  });
});
