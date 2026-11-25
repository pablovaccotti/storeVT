import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  authedHeaders,
  cleanCatalogTables,
  cleanIdentityTables,
  parseCookies,
  requireTestDb,
  uniqueEmail,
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
    .send({ name: `Comercio ${tenantSlug}`, slug: tenantSlug })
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

function shippingPath(fixture: Fixture): string {
  return `/api/v1/tenants/${fixture.tenantId}/stores/${fixture.storeId}/shipping`;
}

const SETTINGS = {
  pickupAddress: 'Molinedo 2502, Lanús Oeste',
  pickupHours: 'Lunes a sábado, de 10:00 a 17:00',
  freeShippingEnabled: false,
  freeShippingThreshold: null,
};

const ZONE = {
  name: 'Lanús',
  provinceCode: 'B',
  city: 'Lanús Oeste',
  postalCodePrefix: '1824',
  isActive: true,
  methods: [
    { method: 'local_delivery', price: '5000.00', isActive: true },
    { method: 'standard_shipping', price: '10000.00', isActive: true },
  ],
};

let shopA: Fixture;
let shopB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  shopA = await setupStore(uniqueEmail('sh-a'), 'sh-a', 'sh-tienda-a');
  shopB = await setupStore(uniqueEmail('sh-b'), 'sh-b', 'sh-tienda-b');
});

beforeEach(async () => {
  await cleanCatalogTables();
});

describe('admin de envíos', () => {
  it('devuelve configuración vacía con los datos de retiro predeterminados', async () => {
    const res = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(res.body.data.settings).toEqual({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    });
    expect(res.body.data.defaults).toMatchObject({
      pickupAddress: 'Molinedo 2502, Lanús Oeste',
      pickupHours: 'Lunes a sábado, de 10:00 a 17:00',
    });
    expect(res.body.data.zones).toEqual([]);
  });

  it('rechaza habilitar envío gratis sin guardar la configuración', async () => {
    const res = await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send({
        ...SETTINGS,
        freeShippingEnabled: true,
        freeShippingThreshold: '80000.00',
      })
      .expect(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'El envío gratis no está disponible por política comercial.',
    });

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.settings).toEqual({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    });
  });

  it('guarda retiro y crea zonas normalizadas', async () => {
    const settings = await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send(SETTINGS)
      .expect(200);
    expect(settings.body.data.settings).toEqual(SETTINGS);

    const zone = await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send(ZONE)
      .expect(201);
    expect(zone.body.data.zone).toMatchObject({
      name: 'Lanús',
      provinceCode: 'B',
      city: 'Lanús Oeste',
      postalCodePrefix: '1824',
      isActive: true,
    });
    expect(zone.body.data.zone.methods).toHaveLength(2);

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.settings).toEqual(SETTINGS);
    expect(listed.body.data.zones).toHaveLength(1);
  });

  it('prueba la cobertura con la cotización real y sin escribir datos', async () => {
    const created = await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send(ZONE)
      .expect(201);
    const zoneId = created.body.data.zone.id as string;

    const covered = await request(app)
      .get(`${shippingPath(shopA)}/coverage`)
      .query({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' })
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(covered.headers['cache-control']).toBe('no-store');
    expect(covered.body.data).toEqual({
      coverage: 'COVERED',
      methods: [
        {
          method: 'local_delivery',
          label: 'Entrega local',
          total: '5000.00',
          zoneId,
        },
        {
          method: 'standard_shipping',
          label: 'Envío estándar',
          total: '10000.00',
          zoneId,
        },
      ],
    });

    const notCovered = await request(app)
      .get(`${shippingPath(shopA)}/coverage`)
      .query({ province: 'B', city: 'La Plata', postalCode: '1900' })
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(notCovered.body.data).toEqual({ coverage: 'NOT_COVERED', methods: [] });

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.zones).toHaveLength(1);
  });

  it('actualiza una zona existente', async () => {
    const created = await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ ...ZONE, isActive: false })
      .expect(201);
    const zoneId = created.body.data.zone.id as string;
    const updated = await request(app)
      .put(`${shippingPath(shopA)}/zones/${zoneId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        ...ZONE,
        name: 'Lanús y Avellaneda',
        methods: [
          { method: 'local_delivery', price: '7500.00', isActive: true },
          { method: 'standard_shipping', price: null, isActive: false },
        ],
      })
      .expect(200);
    expect(updated.body.data.zone).toMatchObject({
      name: 'Lanús y Avellaneda',
      isActive: true,
      methods: [
        { method: 'local_delivery', price: '7500.00', isActive: true },
        { method: 'standard_shipping', price: null, isActive: false },
      ],
    });
  });

  it('rechaza zonas duplicadas y métodos activos sin tarifa', async () => {
    await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send(ZONE)
      .expect(201);
    const duplicate = await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send(ZONE)
      .expect(409);
    expect(duplicate.body.error.code).toBe('SHIPPING_ZONE_EXISTS');

    const invalid = await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        ...ZONE,
        city: 'Avellaneda',
        methods: [{ method: 'local_delivery', price: null, isActive: true }],
      })
      .expect(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('no permite operar sobre la tienda de otro tenant', async () => {
    await request(app)
      .get(`/api/v1/tenants/${shopA.tenantId}/stores/${shopB.storeId}/shipping`)
      .set(authedHeaders(shopA.cookies))
      .expect(404);
    await request(app)
      .put(`/api/v1/tenants/${shopA.tenantId}/stores/${shopB.storeId}/shipping`)
      .set(authedHeaders(shopA.cookies, true))
      .send(SETTINGS)
      .expect(404);
  });

  it('exige autenticación y CSRF en mutaciones', async () => {
    await request(app).get(shippingPath(shopA)).expect(401);
    await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .send(SETTINGS)
      .expect(403);
  });

  it('reserva el panel y la cobertura a OWNER/ADMIN', async () => {
    const staffEmail = uniqueEmail('sh-staff');
    const registered = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(201);
    const staffCookies = parseCookies(registered);
    await request(app)
      .post(`/api/v1/tenants/${shopA.tenantId}/memberships`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);

    await request(app).get(shippingPath(shopA)).set(authedHeaders(staffCookies)).expect(403);
    await request(app)
      .get(`${shippingPath(shopA)}/coverage`)
      .query({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' })
      .set(authedHeaders(staffCookies))
      .expect(403);
    await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(staffCookies, true))
      .send(SETTINGS)
      .expect(403);
  });

  it('valida la dirección mínima de la cobertura', async () => {
    const incomplete = await request(app)
      .get(`${shippingPath(shopA)}/coverage`)
      .query({ province: 'B' })
      .set(authedHeaders(shopA.cookies))
      .expect(400);
    expect(incomplete.body.error.code).toBe('VALIDATION_ERROR');

    const shortPostalCode = await request(app)
      .get(`${shippingPath(shopA)}/coverage`)
      .query({ province: 'B', city: 'Lanús Oeste', postalCode: '12' })
      .set(authedHeaders(shopA.cookies))
      .expect(400);
    expect(shortPostalCode.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('no cotiza zonas inactivas ni métodos sin tarifa activa', async () => {
    await request(app)
      .post(`${shippingPath(shopA)}/zones`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        ...ZONE,
        isActive: false,
        methods: [{ method: 'local_delivery', price: '5000.00', isActive: false }],
      })
      .expect(201);

    const coverage = await request(app)
      .get(`${shippingPath(shopA)}/coverage`)
      .query({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' })
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(coverage.body.data).toEqual({ coverage: 'RATES_UNAVAILABLE', methods: [] });
  });

  it('no permite editar una zona de otra tienda ni de otro tenant', async () => {
    const created = await request(app)
      .post(`${shippingPath(shopB)}/zones`)
      .set(authedHeaders(shopB.cookies, true))
      .send(ZONE)
      .expect(201);
    const zoneId = created.body.data.zone.id as string;

    await request(app)
      .put(`/api/v1/tenants/${shopA.tenantId}/stores/${shopA.storeId}/shipping/zones/${zoneId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ ...ZONE, name: 'Intento ajeno' })
      .expect(404);
  });
});
