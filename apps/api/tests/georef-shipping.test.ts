import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import {
  GEOREF_COMMERCIAL_RATES,
  georefAddressPatch,
  georefCatalog,
  hasGeorefSelection,
  resolveGeorefSelection,
} from '../src/modules/shipping/georef-catalog.js';
import {
  getShippingQuote,
  quoteSnapshotOf,
  requireShippingMethod,
} from '../src/modules/storefront/shipping-config.service.js';

const db = {
  storeShippingConfig: { findUnique: vi.fn() },
  shippingZone: { findMany: vi.fn() },
  shippingRateRule: { findMany: vi.fn() },
};

const quoteDb = db as never;

const ENV_KEYS = [
  'SHIPPING_WHATSAPP_NUMBER',
  'EMAIL_REPLY_TO',
  'EMAIL_FROM',
  'SHIPPING_DISTANCE_ENABLED',
  'SHIPPING_ORIGIN_LAT',
  'SHIPPING_ORIGIN_LNG',
  'SHIPPING_LANUS_PRICE',
  'SHIPPING_DISTANCE_PRICE',
  'GEOAPIFY_API_KEY',
] as const;

let savedEnv: Map<string, string | undefined>;

beforeEach(() => {
  vi.resetAllMocks();
  savedEnv = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env['SHIPPING_WHATSAPP_NUMBER'] = '';
  process.env['EMAIL_REPLY_TO'] = '';
  process.env['EMAIL_FROM'] = '';
  process.env['SHIPPING_DISTANCE_ENABLED'] = 'false';
  process.env['SHIPPING_ORIGIN_LAT'] = '';
  process.env['SHIPPING_ORIGIN_LNG'] = '';
  process.env['SHIPPING_LANUS_PRICE'] = '';
  process.env['SHIPPING_DISTANCE_PRICE'] = '';
  process.env['GEOAPIFY_API_KEY'] = '';
  db.storeShippingConfig.findUnique.mockResolvedValue(null);
  db.shippingZone.findMany.mockResolvedValue([]);
  db.shippingRateRule.findMany.mockResolvedValue([]);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv.get(key);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

const LANUS_OESTE = {
  street: 'Av. Hipólito Yrigoyen',
  number: '1234',
  city: 'Lanús Oeste',
  province: 'Buenos Aires',
  postalCode: '1824',
  provinceId: '06',
  municipalityId: '060434',
  localityId: '0643401003',
};

const SAAVEDRA_CABA = {
  street: 'Av. Cabildo',
  number: '2000',
  city: 'Saavedra',
  province: 'Ciudad Autónoma de Buenos Aires',
  postalCode: '1428',
  provinceId: '02',
  municipalityId: null,
  localityId: '0208401002',
};

const LOMA_VERDE_GENERAL_PAZ = {
  street: 'Calle 10',
  number: '742',
  city: 'Loma Verde',
  province: 'Buenos Aires',
  postalCode: '1745',
  provinceId: '06',
  municipalityId: '060343',
  localityId: '06343020',
  notes: 'Información privada que no debe viajar al mensaje',
};

function quoteFor(address: unknown, currency = 'ARS') {
  return getShippingQuote(quoteDb, {
    storeId: 'store-1',
    subtotal: '50000.00',
    currency,
    fulfillment: 'delivery',
    address,
  });
}

describe('catálogo Georef oficial', () => {
  it('expone metadatos y los 938 registros de la instantánea oficial', () => {
    const catalog = georefCatalog();
    expect(catalog.version).toBe('georef-2026-12-25');
    expect(catalog.source).toBe('Georef API v2.0');
    expect(catalog.consultedAt).toBe('2026-12-25');
    expect(catalog.provinces.map((province) => province.id)).toEqual(['06', '02']);
    const buenosAires = catalog.provinces.find((province) => province.id === '06')!;
    const caba = catalog.provinces.find((province) => province.id === '02')!;
    expect(buenosAires.municipalities).toHaveLength(135);
    expect(caba.municipalities).toHaveLength(0);
    expect(caba.localities).toHaveLength(49);
    const total = buenosAires.municipalities.reduce(
      (sum, municipality) => sum + municipality.localities.length,
      caba.localities?.length ?? 0,
    );
    expect(total).toBe(938);
  });

  it('resuelve zona y nombres canónicos por IDs oficiales', () => {
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0643401003',
      }),
    ).toEqual({
      provinceId: '06',
      provinceName: 'Buenos Aires',
      municipalityId: '060434',
      municipalityName: 'Lanús',
      localityId: '0643401003',
      localityName: 'Lanús Oeste',
      zone: 'ZONA_1',
    });
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060658',
        localityId: '0665801008',
      })?.zone,
    ).toBe('ZONA_1');
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060028',
        localityId: '0602801011',
      })?.zone,
    ).toBe('ZONA_2');
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060252',
        localityId: '0625201005',
      })?.zone,
    ).toBe('ZONA_2');
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060343',
        localityId: '06343020',
      })?.zone,
    ).toBe('ZONA_4');
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060700',
        localityId: '06700070',
      })?.zone,
    ).toBe('ZONA_4');
    expect(
      resolveGeorefSelection({
        provinceId: '02',
        municipalityId: null,
        localityId: '0208401002',
      }),
    ).toEqual({
      provinceId: '02',
      provinceName: 'Ciudad Autónoma de Buenos Aires',
      municipalityId: null,
      municipalityName: null,
      localityId: '0208401002',
      localityName: 'Saavedra',
      zone: 'ZONA_3',
    });
  });

  it('rechaza combinaciones incompletas, cruzadas o inexistentes', () => {
    expect(resolveGeorefSelection({ provinceId: '06', localityId: '0643401003' })).toBeNull();
    expect(resolveGeorefSelection({ provinceId: '06', municipalityId: '060434' })).toBeNull();
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0602801011',
      }),
    ).toBeNull();
    expect(
      resolveGeorefSelection({
        provinceId: '02',
        municipalityId: '060434',
        localityId: '0208401002',
      }),
    ).toBeNull();
    expect(
      resolveGeorefSelection({
        provinceId: '99',
        municipalityId: null,
        localityId: '0208401002',
      }),
    ).toBeNull();
    expect(
      resolveGeorefSelection({
        provinceId: '06',
        municipalityId: '999999',
        localityId: '0643401003',
      }),
    ).toBeNull();
  });

  it('detecta IDs solo cuando hay un valor no vacío y arma el parche canónico', () => {
    expect(hasGeorefSelection({})).toBe(false);
    expect(hasGeorefSelection({ provinceId: '', municipalityId: null })).toBe(false);
    expect(hasGeorefSelection({ provinceId: '06' })).toBe(true);
    const selection = resolveGeorefSelection({
      provinceId: '06',
      municipalityId: '060434',
      localityId: '0643401003',
    })!;
    expect(georefAddressPatch(selection)).toEqual({
      city: 'Lanús Oeste',
      province: 'Buenos Aires',
      provinceId: '06',
      municipalityId: '060434',
      localityId: '0643401003',
    });
    expect(GEOREF_COMMERCIAL_RATES).toEqual({
      ZONA_1: '10000.00',
      ZONA_2: '15000.00',
      ZONA_3: '10000.00',
    });
    expect(GEOREF_COMMERCIAL_RATES.ZONA_4).toBeUndefined();
  });
});

describe('cotización con Georef y Zona 4', () => {
  it('cobra Zona 1 en ARS por IDs sin consultar zonas legadas ni reglas', async () => {
    const quote = await quoteFor(LANUS_OESTE);
    expect(quote.coverage).toBe('COVERED');
    expect(quote.methods).toEqual([
      expect.objectContaining({
        method: 'standard_shipping',
        total: '10000.00',
        baseTotal: '10000.00',
        freeShippingApplied: false,
        zoneId: null,
      }),
    ]);
    expect(quote.freeShipping).toEqual({ enabled: false, threshold: null, applied: false });
    expect(quote.georef).toMatchObject({
      provinceId: '06',
      municipalityId: '060434',
      localityId: '0643401003',
      zone: 'ZONA_1',
    });
    expect(db.shippingZone.findMany).not.toHaveBeenCalled();
    expect(db.shippingRateRule.findMany).not.toHaveBeenCalled();
  });

  it('distingue homónimos por municipio: Zona 1 vs Zona 2 y Zona 2 vs Zona 4', async () => {
    const quilmes = await quoteFor({
      ...LANUS_OESTE,
      city: 'San Francisco Solano',
      provinceId: '06',
      municipalityId: '060658',
      localityId: '0665801008',
    });
    const almiranteBrown = await quoteFor({
      ...LANUS_OESTE,
      city: 'San Francisco Solano',
      provinceId: '06',
      municipalityId: '060028',
      localityId: '0602801011',
    });
    expect(quilmes.methods[0]?.total).toBe('10000.00');
    expect(quilmes.georef?.zone).toBe('ZONA_1');
    expect(almiranteBrown.methods[0]?.total).toBe('15000.00');
    expect(almiranteBrown.georef?.zone).toBe('ZONA_2');

    const escobar = await quoteFor({
      ...LANUS_OESTE,
      city: 'Loma Verde',
      provinceId: '06',
      municipalityId: '060252',
      localityId: '0625201005',
    });
    expect(escobar.methods[0]?.total).toBe('15000.00');
    expect(escobar.georef?.zone).toBe('ZONA_2');
    const generalPaz = await quoteFor({ ...LOMA_VERDE_GENERAL_PAZ });
    expect(generalPaz.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(generalPaz.methods).toEqual([]);
  });

  it('cobra CABA como Zona 3 separada de Buenos Aires', async () => {
    const quote = await quoteFor(SAAVEDRA_CABA);
    expect(quote.coverage).toBe('COVERED');
    expect(quote.methods[0]).toMatchObject({
      method: 'standard_shipping',
      total: '10000.00',
      baseTotal: '10000.00',
    });
    expect(quote.georef).toMatchObject({
      provinceId: '02',
      provinceName: 'Ciudad Autónoma de Buenos Aires',
      municipalityId: null,
      localityId: '0208401002',
      zone: 'ZONA_3',
    });
  });

  it('no cotiza moneda distinta de ARS', async () => {
    const quote = await quoteFor(LANUS_OESTE, 'USD');
    expect(quote.coverage).toBe('RATES_UNAVAILABLE');
    expect(quote.methods).toEqual([]);
    expect(db.shippingZone.findMany).not.toHaveBeenCalled();
  });

  it('marca geografía inválida sin tarifa y requireShippingMethod devuelve error específico', async () => {
    const invalid = {
      ...LANUS_OESTE,
      localityId: '0602801011',
    };
    const quote = await quoteFor(invalid);
    expect(quote.coverage).toBe('INVALID_GEOGRAPHY');
    expect(quote.unavailableReason).toBe('INVALID_GEOGRAPHY');
    expect(quote.methods).toEqual([]);
    expect(quote.georef).toBeUndefined();
    expect(db.shippingZone.findMany).not.toHaveBeenCalled();
    try {
      requireShippingMethod(quote, 'standard_shipping');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('SHIPPING_GEOGRAPHY_INVALID');
      expect((err as AppError).status).toBe(422);
    }
  });

  it('Zona 4 deriva a WhatsApp con mensaje de destino sin datos privados ni tarifa automática', async () => {
    process.env['SHIPPING_WHATSAPP_NUMBER'] = '+54 9 11 1234-5678';
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const quote = await quoteFor(LOMA_VERDE_GENERAL_PAZ);
    expect(quote.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(quote.methods).toEqual([]);
    expect(quote.manualQuote).toMatchObject({
      reason: 'ZONE_4_MANUAL_QUOTE',
      distanceMeters: null,
      contactEmail: null,
    });
    expect(quote.manualQuote?.whatsappUrl).toMatch(/^https:\/\/wa\.me\/5491112345678\?text=/);
    const text = decodeURIComponent(quote.manualQuote!.whatsappUrl!.split('?text=')[1] ?? '');
    expect(text).toContain('Calle 10 742, Loma Verde, Buenos Aires (CP 1745)');
    expect(text).toContain('Zona 4');
    expect(text).not.toContain('Información privada');
    expect(text).not.toMatch(/correo|email|teléfono|pago|token/i);
    expect(db.shippingZone.findMany).not.toHaveBeenCalled();
    expect(db.shippingRateRule.findMany).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    try {
      requireShippingMethod(quote, 'standard_shipping');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('SHIPPING_MANUAL_QUOTE_REQUIRED');
    }
  });

  it('Zona 4 con cotización aceptada vigente bloquea un único envío estándar en ARS', async () => {
    process.env['SHIPPING_WHATSAPP_NUMBER'] = '+54 9 11 1234-5678';
    const acceptedAt = new Date('2026-12-27T11:00:00.000Z');
    const expiresAt = new Date('2026-12-27T13:00:00.000Z');
    const quote = await getShippingQuote(
      quoteDb,
      {
        storeId: 'store-1',
        subtotal: '50000.00',
        currency: 'ARS',
        fulfillment: 'delivery',
        address: LOMA_VERDE_GENERAL_PAZ,
      },
      {
        acceptedManualQuote: {
          id: 'quote-1',
          amount: '25000.50',
          currency: 'ARS',
          acceptedAt,
          expiresAt,
        },
        now: new Date('2026-12-27T12:00:00.000Z'),
      },
    );
    expect(quote.coverage).toBe('COVERED');
    expect(quote.methods).toEqual([
      {
        method: 'standard_shipping',
        label: 'Envío estándar',
        total: '25000.50',
        baseTotal: '25000.50',
        freeShippingApplied: false,
        zoneId: null,
      },
    ]);
    expect(quote.manualQuote).toBeUndefined();
    expect(quote.manualQuoteAgreement).toEqual({
      id: 'quote-1',
      amount: '25000.50',
      currency: 'ARS',
      acceptedAt: acceptedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    expect(quote.georef?.zone).toBe('ZONA_4');
    expect(quote.canonicalAddress).toMatchObject({
      city: 'Loma Verde',
      province: 'Buenos Aires',
      provinceId: '06',
      municipalityId: '060343',
      localityId: '06343020',
    });
    expect(db.shippingZone.findMany).not.toHaveBeenCalled();
    expect(db.shippingRateRule.findMany).not.toHaveBeenCalled();

    const snapshot = quoteSnapshotOf(quote, quote.methods[0]!, {
      destination: LOMA_VERDE_GENERAL_PAZ,
      currency: 'ARS',
      now: new Date('2026-12-27T12:00:00.000Z'),
    }) as Record<string, unknown>;
    expect(snapshot['destination']).toMatchObject({
      city: 'Loma Verde',
      province: 'Buenos Aires',
      provinceId: '06',
      municipalityId: '060343',
      localityId: '06343020',
    });
    expect(snapshot['manualQuote']).toEqual({
      id: 'quote-1',
      amount: '25000.50',
      currency: 'ARS',
      acceptedAt: acceptedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    expect(snapshot['rate']).toBe('25000.50');
  });

  it('Zona 4 ignora una cotización vencida, en otra moneda o con importe inválido', async () => {
    const now = new Date('2026-12-27T12:00:00.000Z');
    const base = {
      id: 'quote-1',
      amount: '25000.00',
      currency: 'ARS',
      acceptedAt: new Date('2026-12-27T11:00:00.000Z'),
      expiresAt: new Date('2026-12-27T13:00:00.000Z'),
    };
    const cases = [
      { ...base, expiresAt: new Date('2026-12-27T11:59:59.000Z') },
      { ...base, currency: 'USD' },
      { ...base, amount: '0' },
      { ...base, amount: '25000.999' },
    ];
    for (const acceptedManualQuote of cases) {
      const quote = await getShippingQuote(
        quoteDb,
        {
          storeId: 'store-1',
          subtotal: '50000.00',
          currency: 'ARS',
          fulfillment: 'delivery',
          address: LOMA_VERDE_GENERAL_PAZ,
        },
        { acceptedManualQuote, now },
      );
      expect(quote.coverage).toBe('MANUAL_QUOTE_REQUIRED');
      expect(quote.methods).toEqual([]);
      expect(quote.manualQuoteAgreement).toBeUndefined();
      expect(quote.manualQuote?.reason).toBe('ZONE_4_MANUAL_QUOTE');
    }
  });

  it('Zona 4 sin WhatsApp usa EMAIL_REPLY_TO configurado como alternativa', async () => {
    process.env['EMAIL_REPLY_TO'] = 'ventas@tienda.test';
    const quote = await quoteFor(LOMA_VERDE_GENERAL_PAZ);
    expect(quote.manualQuote).toMatchObject({
      reason: 'ZONE_4_MANUAL_QUOTE',
      whatsappUrl: null,
      contactEmail: 'ventas@tienda.test',
    });
  });

  it('Zona 4 sin WhatsApp ni EMAIL_REPLY_TO usa EMAIL_FROM válido y si no hay ninguno informa null', async () => {
    process.env['EMAIL_REPLY_TO'] = 'no-es-email';
    process.env['EMAIL_FROM'] = 'tienda@tienda.test';
    const fallback = await quoteFor(LOMA_VERDE_GENERAL_PAZ);
    expect(fallback.manualQuote).toMatchObject({
      whatsappUrl: null,
      contactEmail: 'tienda@tienda.test',
    });

    process.env['EMAIL_FROM'] = '';
    const missing = await quoteFor(LOMA_VERDE_GENERAL_PAZ);
    expect(missing.manualQuote).toMatchObject({
      whatsappUrl: null,
      contactEmail: null,
    });
  });

  it('el snapshot guarda georef y destino con IDs para conservar la dirección histórica', async () => {
    const quote = await quoteFor(LANUS_OESTE);
    const snapshot = quoteSnapshotOf(quote, quote.methods[0]!, {
      destination: LANUS_OESTE,
      currency: 'ARS',
      now: new Date('2026-12-27T12:00:00.000Z'),
    }) as Record<string, unknown>;
    expect(snapshot['georef']).toEqual({
      provinceId: '06',
      provinceName: 'Buenos Aires',
      municipalityId: '060434',
      municipalityName: 'Lanús',
      localityId: '0643401003',
      localityName: 'Lanús Oeste',
      zone: 'ZONA_1',
    });
    expect(snapshot['destination']).toEqual(LANUS_OESTE);
    expect(snapshot['rate']).toBe('10000.00');
    expect(snapshot['method']).toBe('standard_shipping');
    expect(snapshot['zoneId']).toBeNull();
    expect(snapshot['quoteDate']).toBe(quote.quotedAt);
  });
});
