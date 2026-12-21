import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  authedHeaders,
  cleanIdentityTables,
  parseCookies,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

// Suite de aislamiento multi-tenant (Fase 2c, D08): el tenant B no puede leer
// ni modificar nada del tenant A por ningún endpoint, y viceversa.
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
  await request(app)
    .post(`/api/v1/tenants/${res.body.data.tenant.id}/stores`)
    .set(authedHeaders(cookies, true))
    .send({ name: 'Tienda', slug: 'tienda' })
    .expect(201);
  return {
    id: res.body.data.tenant.id as string,
    cookies,
  };
}

let tenantA: TenantRef;
let tenantB: TenantRef;
let storeAId = '';

beforeAll(async () => {
  await requireTestDb();
});

beforeEach(async () => {
  await cleanIdentityTables();
  tenantA = await setupTenant(uniqueEmail('comercio-a'), 'comercio-a');
  tenantB = await setupTenant(uniqueEmail('comercio-b'), 'comercio-b');
  const stores = await request(app)
    .get(`/api/v1/tenants/${tenantA.id}/stores`)
    .set(authedHeaders(tenantA.cookies))
    .expect(200);
  storeAId = stores.body.data.stores[0].id as string;
});

describe('aislamiento de lectura', () => {
  it('B no ve el tenant, tiendas ni miembros de A (404)', async () => {
    const headersB = authedHeaders(tenantB.cookies);
    const tenant = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}`)
      .set(headersB)
      .expect(404);
    expect(tenant.body.error.code).toBe('NOT_FOUND');
    const stores = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(headersB)
      .expect(404);
    expect(stores.body.error.code).toBe('NOT_FOUND');
    const members = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/memberships`)
      .set(headersB)
      .expect(404);
    expect(members.body.error.code).toBe('NOT_FOUND');
  });

  it('B no enumera nada de A en su propio listado', async () => {
    const mine = await request(app)
      .get('/api/v1/tenants/mine')
      .set(authedHeaders(tenantB.cookies))
      .expect(200);
    const ids = mine.body.data.tenants.map((t: { id: string }) => t.id) as string[];
    expect(ids).not.toContain(tenantA.id);
    expect(ids).toContain(tenantB.id);
  });
});

describe('aislamiento de escritura', () => {
  it('B no crea ni modifica tiendas o miembros en A (404)', async () => {
    const headersB = authedHeaders(tenantB.cookies, true);
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(headersB)
      .send({ name: 'Intrusa', slug: 'intrusa' })
      .expect(404);
    await request(app)
      .patch(`/api/v1/tenants/${tenantA.id}/stores/${storeAId}`)
      .set(headersB)
      .send({ name: 'Hackeada' })
      .expect(404);
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/memberships`)
      .set(headersB)
      .send({ email: uniqueEmail('x'), role: 'STAFF' })
      .expect(404);
    // Y A sigue intacto.
    const stores = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(stores.body.data.stores).toHaveLength(1);
    expect(stores.body.data.stores[0].name).toBe('Tienda');
  });

  it('un tenantId inexistente también responde 404', async () => {
    await request(app)
      .get('/api/v1/tenants/tenant-inexistente-123')
      .set(authedHeaders(tenantA.cookies))
      .expect(404);
  });
});

describe('sesión, CSRF y suspensión', () => {
  it('sin sesión responde 401 y sin CSRF 403 en mutaciones', async () => {
    await request(app).get(`/api/v1/tenants/${tenantA.id}/stores`).expect(401);
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(authedHeaders(tenantA.cookies))
      .send({ name: 'X', slug: 'x' })
      .expect(403);
  });

  it('un comercio suspendido bloquea a sus propios miembros (403)', async () => {
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos');
    }
    await db.tenant.update({
      where: { id: tenantA.id },
      data: { status: 'SUSPENDED' },
    });
    const res = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/stores`)
      .set(authedHeaders(tenantA.cookies))
      .expect(403);
    expect(res.body.error.code).toBe('TENANT_SUSPENDED');
  });
});
