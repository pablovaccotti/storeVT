import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  authedHeaders,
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

async function createCategory(
  tenantId: string,
  cookies: Record<string, string>,
  body: Record<string, unknown>,
  expected = 201,
) {
  return request(app)
    .post(`/api/v1/tenants/${tenantId}/categories`)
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
  tenantA = await setupTenant(uniqueEmail('cat-a'), 'cat-a');
  tenantB = await setupTenant(uniqueEmail('cat-b'), 'cat-b');
});

describe('categorías', () => {
  it('crea y lista con valores por defecto', async () => {
    const created = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Electrodomésticos',
      slug: 'electrodomesticos',
    });
    expect(created.body.data.category).toMatchObject({
      name: 'Electrodomésticos',
      slug: 'electrodomesticos',
      parentId: null,
      position: 0,
      isActive: true,
    });
    const listed = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/categories`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(listed.body.data.categories).toHaveLength(1);
  });

  it('crea subcategorías anidadas', async () => {
    const parent = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Climatización',
      slug: 'climatizacion',
    });
    const child = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Ventiladores',
      slug: 'ventiladores',
      parentId: parent.body.data.category.id as string,
    });
    expect(child.body.data.category.parentId).toBe(parent.body.data.category.id);
  });

  it('valida nombre, slug y cuerpo de actualización', async () => {
    const badSlug = await createCategory(
      tenantA.id,
      tenantA.cookies,
      { name: 'X', slug: 'Mal Slug!' },
      400,
    );
    expect(badSlug.body.error.code).toBe('VALIDATION_ERROR');
    const cat = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Cocina',
      slug: 'cocina',
    });
    const emptyUpdate = await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/categories/${cat.body.data.category.id as string}`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({})
      .expect(400);
    expect(emptyUpdate.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('el slug es único por comercio pero se repite entre comercios', async () => {
    await createCategory(tenantA.id, tenantA.cookies, { name: 'Cocina', slug: 'cocina' });
    const dup = await createCategory(
      tenantA.id,
      tenantA.cookies,
      { name: 'Otra', slug: 'cocina' },
      409,
    );
    expect(dup.body.error.code).toBe('CATEGORY_SLUG_TAKEN');
    await createCategory(tenantB.id, tenantB.cookies, { name: 'Cocina', slug: 'cocina' });
  });

  it('actualiza, mueve a raíz y elimina hojas', async () => {
    const parent = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Hogar',
      slug: 'hogar',
    });
    const parentId = parent.body.data.category.id as string;
    const child = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Limpieza',
      slug: 'limpieza',
      parentId,
    });
    const childId = child.body.data.category.id as string;
    const toRoot = await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/categories/${childId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ parentId: null, position: 5 })
      .expect(200);
    expect(toRoot.body.data.category).toMatchObject({ parentId: null, position: 5 });
    await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/categories/${childId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .expect(200);
    const listed = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/categories`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(listed.body.data.categories.map((c: { id: string }) => c.id)).not.toContain(childId);
  });

  it('no elimina categorías con hijas ni crea ciclos', async () => {
    const parent = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Hogar',
      slug: 'hogar',
    });
    const parentId = parent.body.data.category.id as string;
    const child = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Limpieza',
      slug: 'limpieza',
      parentId,
    });
    const childId = child.body.data.category.id as string;
    const blocked = await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/categories/${parentId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .expect(409);
    expect(blocked.body.error.code).toBe('CATEGORY_HAS_CHILDREN');
    const cycle = await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/categories/${parentId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ parentId: childId })
      .expect(400);
    expect(cycle.body.error.code).toBe('CATEGORY_CYCLE');
    const selfParent = await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/categories/${parentId}`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ parentId: parentId })
      .expect(400);
    expect(selfParent.body.error.code).toBe('CATEGORY_CYCLE');
  });
});

describe('aislamiento y roles de categorías', () => {
  it('el STAFF lee pero no muta; otro comercio recibe 404', async () => {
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
    await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/categories`)
      .set(authedHeaders(staffCookies))
      .expect(200);
    const forbidden = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/categories`)
      .set(authedHeaders(staffCookies, true))
      .send({ name: 'X', slug: 'x' })
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const headersB = authedHeaders(tenantB.cookies, true);
    await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/categories`)
      .set(authedHeaders(tenantB.cookies))
      .expect(404);
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/categories`)
      .set(headersB)
      .send({ name: 'Intrusa', slug: 'intrusa' })
      .expect(404);
    await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/categories/cualquiera`)
      .set(headersB)
      .send({ name: 'Hack' })
      .expect(404);
    await request(app)
      .delete(`/api/v1/tenants/${tenantA.id}/categories/cualquiera`)
      .set(headersB)
      .expect(404);
  });

  it('el padre debe pertenecer al mismo comercio', async () => {
    const parent = await createCategory(tenantA.id, tenantA.cookies, {
      name: 'Hogar',
      slug: 'hogar',
    });
    const foreign = await createCategory(
      tenantB.id,
      tenantB.cookies,
      {
        name: 'Ajena',
        slug: 'ajena',
        parentId: parent.body.data.category.id as string,
      },
      404,
    );
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });
});
