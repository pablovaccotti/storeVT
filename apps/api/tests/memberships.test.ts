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
import { getPrisma } from '../src/lib/prisma.js';
import { PASSWORD, createTenantApiHelpers } from './tenant-api-helpers.js';

const app = createApp();
const { registerCookies, createTenant } = createTenantApiHelpers(app);

beforeAll(async () => {
  await requireTestDb();
});

beforeEach(async () => {
  await cleanIdentityTables();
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

  it('agrega una identidad histórica usando el email normalizado sin reescribirlo', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    const email = uniqueEmail('miembro-historico');
    const historicalEmail = `  ${email.toUpperCase()}  `;
    const historicalUser = await db.user.create({
      data: { email: historicalEmail, passwordHash: 'hash-historico' },
    });
    const usersBefore = await db.user.count();

    const response = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email, role: 'ADMIN' })
      .expect(201);

    expect(response.body.data.membership.user).toMatchObject({
      id: historicalUser.id,
      email: historicalEmail,
    });
    expect(
      await db.membership.findUnique({
        where: { userId_tenantId: { userId: historicalUser.id, tenantId: tenant.id } },
      }),
    ).toMatchObject({ role: 'ADMIN' });
    expect(await db.user.count()).toBe(usersBefore);
    expect((await db.user.findUniqueOrThrow({ where: { id: historicalUser.id } })).email).toBe(
      historicalEmail,
    );
  });

  it('no crea membresía si varias identidades coinciden al normalizar el email', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    const email = uniqueEmail('miembro-ambiguo');
    await db.user.createManyAndReturn({
      data: [
        { email: `  ${email.toUpperCase()}  `, passwordHash: 'hash-1' },
        { email: email.toUpperCase(), passwordHash: 'hash-2' },
      ],
    });
    const usersBefore = await db.user.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, email: true, passwordHash: true },
    });
    const membershipsBefore = await db.membership.count({ where: { tenantId: tenant.id } });
    const grantsBefore = await db.auditLog.count({
      where: { tenantId: tenant.id, action: 'membership.granted' },
    });

    const response = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email, role: 'STAFF' })
      .expect(409);

    expect(response.body.error.code).toBe('EMAIL_IDENTITY_AMBIGUOUS');
    expect(
      await db.user.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, email: true, passwordHash: true },
      }),
    ).toEqual(usersBefore);
    expect(await db.membership.count({ where: { tenantId: tenant.id } })).toBe(membershipsBefore);
    expect(
      await db.auditLog.count({ where: { tenantId: tenant.id, action: 'membership.granted' } }),
    ).toBe(grantsBefore);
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
