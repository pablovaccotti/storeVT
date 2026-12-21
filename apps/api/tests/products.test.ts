import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  authedHeaders,
  cleanIdentityTables,
  parseCookies,
  requireTestDb,
  testRunId,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

const uploadDir = await mkdtemp(path.join(tmpdir(), `storevt-${testRunId()}-uploads-`));
process.env['UPLOAD_DIR'] = uploadDir;

const app = createApp();
const PASSWORD = 'contraseña-segura-123';
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

async function setupCategory(
  tenantId: string,
  cookies: Record<string, string>,
  name: string,
  slug: string,
): Promise<string> {
  const res = await request(app)
    .post(`/api/v1/tenants/${tenantId}/categories`)
    .set(authedHeaders(cookies, true))
    .send({ name, slug })
    .expect(201);
  return res.body.data.category.id as string;
}

function productPayload(categoryIds: string[] = []) {
  return {
    name: 'Ventilador Turbo',
    slug: `ventilador-turbo-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
    description: 'Ventilador de pie 3 velocidades',
    brand: 'Nacional',
    status: 'DRAFT',
    categoryIds,
    variants: [
      { name: 'Blanco 110V', sku: `VT-B-${Date.now()}`, price: '1500.00', stock: 10 },
      {
        name: 'Negro 220V',
        sku: `VT-N-${Date.now()}`,
        price: '1200.00',
        compareAtPrice: '1500.00',
        stock: 0,
      },
    ],
  };
}

async function createProduct(
  tenantId: string,
  cookies: Record<string, string>,
  body: Record<string, unknown>,
  expected = 201,
) {
  return request(app)
    .post(`/api/v1/tenants/${tenantId}/products`)
    .set(authedHeaders(cookies, true))
    .send(body)
    .expect(expected);
}

let tenantA: TenantRef;
let tenantB: TenantRef;

beforeAll(async () => {
  await requireTestDb();
});

beforeEach(async () => {
  await cleanIdentityTables();
  tenantA = await setupTenant(uniqueEmail('prod-a'), 'prod-a');
  tenantB = await setupTenant(uniqueEmail('prod-b'), 'prod-b');
});

afterAll(async () => {
  await rm(uploadDir, { recursive: true });
});

describe('productos', () => {
  it('crea con variantes y categorías, calcula minPrice', async () => {
    const categoryId = await setupCategory(tenantA.id, tenantA.cookies, 'Clima', 'clima');
    const created = await createProduct(tenantA.id, tenantA.cookies, productPayload([categoryId]));
    const product = created.body.data.product;
    expect(product.variants).toHaveLength(2);
    expect(Number(product.minPrice)).toBe(1200);
    expect(product.categories).toHaveLength(1);
    const listed = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(listed.body.data.total).toBe(1);
  });

  it('valida variantes, precios y categorías', async () => {
    const noVariants = await createProduct(
      tenantA.id,
      tenantA.cookies,
      { ...productPayload(), variants: [] },
      400,
    );
    expect(noVariants.body.error.code).toBe('VALIDATION_ERROR');
    const badPrice = await createProduct(
      tenantA.id,
      tenantA.cookies,
      {
        ...productPayload(),
        variants: [{ name: 'X', sku: 'X-1', price: '10.001', stock: 0 }],
      },
      400,
    );
    expect(badPrice.body.error.code).toBe('VALIDATION_ERROR');
    const badCompare = await createProduct(
      tenantA.id,
      tenantA.cookies,
      {
        ...productPayload(),
        variants: [{ name: 'X', sku: 'X-2', price: '100.00', compareAtPrice: '50.00', stock: 0 }],
      },
      400,
    );
    expect(badCompare.body.error.code).toBe('VALIDATION_ERROR');
    const foreignCategory = await setupCategory(tenantB.id, tenantB.cookies, 'Ajena', 'ajena');
    const foreign = await createProduct(
      tenantA.id,
      tenantA.cookies,
      productPayload([foreignCategory]),
      404,
    );
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });

  it('slug y SKU únicos por comercio', async () => {
    const payload = productPayload();
    await createProduct(tenantA.id, tenantA.cookies, payload);
    const dupSlug = await createProduct(
      tenantA.id,
      tenantA.cookies,
      { ...productPayload(), slug: payload.slug },
      409,
    );
    expect(dupSlug.body.error.code).toBe('PRODUCT_SLUG_TAKEN');
    const dupSku = await createProduct(
      tenantA.id,
      tenantA.cookies,
      {
        ...productPayload(),
        variants: [{ name: 'Otra', sku: payload.variants[0].sku, price: '10.00', stock: 0 }],
      },
      409,
    );
    expect(dupSku.body.error.code).toBe('VARIANT_SKU_TAKEN');
    // Mismo slug en otro comercio: permitido.
    await createProduct(tenantB.id, tenantB.cookies, { ...productPayload(), slug: payload.slug });
  });

  it('lista con búsqueda, filtros, orden y paginación', async () => {
    const catId = await setupCategory(tenantA.id, tenantA.cookies, 'Cocina', 'cocina');
    const cheap = await createProduct(tenantA.id, tenantA.cookies, {
      ...productPayload([catId]),
      name: 'Pava Eléctrica',
      status: 'PUBLISHED',
      variants: [{ name: 'Única', sku: `PV-${Date.now()}`, price: '500.00', stock: 3 }],
    });
    expect(Number(cheap.body.data.product.minPrice)).toBe(500);
    await createProduct(tenantA.id, tenantA.cookies, {
      ...productPayload(),
      name: 'Cafetera Express',
      status: 'PUBLISHED',
      variants: [{ name: 'Única', sku: `CF-${Date.now()}`, price: '3000.00', stock: 1 }],
    });
    const search = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products?search=pava`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(search.body.data.total).toBe(1);
    const byStatus = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products?status=PUBLISHED`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(byStatus.body.data.total).toBe(2);
    const byCategory = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products?categoryId=${catId}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(byCategory.body.data.total).toBe(1);
    const ordered = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products?status=PUBLISHED&order=price_asc`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(Number(ordered.body.data.items[0].minPrice)).toBe(500);
    const paged = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products?status=PUBLISHED&page=2&pageSize=1`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(paged.body.data).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    expect(paged.body.data.items).toHaveLength(1);
  });

  it('actualiza estado y categorías; elimina el producto', async () => {
    const created = await createProduct(tenantA.id, tenantA.cookies, productPayload());
    const productId = created.body.data.product.id as string;
    const catId = await setupCategory(tenantA.id, tenantA.cookies, 'Ofertas', 'ofertas');
    const updated = await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/products/${productId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ status: 'PUBLISHED', categoryIds: [catId] })
      .expect(200);
    expect(updated.body.data.product.status).toBe('PUBLISHED');
    expect(updated.body.data.product.categories).toHaveLength(1);
    await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/products/${productId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .expect(200);
    await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products/${productId}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(404);
  });

  it('el STAFF no muta y otro comercio recibe 404', async () => {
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
    const forbidden = await createProduct(tenantA.id, staffCookies, productPayload(), 403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    const created = await createProduct(tenantA.id, tenantA.cookies, productPayload());
    const productId = created.body.data.product.id as string;
    await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products/${productId}`)
      .set(authedHeaders(tenantB.cookies))
      .expect(404);
    await createProduct(tenantA.id, tenantB.cookies, productPayload(), 404);
  });
});

describe('variantes', () => {
  it('agrega, actualiza precio (minPrice) y bloquea borrado con stock', async () => {
    const created = await createProduct(tenantA.id, tenantA.cookies, productPayload());
    const productId = created.body.data.product.id as string;
    const added = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products/${productId}/variants`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ name: 'Roja', sku: `VT-R-${Date.now()}`, price: '900.00', stock: 0 })
      .expect(201);
    const variantId = added.body.data.variant.id as string;
    const detail = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products/${productId}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(Number(detail.body.data.product.minPrice)).toBe(900);
    const badCompare = await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/products/${productId}/variants/${variantId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ compareAtPrice: '100.00' })
      .expect(400);
    expect(badCompare.body.error.code).toBe('VALIDATION_ERROR');
    const withStock = created.body.data.product.variants.find(
      (v: { stock: number }) => v.stock > 0,
    ) as { id: string };
    const blocked = await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/products/${productId}/variants/${withStock.id}`)
      .set(authedHeaders(tenantA.cookies, true))
      .expect(409);
    expect(blocked.body.error.code).toBe('VARIANT_HAS_STOCK');
    await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/products/${productId}/variants/${variantId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .expect(200);
  });
});

describe('imágenes', () => {
  it('sube, valida y elimina imágenes del propio comercio', async () => {
    const created = await createProduct(tenantA.id, tenantA.cookies, productPayload());
    const productId = created.body.data.product.id as string;
    const uploaded = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products/${productId}/images`)
      .set(authedHeaders(tenantA.cookies, true))
      .attach('image', PNG_1PX, { filename: 'foto.png', contentType: 'image/png' })
      .expect(201);
    const image = uploaded.body.data.image;
    expect(image.path.startsWith(`uploads/${tenantA.id}/`)).toBe(true);
    const badMime = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products/${productId}/images`)
      .set(authedHeaders(tenantA.cookies, true))
      .attach('image', Buffer.from('no-es-imagen'), {
        filename: 'doc.txt',
        contentType: 'text/plain',
      })
      .expect(400);
    expect(badMime.body.error.code).toBe('INVALID_IMAGE');
    await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/products/${productId}/images/${image.id as string}`)
      .set(authedHeaders(tenantA.cookies, true))
      .expect(200);
    const detail = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/products/${productId}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(detail.body.data.product.images).toHaveLength(0);
  });

  it('otro comercio no sube imágenes ajenas (404)', async () => {
    const created = await createProduct(tenantA.id, tenantA.cookies, productPayload());
    const productId = created.body.data.product.id as string;
    await request(app)
      .post(`/api/v1/tenants/${tenantB.id}/products/${productId}/images`)
      .set(authedHeaders(tenantB.cookies, true))
      .attach('image', PNG_1PX, { filename: 'foto.png', contentType: 'image/png' })
      .expect(404);
  });
});
