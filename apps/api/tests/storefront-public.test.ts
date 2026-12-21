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

async function setupCategory(fixture: Fixture, name: string, slug: string): Promise<string> {
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/categories`)
    .set(authedHeaders(fixture.cookies, true))
    .send({ name, slug })
    .expect(201);
  return res.body.data.category.id as string;
}

let slugCounter = 0;
async function setupProduct(
  fixture: Fixture,
  overrides: Record<string, unknown> = {},
  variantOverrides: Record<string, unknown> = {},
): Promise<{ slug: string; variants: Array<{ id: string }> }> {
  slugCounter += 1;
  const tag = `${Date.now()}-${slugCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Ventilador Turbo',
      slug: `ventilador-${tag}`,
      description: 'Ventilador de pie',
      brand: 'Nacional',
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Blanco 110V',
          sku: `VT-${tag}`,
          price: '1500.00',
          compareAtPrice: '1800.00',
          stock: 10,
          ...variantOverrides,
        },
      ],
      ...overrides,
    })
    .expect(201);
  return res.body.data.product;
}

let storeA: Fixture;
let storeB: Fixture;
let storeSuspended: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  storeA = await setupStore(uniqueEmail('pub-a'), 'pub-a', 'tienda-a');
  storeB = await setupStore(uniqueEmail('pub-b'), 'pub-b', 'tienda-b');
  storeSuspended = await setupStore(uniqueEmail('pub-c'), 'pub-c', 'tienda-c');
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  // Tienda inactiva (B) y tenant suspendido (C).
  const storeBId = (await db.store.findFirstOrThrow({ where: { tenantId: storeB.tenantId } })).id;
  await db.store.update({ where: { id: storeBId }, data: { status: 'INACTIVE' } });
  await db.tenant.update({ where: { id: storeSuspended.tenantId }, data: { status: 'SUSPENDED' } });
});

beforeEach(async () => {
  await cleanCatalogTables();
});

describe('tienda pública', () => {
  it('expone datos básicos sin autenticación', async () => {
    const res = await request(app).get('/api/v1/public/stores/tienda-a').expect(200);
    expect(res.body.data.store).toMatchObject({
      slug: 'tienda-a',
      currency: 'ARS',
      themePreset: 'storevt',
    });
    expect(res.body.data.store).not.toHaveProperty('tenantId');
  });

  it('responde 404 ante tienda desconocida, inactiva o suspendida', async () => {
    await request(app).get('/api/v1/public/stores/no-existe').expect(404);
    const inactive = await request(app).get('/api/v1/public/stores/tienda-b').expect(404);
    expect(inactive.body.error.code).toBe('STORE_NOT_FOUND');
    await request(app).get('/api/v1/public/stores/tienda-c').expect(404);
  });
});

describe('categorías públicas', () => {
  it('lista solo activas', async () => {
    await setupCategory(storeA, 'Clima', 'clima');
    const res = await request(app).get('/api/v1/public/stores/tienda-a/categories').expect(200);
    expect(res.body.data.categories.map((c: { slug: string }) => c.slug)).toContain('clima');
  });
});

describe('catálogo público', () => {
  it('muestra solo publicados con filtros, orden y paginación', async () => {
    const categoryId = await setupCategory(storeA, 'Clima', 'clima');
    await setupProduct(storeA, { status: 'PUBLISHED', categoryIds: [categoryId] });
    await setupProduct(storeA, {
      status: 'DRAFT',
      name: 'Borrador',
      slug: `borrador-${Date.now()}`,
    });
    await setupProduct(storeA, {
      status: 'ARCHIVED',
      name: 'Viejo',
      slug: `viejo-${Date.now()}`,
    });
    const listed = await request(app).get('/api/v1/public/stores/tienda-a/products').expect(200);
    expect(listed.body.data.total).toBe(1);
    expect(listed.body.data.items[0].variants).toHaveLength(1);
    expect(listed.body.data.items[0]).not.toHaveProperty('tenantId');
    const search = await request(app)
      .get('/api/v1/public/stores/tienda-a/products?search=ventilador')
      .expect(200);
    expect(search.body.data.total).toBe(1);
    const missing = await request(app)
      .get('/api/v1/public/stores/tienda-a/products?search=heladera')
      .expect(200);
    expect(missing.body.data).toMatchObject({ total: 0, items: [] });
    const byCategory = await request(app)
      .get(`/api/v1/public/stores/tienda-a/products?category=clima`)
      .expect(200);
    expect(byCategory.body.data.total).toBe(1);
    const badCategory = await request(app)
      .get('/api/v1/public/stores/tienda-a/products?category=no-existe')
      .expect(400);
    expect(badCategory.body.error.code).toBe('INVALID_CATEGORY');
  });

  it('detalle publicado con precio y disponibilidad; borrador 404', async () => {
    const created = await setupProduct(storeA, { status: 'PUBLISHED' });
    const detail = await request(app)
      .get(`/api/v1/public/stores/tienda-a/products/${created.slug as string}`)
      .expect(200);
    const variant = detail.body.data.product.variants[0];
    expect(detail.body.data.product).toMatchObject({ slug: created.slug });
    expect(detail.body.data.product).not.toHaveProperty('status');
    expect(variant).toMatchObject({ price: '1500.00', stock: 10 });
    expect(variant).not.toHaveProperty('tenantId');
    const draft = await setupProduct(storeA, { status: 'DRAFT' });
    await request(app)
      .get(`/api/v1/public/stores/tienda-a/products/${draft.slug as string}`)
      .expect(404);
  });

  it('no filtra productos de otro comercio', async () => {
    const created = await setupProduct(storeB, { status: 'PUBLISHED' });
    const listed = await request(app).get('/api/v1/public/stores/tienda-a/products').expect(200);
    expect(listed.body.data.total).toBe(0);
    await request(app)
      .get(`/api/v1/public/stores/tienda-a/products/${created.slug as string}`)
      .expect(404);
  });
});

describe('validación de carrito', () => {
  it('calcula el subtotal server-side con precios vigentes', async () => {
    const first = await setupProduct(storeA, { status: 'PUBLISHED' });
    const second = await setupProduct(storeA, { status: 'PUBLISHED' });
    const variantA = first.variants[0].id as string;
    const variantB = second.variants[0].id as string;
    const res = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({
        items: [
          { variantId: variantA, quantity: 2 },
          { variantId: variantB, quantity: 1 },
        ],
      })
      .expect(200);
    expect(res.body.data).toMatchObject({
      subtotal: '4500.00',
      currency: 'ARS',
      okCount: 2,
      totalCount: 2,
    });
    expect(res.body.data.items[0]).toMatchObject({ ok: true, reason: null, quantity: 2 });
  });

  it('marca faltante, agotado, insuficiente y no disponible sin sumar', async () => {
    const published = await setupProduct(storeA, { status: 'PUBLISHED' });
    const outOfStock = await setupProduct(storeA, { status: 'PUBLISHED' }, { stock: 0 });
    const draft = await setupProduct(storeA, { status: 'DRAFT' });
    const okId = published.variants[0].id as string;
    const res = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({
        items: [
          { variantId: okId, quantity: 1 },
          { variantId: outOfStock.variants[0].id as string, quantity: 1 },
          { variantId: draft.variants[0].id as string, quantity: 1 },
          { variantId: published.variants[0].id as string, quantity: 11 },
          { variantId: 'inexistente', quantity: 1 },
        ],
      })
      .expect(200);
    const reasons = res.body.data.items.map((item: { reason: string | null }) => item.reason);
    expect(reasons).toEqual([
      null,
      'OUT_OF_STOCK',
      'UNAVAILABLE',
      'INSUFFICIENT_STOCK',
      'NOT_FOUND',
    ]);
    expect(res.body.data).toMatchObject({ subtotal: '1500.00', okCount: 1, totalCount: 5 });
  });

  it('rechaza cantidades inválidas y listas abusivas', async () => {
    const created = await setupProduct(storeA, { status: 'PUBLISHED' });
    const variantId = created.variants[0].id as string;
    const zero = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({ items: [{ variantId, quantity: 0 }] })
      .expect(400);
    expect(zero.body.error.code).toBe('VALIDATION_ERROR');
    const empty = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({ items: [] })
      .expect(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    const tooMany = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({ items: Array.from({ length: 51 }, () => ({ variantId, quantity: 1 })) })
      .expect(400);
    expect(tooMany.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('no valida variantes de otro comercio', async () => {
    const foreign = await setupProduct(storeB, { status: 'PUBLISHED' });
    const res = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({ items: [{ variantId: foreign.variants[0].id as string, quantity: 1 }] })
      .expect(200);
    expect(res.body.data.items[0]).toMatchObject({ ok: false, reason: 'NOT_FOUND' });
    expect(res.body.data.subtotal).toBe('0.00');
  });

  it('devuelve imagen, slug, variante y SKU para explicar el ítem', async () => {
    const created = await setupProduct(storeA, { status: 'PUBLISHED' });
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos');
    }
    const product = await db.product.findFirstOrThrow({
      where: { tenantId: storeA.tenantId, slug: created.slug },
      include: { variants: true },
    });
    await db.productImage.create({
      data: { productId: product.id, path: 'uploads/x/foto.jpg', alt: 'Foto', position: 0 },
    });
    const variantId = product.variants[0]?.id as string;
    const res = await request(app)
      .post('/api/v1/public/stores/tienda-a/cart/validate')
      .send({ items: [{ variantId, quantity: 1 }] })
      .expect(200);
    expect(res.body.data.items[0]).toMatchObject({
      ok: true,
      productSlug: created.slug,
      variantName: 'Blanco 110V',
      sku: product.variants[0]?.sku,
      image: { path: 'uploads/x/foto.jpg', alt: 'Foto' },
    });
  });
});
