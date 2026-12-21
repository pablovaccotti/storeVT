import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  authedHeaders,
  cleanCatalogTables,
  cleanIdentityTables,
  parseCookies,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contraseña-segura-123';

interface TenantRef {
  id: string;
  cookies: Record<string, string>;
}

async function registerCookies(email: string): Promise<Record<string, string>> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD })
    .expect(201);
  return parseCookies(res);
}

async function setupTenant(ownerEmail: string, slug: string): Promise<TenantRef> {
  const cookies = await registerCookies(ownerEmail);
  const res = await request(app)
    .post('/api/v1/tenants')
    .set(authedHeaders(cookies, true))
    .send({ name: `Comercio ${slug}`, slug: uniqueTestSlug(slug) })
    .expect(201);
  return { id: res.body.data.tenant.id as string, cookies };
}

let slugCounter = 0;
function productPayload(stock: number, extraVariant: Record<string, unknown> = {}) {
  slugCounter += 1;
  const tag = `${Date.now()}-${slugCounter}`;
  return {
    name: 'Ventilador Turbo',
    slug: `ventilador-${tag}`,
    status: 'DRAFT',
    categoryIds: [],
    variants: [
      {
        name: 'Blanco 110V',
        sku: `VT-${tag}`,
        price: '1500.00',
        stock,
        ...extraVariant,
      },
    ],
  };
}

async function setupProduct(
  tenant: TenantRef,
  stock: number,
  extraVariant: Record<string, unknown> = {},
): Promise<{ productId: string; variantId: string }> {
  const res = await request(app)
    .post(`/api/v1/tenants/${tenant.id}/products`)
    .set(authedHeaders(tenant.cookies, true))
    .send(productPayload(stock, extraVariant))
    .expect(201);
  const product = res.body.data.product;
  return { productId: product.id as string, variantId: product.variants[0].id as string };
}

async function inbound(tenant: TenantRef, body: Record<string, unknown>, expected = 201) {
  return request(app)
    .post(`/api/v1/tenants/${tenant.id}/inventory/inbound`)
    .set(authedHeaders(tenant.cookies, true))
    .send(body)
    .expect(expected);
}

async function outbound(tenant: TenantRef, body: Record<string, unknown>, expected = 201) {
  return request(app)
    .post(`/api/v1/tenants/${tenant.id}/inventory/outbound`)
    .set(authedHeaders(tenant.cookies, true))
    .send(body)
    .expect(expected);
}

async function adjustTo(tenant: TenantRef, body: Record<string, unknown>, expected = 201) {
  return request(app)
    .post(`/api/v1/tenants/${tenant.id}/inventory/adjust`)
    .set(authedHeaders(tenant.cookies, true))
    .send(body)
    .expect(expected);
}

async function variantStock(variantId: string): Promise<number> {
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  const variant = await db.productVariant.findUniqueOrThrow({ where: { id: variantId } });
  return variant.stock;
}

async function movementCount(tenantId: string, variantId: string): Promise<number> {
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  return db.inventoryMovement.count({ where: { tenantId, variantId } });
}

async function movementSum(tenantId: string, variantId: string): Promise<number> {
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  const agg = await db.inventoryMovement.aggregate({
    where: { tenantId, variantId },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? 0;
}

let tenantA: TenantRef;
let tenantB: TenantRef;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  tenantA = await setupTenant(uniqueEmail('inv-a'), 'inv-a');
  tenantB = await setupTenant(uniqueEmail('inv-b'), 'inv-b');
});

beforeEach(async () => {
  await cleanCatalogTables();
});

describe('movimientos de inventario', () => {
  it('registra entrada con anterior/posterior y responsable', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const res = await inbound(tenantA, { variantId, quantity: 5, reason: 'Compra a proveedor' });
    expect(res.body.data.replayed).toBe(false);
    expect(res.body.data.movement).toMatchObject({
      type: 'INBOUND',
      quantity: 5,
      previousStock: 10,
      resultingStock: 15,
    });
    expect(await variantStock(variantId)).toBe(15);
  });

  it('crea movimiento inicial al dar de alta con stock', async () => {
    const { variantId } = await setupProduct(tenantA, 7);
    expect(await movementCount(tenantA.id, variantId)).toBe(1);
    const list = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/inventory/movements?variantId=${variantId}&type=INBOUND`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(list.body.data.items[0]).toMatchObject({
      quantity: 7,
      previousStock: 0,
      resultingStock: 7,
    });
  });

  it('registra salida con motivo y ajusta a un objetivo', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const out = await outbound(tenantA, { variantId, quantity: 4, reason: 'Merma por golpe' });
    expect(out.body.data.movement).toMatchObject({
      type: 'OUTBOUND',
      quantity: -4,
      previousStock: 10,
      resultingStock: 6,
    });
    const adj = await adjustTo(tenantA, {
      variantId,
      targetStock: 20,
      reason: 'Conteo físico',
    });
    expect(adj.body.data.movement).toMatchObject({
      type: 'ADJUSTMENT',
      quantity: 14,
      previousStock: 6,
      resultingStock: 20,
    });
    expect(await variantStock(variantId)).toBe(20);
  });

  it('exige motivo en salidas y ajustes, y cantidades válidas', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const noReason = await outbound(tenantA, { variantId, quantity: 1 }, 400);
    expect(noReason.body.error.code).toBe('VALIDATION_ERROR');
    const noReasonAdj = await adjustTo(tenantA, { variantId, targetStock: 5 }, 400);
    expect(noReasonAdj.body.error.code).toBe('VALIDATION_ERROR');
    const zero = await inbound(tenantA, { variantId, quantity: 0 }, 400);
    expect(zero.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rechaza stock negativo sin dejar movimientos (rollback)', async () => {
    const { variantId } = await setupProduct(tenantA, 3);
    const before = await movementCount(tenantA.id, variantId);
    const res = await outbound(tenantA, { variantId, quantity: 10, reason: 'Venta' }, 409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await variantStock(variantId)).toBe(3);
    expect(await movementCount(tenantA.id, variantId)).toBe(before);
  });

  it('mantiene coherencia saldo = suma de movimientos', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    await inbound(tenantA, { variantId, quantity: 5 });
    await outbound(tenantA, { variantId, quantity: 4, reason: 'Merma' });
    await adjustTo(tenantA, { variantId, targetStock: 20, reason: 'Conteo' });
    await outbound(tenantA, { variantId, quantity: 7, reason: 'Venta' });
    expect(await variantStock(variantId)).toBe(13);
    expect(await movementSum(tenantA.id, variantId)).toBe(13);
  });
});

describe('permisos y aislamiento', () => {
  it('STAFF no ajusta y otro comercio recibe 404', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const staffEmail = uniqueEmail('empleado');
    await registerCookies(staffEmail);
    const staffLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(200);
    const staffCookies = parseCookies(staffLogin);
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/memberships`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    const forbidden = await inbound(
      { id: tenantA.id, cookies: staffCookies },
      { variantId, quantity: 1 },
      403,
    );
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    const foreign = await inbound(tenantB, { variantId, quantity: 1 }, 404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
    const unauth = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/inventory/inbound`)
      .send({ variantId, quantity: 1 })
      .expect(401);
    expect(unauth.body.error.code).toBe('UNAUTHORIZED');
    expect(await variantStock(variantId)).toBe(10);
  });
});

describe('idempotencia', () => {
  it('repite la clave sin aplicar dos veces (200 + replayed)', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const key = `op-${Date.now()}`;
    const first = await inbound(tenantA, { variantId, quantity: 5, idempotencyKey: key });
    expect(first.status).toBe(201);
    expect(first.body.data.replayed).toBe(false);
    const second = await inbound(tenantA, { variantId, quantity: 5, idempotencyKey: key }, 200);
    expect(second.status).toBe(200);
    expect(second.body.data.replayed).toBe(true);
    expect(second.body.data.movement.id).toBe(first.body.data.movement.id);
    expect(await variantStock(variantId)).toBe(15);
    expect(await movementCount(tenantA.id, variantId)).toBe(2);
  });
});

describe('concurrencia', () => {
  it('10 entradas paralelas aplican todas sin pérdidas', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        request(app)
          .post(`/api/v1/tenants/${tenantA.id}/inventory/inbound`)
          .set(authedHeaders(tenantA.cookies, true))
          .send({ variantId, quantity: 1, idempotencyKey: `conc-${Date.now()}-${i}` }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await variantStock(variantId)).toBe(20);
    expect(await movementCount(tenantA.id, variantId)).toBe(11);
  });

  it('dos ajustes concurrentes: uno aplica y el otro recibe 409', async () => {
    const { variantId } = await setupProduct(tenantA, 10);
    const check = await Promise.all([
      request(app)
        .post(`/api/v1/tenants/${tenantA.id}/inventory/adjust`)
        .set(authedHeaders(tenantA.cookies, true))
        .send({ variantId, targetStock: 20, reason: 'Conteo A' }),
      request(app)
        .post(`/api/v1/tenants/${tenantA.id}/inventory/adjust`)
        .set(authedHeaders(tenantA.cookies, true))
        .send({ variantId, targetStock: 30, reason: 'Conteo B' }),
    ]);
    const ok = check.filter((r) => r.status === 201);
    const conflict = check.filter((r) => r.status === 409);
    expect(ok).toHaveLength(1);
    expect(conflict).toHaveLength(1);
    expect(conflict[0]?.body.error.code).toBe('STOCK_CONFLICT');
  });
});

describe('historial y alertas', () => {
  it('filtra por tipo, producto y fecha con paginación', async () => {
    const { productId, variantId } = await setupProduct(tenantA, 10);
    await inbound(tenantA, { variantId, quantity: 2 });
    await outbound(tenantA, { variantId, quantity: 1, reason: 'Merma' });
    const byType = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/inventory/movements?type=OUTBOUND`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(byType.body.data.total).toBe(1);
    const byProduct = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/inventory/movements?productId=${productId}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(byProduct.body.data.total).toBe(3);
    const paged = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/inventory/movements?page=2&pageSize=2`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(paged.body.data).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    const future = await request(app)
      .get(
        `/api/v1/tenants/${tenantA.id}/inventory/movements?from=${new Date(Date.now() + 60000).toISOString()}`,
      )
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(future.body.data.total).toBe(0);
  });

  it('reporta sin stock y bajo stock según umbral', async () => {
    const empty = await setupProduct(tenantA, 0);
    const low = await setupProduct(tenantA, 3, { lowStockThreshold: 5 });
    const healthy = await setupProduct(tenantA, 10, { lowStockThreshold: 5 });
    await setupProduct(tenantA, 3);
    const res = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/inventory/alerts`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    const outIds = res.body.data.outOfStock.map((v: { id: string }) => v.id) as string[];
    const lowIds = res.body.data.lowStock.map((v: { id: string }) => v.id) as string[];
    expect(outIds).toContain(empty.variantId);
    expect(lowIds).toContain(low.variantId);
    expect(lowIds).not.toContain(healthy.variantId);
    expect(outIds).not.toContain(low.variantId);
  });
});
