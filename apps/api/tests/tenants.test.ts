import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  authedHeaders,
  cleanIdentityTables,
  parseCookies,
  requireTestDb,
  uniqueEmail,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contraseña-segura-123';

async function registerCookies(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD })
    .expect(201);
  return parseCookies(res);
}

async function createTenant(cookies: Record<string, string>, name: string, slug: string) {
  const res = await request(app)
    .post('/api/v1/tenants')
    .set(authedHeaders(cookies, true))
    .send({ name, slug })
    .expect(201);
  return res.body.data.tenant as { id: string; slug: string };
}

beforeAll(async () => {
  await requireTestDb();
});

beforeEach(async () => {
  await cleanIdentityTables();
});

describe('tenants', () => {
  it('crea un comercio y lista los propios con rol OWNER', async () => {
    const cookies = await registerCookies(uniqueEmail('dueno'));
    const tenant = await createTenant(cookies, 'Mi negocio', 'mi-negocio');
    expect(tenant.slug).toBe('mi-negocio');
    const mine = await request(app)
      .get('/api/v1/tenants/mine')
      .set(authedHeaders(cookies))
      .expect(200);
    expect(mine.body.data.tenants).toHaveLength(1);
    expect(mine.body.data.tenants[0]).toMatchObject({ slug: 'mi-negocio', role: 'OWNER' });
  });

  it('rechaza slugs duplicados o inválidos', async () => {
    const cookies = await registerCookies(uniqueEmail('dueno'));
    await createTenant(cookies, 'Negocio', 'negocio');
    const dup = await request(app)
      .post('/api/v1/tenants')
      .set(authedHeaders(cookies, true))
      .send({ name: 'Otro', slug: 'negocio' })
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
      .send({ name: 'Tienda CBA', status: 'INACTIVE' })
      .expect(200);
    expect(updated.body.data.store).toMatchObject({ name: 'Tienda CBA', status: 'INACTIVE' });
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

describe('memberships', () => {
  it('el OWNER agrega miembros y los lista; el STAFF opera limitado', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const staffEmail = uniqueEmail('empleado');
    await registerCookies(staffEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    expect(added.body.data.membership.role).toBe('STAFF');
    const staffLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(200);
    const staffCookies = parseCookies(staffLogin);
    await request(app)
      .get(`/api/v1/tenants/${tenant.id}/stores`)
      .set(authedHeaders(staffCookies))
      .expect(200);
    const forbiddenStore = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/stores`)
      .set(authedHeaders(staffCookies, true))
      .send({ name: 'X', slug: 'x' })
      .expect(403);
    expect(forbiddenStore.body.error.code).toBe('FORBIDDEN');
    const forbiddenMember = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(staffCookies, true))
      .send({ email: uniqueEmail('otro'), role: 'STAFF' })
      .expect(403);
    expect(forbiddenMember.body.error.code).toBe('FORBIDDEN');
    const forbiddenList = await request(app)
      .get(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(staffCookies))
      .expect(403);
    expect(forbiddenList.body.error.code).toBe('FORBIDDEN');
  });

  it('rechaza miembros duplicados, usuarios inexistentes y roles inválidos', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const staffEmail = uniqueEmail('empleado');
    await registerCookies(staffEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    const dup = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'ADMIN' })
      .expect(409);
    expect(dup.body.error.code).toBe('MEMBERSHIP_EXISTS');
    const ghost = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: uniqueEmail('fantasma'), role: 'STAFF' })
      .expect(404);
    expect(ghost.body.error.code).toBe('USER_NOT_FOUND');
    const badRole = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'SUPER' })
      .expect(400);
    expect(badRole.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('el OWNER cambia roles y da de baja sin modificar la propiedad', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const staffEmail = uniqueEmail('empleado');
    await registerCookies(staffEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    const membershipId = added.body.data.membership.id as string;

    const changed = await request(app)
      .patch(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}`)
      .set(authedHeaders(ownerCookies, true))
      .send({ role: 'ADMIN' })
      .expect(200);
    expect(changed.body.data.membership).toMatchObject({ id: membershipId, role: 'ADMIN' });

    const list = await request(app)
      .get(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies))
      .expect(200);
    const ownerMembership = (
      list.body.data.memberships as Array<{ id: string; role: string }>
    ).find((membership) => membership.role === 'OWNER');
    expect(ownerMembership).toBeDefined();
    const protectedOwner = await request(app)
      .patch(`/api/v1/tenants/${tenant.id}/memberships/${ownerMembership?.id}`)
      .set(authedHeaders(ownerCookies, true))
      .send({ role: 'ADMIN' })
      .expect(422);
    expect(protectedOwner.body.error.code).toBe('MEMBERSHIP_OWNER_PROTECTED');

    await request(app)
      .delete(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}`)
      .set(authedHeaders(ownerCookies, true))
      .expect(200);
    const after = await request(app)
      .get(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies))
      .expect(200);
    expect(
      (after.body.data.memberships as Array<{ id: string }>).some(
        (membership) => membership.id === membershipId,
      ),
    ).toBe(false);
  });

  it('un ADMIN consulta el equipo pero no puede modificarlo', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminEmail = uniqueEmail('admin');
    await registerCookies(adminEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: PASSWORD })
      .expect(200);
    const adminCookies = parseCookies(adminLogin);

    await request(app)
      .get(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(adminCookies))
      .expect(200);
    const forbidden = await request(app)
      .delete(`/api/v1/tenants/${tenant.id}/memberships/${'cualquiera'}`)
      .set(authedHeaders(adminCookies, true))
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
  });

  it('no permite operar sobre membresías de otro tenant', async () => {
    const ownerA = await registerCookies(uniqueEmail('dueno-a'));
    const staffEmail = uniqueEmail('empleado-a');
    await registerCookies(staffEmail);
    const tenantA = await createTenant(ownerA, 'Negocio A', 'negocio-a');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/memberships`)
      .set(authedHeaders(ownerA, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    const membershipA = added.body.data.membership.id as string;

    const ownerB = await registerCookies(uniqueEmail('dueno-b'));
    const tenantB = await createTenant(ownerB, 'Negocio B', 'negocio-b');

    const foreignPatch = await request(app)
      .patch(`/api/v1/tenants/${tenantB.id}/memberships/${membershipA}`)
      .set(authedHeaders(ownerB, true))
      .send({ role: 'ADMIN' })
      .expect(404);
    expect(foreignPatch.body.error.code).toBe('NOT_FOUND');

    await request(app)
      .delete(`/api/v1/tenants/${tenantB.id}/memberships/${membershipA}`)
      .set(authedHeaders(ownerB, true))
      .expect(404);

    const stillThere = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/memberships`)
      .set(authedHeaders(ownerA))
      .expect(200);
    expect(
      (stillThere.body.data.memberships as Array<{ id: string }>).some(
        (membership) => membership.id === membershipA,
      ),
    ).toBe(true);
  });

  it('protege al OWNER en la baja, rechaza roles fuera de ADMIN/STAFF y no cachea', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const staffEmail = uniqueEmail('empleado');
    await registerCookies(staffEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    const membershipId = added.body.data.membership.id as string;

    const ownerRole = await request(app)
      .patch(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}`)
      .set(authedHeaders(ownerCookies, true))
      .send({ role: 'OWNER' })
      .expect(400);
    expect(ownerRole.body.error.code).toBe('VALIDATION_ERROR');

    const list = await request(app)
      .get(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies))
      .expect(200);
    expect(list.headers['cache-control']).toBe('no-store');
    const ownerMembership = (
      list.body.data.memberships as Array<{ id: string; role: string }>
    ).find((membership) => membership.role === 'OWNER');
    const removeOwner = await request(app)
      .delete(`/api/v1/tenants/${tenant.id}/memberships/${ownerMembership?.id}`)
      .set(authedHeaders(ownerCookies, true))
      .expect(422);
    expect(removeOwner.body.error.code).toBe('MEMBERSHIP_OWNER_PROTECTED');

    await request(app).get(`/api/v1/tenants/${tenant.id}/memberships`).expect(401);
    await request(app)
      .patch(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}`)
      .set(authedHeaders(ownerCookies))
      .send({ role: 'ADMIN' })
      .expect(403);
  });
});
