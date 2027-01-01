import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resetGeoResolver, setGeoResolverForTests } from '../src/modules/geo/index.js';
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
    .send({ name: `Comercio ${tenantSlug}`, slug: uniqueTestSlug(tenantSlug) })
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

const STORED_SETTINGS = {
  ...SETTINGS,
  shippingEnabled: true,
  pickupEnabled: true,
  pickupInstructions: null,
  originAddress: null,
  originCity: null,
  originProvinceCode: null,
  originPostalCode: null,
  volumetricDivisor: 5000,
  quoteTtlMinutes: 15,
  specialHandlingSurcharge: null,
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

afterEach(() => {
  resetGeoResolver();
  vi.unstubAllEnvs();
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
      shippingEnabled: true,
      pickupEnabled: true,
      pickupInstructions: null,
      originAddress: null,
      originCity: null,
      originProvinceCode: null,
      originPostalCode: null,
      volumetricDivisor: 5000,
      quoteTtlMinutes: 15,
      specialHandlingSurcharge: null,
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
      shippingEnabled: true,
      pickupEnabled: true,
      pickupInstructions: null,
      originAddress: null,
      originCity: null,
      originProvinceCode: null,
      originPostalCode: null,
      volumetricDivisor: 5000,
      quoteTtlMinutes: 15,
      specialHandlingSurcharge: null,
    });
  });

  it('guarda retiro y crea zonas normalizadas', async () => {
    const settings = await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send(SETTINGS)
      .expect(200);
    expect(settings.body.data.settings).toEqual(STORED_SETTINGS);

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
    expect(listed.body.data.settings).toEqual(STORED_SETTINGS);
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
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        street: 'Calle Falsa',
        number: '123',
        province: 'B',
        city: 'Lanús Oeste',
        postalCode: '1824',
      })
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
      distanceMeters: null,
      manualQuote: null,
      canonicalAddress: null,
      georef: null,
      unavailableReason: null,
    });

    const notCovered = await request(app)
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ province: 'B', city: 'La Plata', postalCode: '1900' })
      .expect(200);
    expect(notCovered.body.data).toEqual({
      coverage: 'NOT_COVERED',
      methods: [],
      distanceMeters: null,
      manualQuote: null,
      canonicalAddress: null,
      georef: null,
      unavailableReason: null,
    });

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.zones).toHaveLength(1);
  });

  it('prueba una dirección completa y devuelve motivo y distancia manual', async () => {
    vi.stubEnv('SHIPPING_LANUS_PRICE', '5000');
    vi.stubEnv('SHIPPING_DISTANCE_PRICE', '8000');
    vi.stubEnv('SHIPPING_WHATSAPP_NUMBER', '5491100000000');
    vi.stubEnv('SHIPPING_MAX_ROUTE_METERS', '50000');
    setGeoResolverForTests({
      resolve: async () => ({
        status: 'RESOLVED',
        reason: null,
        isLanusPartido: false,
        distanceMeters: 50_001,
        geocode: null,
      }),
    });

    const res = await request(app)
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        street: 'Calle Falsa',
        number: '123',
        province: 'B',
        city: 'Quilmes',
        postalCode: '1878',
      })
      .expect(200);

    expect(res.body.data).toMatchObject({
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: {
        reason: 'OUT_OF_RANGE',
        distanceMeters: 50_001,
      },
    });
    expect(res.body.data.manualQuote.message).toContain('50.001 m');
    expect(res.body.data.manualQuote.message).not.toContain('50,0 km');
  });

  it('no inventa cobertura automática si la dirección está incompleta', async () => {
    vi.stubEnv('SHIPPING_LANUS_PRICE', '5000');
    vi.stubEnv('SHIPPING_DISTANCE_PRICE', '8000');
    vi.stubEnv('SHIPPING_WHATSAPP_NUMBER', '');
    setGeoResolverForTests({
      resolve: async () => ({
        status: 'UNRELIABLE',
        reason: 'ADDRESS_INCOMPLETE',
        isLanusPartido: false,
        distanceMeters: null,
        geocode: null,
      }),
    });

    const res = await request(app)
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ province: 'B', city: 'Quilmes', postalCode: '1878' })
      .expect(200);

    expect(res.body.data).toMatchObject({
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: { reason: 'ADDRESS_INCOMPLETE', distanceMeters: null },
    });
    expect(res.body.data.manualQuote.message).toContain('calle o la altura');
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
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(staffCookies, true))
      .send({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' })
      .expect(403);
    await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(staffCookies, true))
      .send(SETTINGS)
      .expect(403);
  });

  it('valida la dirección mínima de la cobertura', async () => {
    const incomplete = await request(app)
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ province: 'B' })
      .expect(400);
    expect(incomplete.body.error.code).toBe('VALIDATION_ERROR');

    const shortPostalCode = await request(app)
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ province: 'B', city: 'Lanús Oeste', postalCode: '12' })
      .expect(400);
    expect(shortPostalCode.body.error.code).toBe('VALIDATION_ERROR');

    // POST autenticado sin CSRF: no se procesa la dirección.
    await request(app)
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies))
      .send({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' })
      .expect(403);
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
      .post(`${shippingPath(shopA)}/coverage`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' })
      .expect(200);
    expect(coverage.body.data).toEqual({
      coverage: 'RATES_UNAVAILABLE',
      methods: [],
      distanceMeters: null,
      manualQuote: null,
      canonicalAddress: null,
      georef: null,
      unavailableReason: null,
    });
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

async function createZone(fixture: Fixture): Promise<string> {
  const created = await request(app)
    .post(`${shippingPath(fixture)}/zones`)
    .set(authedHeaders(fixture.cookies, true))
    .send(ZONE)
    .expect(201);
  return created.body.data.zone.id as string;
}

describe('tarjetas tarifarias y transportistas B7', () => {
  it('expone reglas, transportistas pendientes y el estado de cifrado', async () => {
    vi.stubEnv('CARRIER_CREDENTIALS_KEY', '');
    const res = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(res.body.data.rateRules).toEqual([]);
    expect(res.body.data.carrierEncryptionConfigured).toBe(false);
    expect(res.body.data.carriers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: 'andreani',
          displayName: 'Andreani',
          enabled: false,
          configured: false,
          integrationStatus: 'NOT_CONFIGURED',
        }),
        expect.objectContaining({
          provider: 'correo_argentino',
          displayName: 'Correo Argentino',
          enabled: false,
          integrationStatus: 'NOT_CONFIGURED',
        }),
      ]),
    );
  });

  it('crea, edita y desactiva reglas tarifarias propias con aislamiento por tenant', async () => {
    const zoneId = await createZone(shopA);
    const created = await request(app)
      .post(`${shippingPath(shopA)}/rates`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Fija estándar',
        strategy: 'FLAT',
        basePrice: '7500.00',
        priority: 5,
        estimatedDaysMin: 1,
        estimatedDaysMax: 3,
      })
      .expect(201);
    expect(created.body.data.rule).toMatchObject({
      zoneId,
      method: 'standard_shipping',
      name: 'Fija estándar',
      strategy: 'FLAT',
      carrierCode: null,
      basePrice: '7500.00',
      pricePerKg: null,
      priority: 5,
      isActive: true,
      estimatedDaysMin: 1,
      estimatedDaysMax: 3,
    });
    const ruleId = created.body.data.rule.id as string;

    const invalid = await request(app)
      .post(`${shippingPath(shopA)}/rates`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Base cero',
        strategy: 'FLAT',
        basePrice: '0.00',
      })
      .expect(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const noCsrf = await request(app)
      .post(`${shippingPath(shopA)}/rates`)
      .set(authedHeaders(shopA.cookies))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Sin CSRF',
        strategy: 'FLAT',
        basePrice: '100.00',
      })
      .expect(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');

    const updated = await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Por peso estándar',
        strategy: 'PER_WEIGHT',
        basePrice: '1000.00',
        pricePerKg: '2000.00',
        minWeightGrams: 100,
        maxWeightGrams: 5000,
      })
      .expect(200);
    expect(updated.body.data.rule).toMatchObject({
      name: 'Por peso estándar',
      strategy: 'PER_WEIGHT',
      basePrice: '1000.00',
      pricePerKg: '2000.00',
      isActive: true,
    });

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.rateRules).toHaveLength(1);

    // Aislamiento: una tienda de otro tenant no ve ni toca la regla ajena.
    const zoneB = await createZone(shopB);
    await request(app)
      .post(`${shippingPath(shopA)}/rates`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId: zoneB,
        method: 'standard_shipping',
        name: 'Zona ajena',
        strategy: 'FLAT',
        basePrice: '100.00',
      })
      .expect(404);
    const ruleB = await request(app)
      .post(`${shippingPath(shopB)}/rates`)
      .set(authedHeaders(shopB.cookies, true))
      .send({
        zoneId: zoneB,
        method: 'standard_shipping',
        name: 'Regla B',
        strategy: 'FLAT',
        basePrice: '900.00',
      })
      .expect(201);
    const ruleBId = ruleB.body.data.rule.id as string;
    await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleBId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId: zoneB,
        method: 'standard_shipping',
        name: 'Intento',
        strategy: 'FLAT',
        basePrice: '100.00',
      })
      .expect(404);
    await request(app)
      .delete(`${shippingPath(shopA)}/rates/${ruleBId}`)
      .set(authedHeaders(shopA.cookies, true))
      .expect(404);

    const deactivated = await request(app)
      .delete(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .expect(200);
    expect(deactivated.body.data.rule).toMatchObject({ id: ruleId, isActive: false });
  });

  it('conserva datos omitidos en PUT parcial y distingue null explícito de valor informado', async () => {
    const zoneId = await createZone(shopA);
    const created = await request(app)
      .post(`${shippingPath(shopA)}/rates`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Regla completa',
        strategy: 'FLAT',
        basePrice: '7500.00',
        minPrice: '100.00',
        surcharge: '250.00',
        minWeightGrams: 100,
        maxWeightGrams: 5000,
        estimatedDaysMin: 1,
        estimatedDaysMax: 4,
        priority: 5,
      })
      .expect(201);
    const ruleId = created.body.data.rule.id as string;

    // PUT parcial: los opcionales omitidos y la prioridad conservan su valor.
    const partial = await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Regla renombrada',
        strategy: 'FLAT',
      })
      .expect(200);
    expect(partial.body.data.rule).toMatchObject({
      name: 'Regla renombrada',
      basePrice: '7500.00',
      minPrice: '100.00',
      surcharge: '250.00',
      minWeightGrams: 100,
      maxWeightGrams: 5000,
      estimatedDaysMin: 1,
      estimatedDaysMax: 4,
      priority: 5,
      isActive: true,
    });

    // Valores informados se validan y actualizan sin tocar los omitidos.
    const updated = await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Regla actualizada',
        strategy: 'FLAT',
        basePrice: '9000.00',
        surcharge: '300.00',
        estimatedDaysMax: '6',
        priority: '7',
      })
      .expect(200);
    expect(updated.body.data.rule).toMatchObject({
      basePrice: '9000.00',
      surcharge: '300.00',
      minPrice: '100.00',
      maxWeightGrams: 5000,
      estimatedDaysMax: 6,
      priority: 7,
    });

    // null explícito limpia solo los campos informados.
    const cleared = await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Regla actualizada',
        strategy: 'FLAT',
        surcharge: null,
        maxWeightGrams: null,
        estimatedDaysMax: null,
      })
      .expect(200);
    expect(cleared.body.data.rule).toMatchObject({
      basePrice: '9000.00',
      surcharge: null,
      maxWeightGrams: null,
      minWeightGrams: 100,
      estimatedDaysMax: null,
      estimatedDaysMin: 1,
      priority: 7,
    });

    // Un valor inválido en el PUT no modifica la regla.
    const invalidValue = await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Intento inválido',
        strategy: 'FLAT',
        maxWeightGrams: '12.5',
      })
      .expect(400);
    expect(invalidValue.body.error.code).toBe('VALIDATION_ERROR');

    // Limpiar la base de una tarifa propia deja la regla inválida: se rechaza.
    const invalidClear = await request(app)
      .put(`${shippingPath(shopA)}/rates/${ruleId}`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Intento sin base',
        strategy: 'FLAT',
        basePrice: null,
      })
      .expect(400);
    expect(invalidClear.body.error.code).toBe('VALIDATION_ERROR');

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    const stored = (listed.body.data.rateRules as Array<Record<string, unknown>>).find(
      (rule) => rule.id === ruleId,
    );
    expect(stored).toMatchObject({
      name: 'Regla actualizada',
      basePrice: '9000.00',
      maxWeightGrams: null,
      priority: 7,
    });
  });

  it('serializa PUT parciales concurrentes sin perder cambios de campos distintos', async () => {
    const zoneId = await createZone(shopA);
    const created = await request(app)
      .post(`${shippingPath(shopA)}/rates`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        zoneId,
        method: 'standard_shipping',
        name: 'Regla concurrente',
        strategy: 'FLAT',
        basePrice: '5000.00',
        surcharge: '100.00',
        estimatedDaysMin: 1,
        estimatedDaysMax: 2,
        priority: 1,
      })
      .expect(201);
    const ruleId = created.body.data.rule.id as string;
    const shared = {
      zoneId,
      method: 'standard_shipping',
      name: 'Regla concurrente',
      strategy: 'FLAT',
    };

    // Ambos PUT parciales parten de la misma regla y actualizan campos
    // distintos. El lock de tienda y de regla debe serializarlos para que
    // ninguno pise el cambio del otro.
    const [updatedSurcharge, updatedPriority] = await Promise.all([
      request(app)
        .put(`${shippingPath(shopA)}/rates/${ruleId}`)
        .set(authedHeaders(shopA.cookies, true))
        .send({ ...shared, surcharge: '111.00' }),
      request(app)
        .put(`${shippingPath(shopA)}/rates/${ruleId}`)
        .set(authedHeaders(shopA.cookies, true))
        .send({ ...shared, priority: '9', estimatedDaysMax: 4 }),
    ]);
    expect(updatedSurcharge.status).toBe(200);
    expect(updatedPriority.status).toBe(200);

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    const stored = (listed.body.data.rateRules as Array<Record<string, unknown>>).find(
      (rule) => rule.id === ruleId,
    );
    expect(stored).toMatchObject({
      basePrice: '5000.00',
      surcharge: '111.00',
      priority: 9,
      estimatedDaysMin: 1,
      estimatedDaysMax: 4,
    });
  });

  it('cifra credenciales de transportista y nunca las devuelve', async () => {
    vi.stubEnv('CARRIER_CREDENTIALS_KEY', '');
    const missingKey = await request(app)
      .put(`${shippingPath(shopA)}/carriers/andreani`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        enabled: true,
        credentials: { username: 'demo', password: 'secreto', contractNumber: '123' },
      })
      .expect(422);
    expect(missingKey.body.error.code).toBe('CARRIER_CREDENTIALS_KEY_NOT_CONFIGURED');

    const invalidCredentials = await request(app)
      .put(`${shippingPath(shopA)}/carriers/andreani`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        enabled: true,
        credentials: { username: 'demo', token: 'no-permitido' },
      })
      .expect(400);
    expect(invalidCredentials.body.error.code).toBe('VALIDATION_ERROR');

    vi.stubEnv('CARRIER_CREDENTIALS_KEY', 'b'.repeat(64));
    const saved = await request(app)
      .put(`${shippingPath(shopA)}/carriers/andreani`)
      .set(authedHeaders(shopA.cookies, true))
      .send({
        enabled: true,
        credentials: { username: 'demo', password: 'secreto', contractNumber: '123' },
      })
      .expect(200);
    expect(saved.body.data.carrier).toMatchObject({
      provider: 'andreani',
      enabled: true,
      configured: true,
      credentialsSaved: true,
      integrationStatus: 'CONFIGURED_PENDING_EXTERNAL_VALIDATION',
    });
    expect(JSON.stringify(saved.body)).not.toContain('secreto');

    // Sin credenciales nuevas se conservan las guardadas al deshabilitar.
    const disabled = await request(app)
      .put(`${shippingPath(shopA)}/carriers/andreani`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ enabled: false })
      .expect(200);
    expect(disabled.body.data.carrier).toMatchObject({
      enabled: false,
      configured: false,
      credentialsSaved: true,
    });

    const listed = await request(app)
      .get(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies))
      .expect(200);
    expect(listed.body.data.carrierEncryptionConfigured).toBe(true);
    expect(JSON.stringify(listed.body)).not.toContain('secreto');

    const invalidProvider = await request(app)
      .put(`${shippingPath(shopA)}/carriers/desconocido`)
      .set(authedHeaders(shopA.cookies, true))
      .send({ enabled: true })
      .expect(400);
    expect(invalidProvider.body.error.code).toBe('VALIDATION_ERROR');

    const noCsrf = await request(app)
      .put(`${shippingPath(shopA)}/carriers/correo_argentino`)
      .set(authedHeaders(shopA.cookies))
      .send({ enabled: true })
      .expect(403);
    expect(noCsrf.body.error.code).toBe('CSRF_INVALID');
  });

  it('guarda la nueva configuración logística y rechaza valores fuera de rango', async () => {
    const saved = await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send({
        ...SETTINGS,
        shippingEnabled: false,
        pickupEnabled: true,
        pickupInstructions: 'Retirar por la tarde',
        originAddress: 'Av. Siempre Viva 742',
        originCity: 'Lanús',
        originProvinceCode: 'B',
        originPostalCode: '1824',
        volumetricDivisor: 4000,
        quoteTtlMinutes: 30,
        specialHandlingSurcharge: '1500.50',
      })
      .expect(200);
    expect(saved.body.data.settings).toMatchObject({
      shippingEnabled: false,
      pickupEnabled: true,
      pickupInstructions: 'Retirar por la tarde',
      originAddress: 'Av. Siempre Viva 742',
      originCity: 'Lanús',
      originProvinceCode: 'B',
      originPostalCode: '1824',
      volumetricDivisor: 4000,
      quoteTtlMinutes: 30,
      specialHandlingSurcharge: '1500.50',
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    });

    const invalid = await request(app)
      .put(shippingPath(shopA))
      .set(authedHeaders(shopA.cookies, true))
      .send({ ...SETTINGS, volumetricDivisor: 100 })
      .expect(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });
});
