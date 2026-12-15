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

describe('memberships: transferencia de propiedad', () => {
  it('transfiere la propiedad a un ADMIN y deja un solo OWNER', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminEmail = uniqueEmail('admin');
    await registerCookies(adminEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    const membershipId = added.body.data.membership.id as string;

    const mismatch = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: uniqueEmail('otra') })
      .expect(422);
    expect(mismatch.body.error.code).toBe('OWNERSHIP_CONFIRMATION_MISMATCH');

    const transferred = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail })
      .expect(200);
    expect(transferred.body.data.membership).toMatchObject({ id: membershipId, role: 'OWNER' });

    const list = await request(app)
      .get(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies))
      .expect(200);
    const roles = list.body.data.memberships as Array<{ id: string; role: string }>;
    expect(roles.filter((membership) => membership.role === 'OWNER')).toHaveLength(1);
    expect(roles.find((membership) => membership.id === membershipId)?.role).toBe('OWNER');

    // El dueño anterior quedó como ADMIN y ya no puede volver a transferir.
    await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail })
      .expect(403);

    const db = getPrisma();
    expect(db).not.toBeNull();
    if (!db) {
      return;
    }
    const event = await db.auditLog.findFirst({
      where: {
        tenantId: tenant.id,
        action: 'membership.ownership_transferred',
        entityId: membershipId,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(event).not.toBeNull();
    expect(event?.actorUserId).toBeDefined();
    expect(event?.tenantId).toBe(tenant.id);
    expect(event?.entity).toBe('Membership');
    expect(event?.metadata).toMatchObject({
      previousOwnerUserId: expect.any(String),
      newOwnerUserId: expect.any(String),
    });
  });

  it('rechaza dos transferencias simultáneas al mismo ADMIN y conserva un solo OWNER', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminEmail = uniqueEmail('admin');
    await registerCookies(adminEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    const membershipId = added.body.data.membership.id as string;

    const [first, second] = await Promise.all([
      request(app)
        .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
        .set(authedHeaders(ownerCookies, true))
        .send({ email: adminEmail }),
      request(app)
        .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
        .set(authedHeaders(ownerCookies, true))
        .send({ email: adminEmail }),
    ]);

    expect([first.status, second.status].filter((status) => status === 200)).toHaveLength(1);
    expect([first.status, second.status].filter((status) => status !== 200).length).toBe(1);
    expect(
      [first, second].some((response) =>
        ['OWNERSHIP_CONFLICT', 'OWNERSHIP_TARGET_NOT_ADMIN', 'OWNERSHIP_ACTOR_NOT_OWNER'].includes(
          response.body.error?.code,
        ),
      ),
    ).toBe(true);

    const db = getPrisma();
    expect(db).not.toBeNull();
    if (!db) {
      return;
    }
    const ownerCount = await db.membership.count({
      where: { tenantId: tenant.id, role: 'OWNER' },
    });
    expect(ownerCount).toBe(1);
    const transferEvents = await db.auditLog.count({
      where: {
        tenantId: tenant.id,
        action: 'membership.ownership_transferred',
      },
    });
    expect(transferEvents).toBe(1);
  });

  it('permite una sola transferencia concurrente a dos ADMIN distintos', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminAEmail = uniqueEmail('admin-a');
    const adminBEmail = uniqueEmail('admin-b');
    await registerCookies(adminAEmail);
    await registerCookies(adminBEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');

    const addedA = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminAEmail, role: 'ADMIN' })
      .expect(201);
    const addedB = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminBEmail, role: 'ADMIN' })
      .expect(201);
    const membershipAId = addedA.body.data.membership.id as string;
    const membershipBId = addedB.body.data.membership.id as string;

    const [first, second] = await Promise.all([
      request(app)
        .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipAId}/ownership`)
        .set(authedHeaders(ownerCookies, true))
        .send({ email: adminAEmail }),
      request(app)
        .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipBId}/ownership`)
        .set(authedHeaders(ownerCookies, true))
        .send({ email: adminBEmail }),
    ]);

    expect([first.status, second.status].filter((status) => status === 200)).toHaveLength(1);
    expect([first.status, second.status].filter((status) => status !== 200).length).toBe(1);

    const db = getPrisma();
    expect(db).not.toBeNull();
    if (!db) {
      return;
    }
    const owners = await db.membership.findMany({
      where: { tenantId: tenant.id, role: 'OWNER' },
      select: { id: true },
    });
    expect(owners).toHaveLength(1);
  });

  it('rechaza transferencias hacia miembros de otro tenant', async () => {
    const ownerA = await registerCookies(uniqueEmail('dueno-a'));
    const tenantA = await createTenant(ownerA, 'Negocio A', 'negocio-a');

    const ownerB = await registerCookies(uniqueEmail('dueno-b'));
    const adminBEmail = uniqueEmail('admin-b');
    await registerCookies(adminBEmail);
    const tenantB = await createTenant(ownerB, 'Negocio B', 'negocio-b');
    const addedB = await request(app)
      .post(`/api/v1/tenants/${tenantB.id}/memberships`)
      .set(authedHeaders(ownerB, true))
      .send({ email: adminBEmail, role: 'ADMIN' })
      .expect(201);
    const foreignMembershipId = addedB.body.data.membership.id as string;

    const response = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/memberships/${foreignMembershipId}/ownership`)
      .set(authedHeaders(ownerA, true))
      .send({ email: adminBEmail })
      .expect(404);

    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('rechaza transferencia por ADMIN y STAFF', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminEmail = uniqueEmail('admin');
    const staffEmail = uniqueEmail('staff');
    await registerCookies(adminEmail);
    await registerCookies(staffEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');

    const addedAdmin = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminEmail, password: PASSWORD })
      .expect(200);
    const staffLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(200);

    const targetMembershipId = addedAdmin.body.data.membership.id as string;
    const adminResponse = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${targetMembershipId}/ownership`)
      .set(authedHeaders(parseCookies(adminLogin), true))
      .send({ email: adminEmail })
      .expect(403);
    const staffResponse = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${targetMembershipId}/ownership`)
      .set(authedHeaders(parseCookies(staffLogin), true))
      .send({ email: adminEmail })
      .expect(403);

    expect(adminResponse.body.error.code).toBe('FORBIDDEN');
    expect(staffResponse.body.error.code).toBe('FORBIDDEN');
  });

  it('rechaza transferencia sin CSRF y con CSRF inválido', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminEmail = uniqueEmail('admin');
    await registerCookies(adminEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    const membershipId = added.body.data.membership.id as string;

    const withoutCsrf = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
      .set(authedHeaders(ownerCookies))
      .send({ email: adminEmail })
      .expect(403);
    expect(withoutCsrf.body.error.code).toBe('CSRF_INVALID');

    const invalidCsrf = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
      .set({
        ...authedHeaders(ownerCookies),
        'x-csrf-token': 'csrf-invalido',
      })
      .send({ email: adminEmail })
      .expect(403);
    expect(invalidCsrf.body.error.code).toBe('CSRF_INVALID');
  });

  it('maneja concurrencia entre cambio de rol y transferencia', async () => {
    const ownerCookies = await registerCookies(uniqueEmail('dueno'));
    const adminEmail = uniqueEmail('admin');
    await registerCookies(adminEmail);
    const tenant = await createTenant(ownerCookies, 'Negocio', 'negocio');
    const added = await request(app)
      .post(`/api/v1/tenants/${tenant.id}/memberships`)
      .set(authedHeaders(ownerCookies, true))
      .send({ email: adminEmail, role: 'ADMIN' })
      .expect(201);
    const membershipId = added.body.data.membership.id as string;

    const [roleResponse, transferResponse] = await Promise.all([
      request(app)
        .patch(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}`)
        .set(authedHeaders(ownerCookies, true))
        .send({ role: 'STAFF' }),
      request(app)
        .post(`/api/v1/tenants/${tenant.id}/memberships/${membershipId}/ownership`)
        .set(authedHeaders(ownerCookies, true))
        .send({ email: adminEmail }),
    ]);

    expect(
      roleResponse.status === 200 || roleResponse.status === 422 || roleResponse.status === 409,
    ).toBe(true);
    expect(
      transferResponse.status === 200 ||
        transferResponse.status === 422 ||
        transferResponse.status === 409,
    ).toBe(true);
    expect(roleResponse.status === 200 && transferResponse.status === 200).toBe(false);

    const db = getPrisma();
    expect(db).not.toBeNull();
    if (!db) {
      return;
    }
    const ownerCount = await db.membership.count({
      where: { tenantId: tenant.id, role: 'OWNER' },
    });
    expect(ownerCount).toBe(1);
  });
});
