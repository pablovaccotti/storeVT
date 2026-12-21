import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  authedHeaders,
  cleanIdentityTables,
  requireTestDb,
  testRunId,
  uniqueEmail,
} from './helpers.js';
import { createTenantApiHelpers } from './tenant-api-helpers.js';

// Cada archivo de la suite tiene su propio registro de módulos y, con él, su
// propio limiter de /auth/register (20/min). Esta suite registra poco más de
// media docena de usuarios, así que nunca se acerca al límite. Las pruebas de
// membresías se separaron en archivos propios por la misma razón.
const app = createApp();
const { registerCookies, createTenant } = createTenantApiHelpers(app);

beforeAll(async () => {
  await requireTestDb();
});

beforeEach(async () => {
  await cleanIdentityTables();
});

describe('tenants', () => {
  it('crea un comercio y lista los propios con rol OWNER', async () => {
    const cookies = await registerCookies(uniqueEmail('dueno'));
    const expectedSlug = `storevt-${testRunId()}-mi-negocio`;
    const tenant = await createTenant(cookies, 'Mi negocio', expectedSlug);
    expect(tenant.slug).toBe(expectedSlug);
    const mine = await request(app)
      .get('/api/v1/tenants/mine')
      .set(authedHeaders(cookies))
      .expect(200);
    expect(mine.body.data.tenants).toHaveLength(1);
    expect(mine.body.data.tenants[0]).toMatchObject({ slug: expectedSlug, role: 'OWNER' });
  });

  it('rechaza slugs duplicados o inválidos', async () => {
    const cookies = await registerCookies(uniqueEmail('dueno'));
    const tenant = await createTenant(cookies, 'Negocio', 'negocio');
    const dup = await request(app)
      .post('/api/v1/tenants')
      .set(authedHeaders(cookies, true))
      .send({ name: 'Otro', slug: tenant.slug })
      .expect(409);
    expect(dup.body.error.code).toBe('TENANT_SLUG_TAKEN');
    const bad = await request(app)
      .post('/api/v1/tenants')
      .set(authedHeaders(cookies, true))
      .send({ name: 'Otro', slug: 'Slug Con Espacios!' })
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('stores', () => {
  it('crea, lista y actualiza tiendas del propio comercio', async () => {
    const cookies = await registerCookies(uniqueEmail('dueno'));
    const tenant = await createTenant(cookies, 'Negocio', 'negocio');
    const created = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/stores`)
      .set(authedHeaders(cookies, true))
      .send({ name: 'Tienda', slug: 'tienda' })
      .expect(201);
    expect(created.body.data.store).toMatchObject({ slug: 'tienda', status: 'ACTIVE' });
    const listed = await request(app)
      .get(`/api/v1/tenants/${tenant.id}/stores`)
      .set(authedHeaders(cookies))
      .expect(200);
    expect(listed.body.data.stores).toHaveLength(1);
    const updated = await request(app)
      .patch(`/api/v1/tenants/${tenant.id}/stores/${created.body.data.store.id}`)
      .set(authedHeaders(cookies, true))
      .send({ name: 'Tienda CBA', status: 'INACTIVE', themePreset: 'emerald' })
      .expect(200);
    expect(updated.body.data.store).toMatchObject({
      name: 'Tienda CBA',
      status: 'INACTIVE',
      themePreset: 'emerald',
    });
    const invalidTheme = await request(app)
      .patch(`/api/v1/tenants/${tenant.id}/stores/${created.body.data.store.id}`)
      .set(authedHeaders(cookies, true))
      .send({ themePreset: 'css-libre' })
      .expect(400);
    expect(invalidTheme.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('permite el mismo slug en comercios distintos pero no duplicado', async () => {
    const cookiesA = await registerCookies(uniqueEmail('a'));
    const cookiesB = await registerCookies(uniqueEmail('b'));
    const tenantA = await createTenant(cookiesA, 'A', 'comercio-a');
    const tenantB = await createTenant(cookiesB, 'B', 'comercio-b');
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(authedHeaders(cookiesA, true))
      .send({ name: 'Tienda', slug: 'tienda' })
      .expect(201);
    await request(app)
      .post(`/api/v1/tenants/${tenantB.id}/stores`)
      .set(authedHeaders(cookiesB, true))
      .send({ name: 'Tienda', slug: 'tienda' })
      .expect(201);
    const dup = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(authedHeaders(cookiesA, true))
      .send({ name: 'Otra', slug: 'tienda' })
      .expect(409);
    expect(dup.body.error.code).toBe('STORE_SLUG_TAKEN');
  });
});
