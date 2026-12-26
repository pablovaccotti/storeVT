import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeCityKey } from '@tienda-saas/validation';
import { TtlCache } from '../src/modules/geo/cache.js';
import type { GeoConfig } from '../src/modules/geo/config.js';
import { resetGeoResolver, setGeoResolverForTests } from '../src/modules/geo/index.js';
import { createGeoResolver } from '../src/modules/geo/resolver.js';
import type { GeoResolution, GeoResolver } from '../src/modules/geo/types.js';
import {
  getShippingQuote,
  requireShippingMethod,
} from '../src/modules/storefront/shipping-config.service.js';

const CABA = {
  street: 'Av. Corrientes',
  number: '1234',
  city: 'CABA',
  province: 'C',
  postalCode: '1043',
};

const GBA = {
  street: 'Calle Falsa',
  number: '123',
  city: 'Quilmes',
  province: 'B',
  postalCode: '1878',
};

const LANUS = {
  street: 'Calle Falsa',
  number: '123',
  city: 'Remedios de Escalada',
  province: 'B',
  postalCode: '1826',
};

function resolved(overrides: Partial<GeoResolution> = {}): GeoResolution {
  return {
    status: 'RESOLVED',
    reason: null,
    isLanusPartido: false,
    distanceMeters: 12_000,
    geocode: null,
    ...overrides,
  };
}

function fakeResolver(resolution: GeoResolution): GeoResolver {
  return { resolve: vi.fn(async () => resolution) };
}

function geoConfig(): GeoConfig {
  return {
    enabled: true,
    storeId: 'store-1',
    origin: { latitude: -34.7, longitude: -58.4 },
    lanusPrice: '5000.00',
    distancePrice: '8000.00',
    maxRouteMeters: 50_000,
    whatsappNumber: '5491100000000',
    apiKey: 'test-key',
    timeoutMs: 3_000,
    maxRetries: 0,
    retryDelayMs: 0,
    minConfidence: 0.8,
    cacheTtlMs: 60_000,
    unreliableCacheTtlMs: 300_000,
    cacheMaxEntries: 100,
    totalDeadlineMs: 8_000,
    maxConcurrentRequests: 5,
    dailyCreditBudget: 3_000,
  };
}

function cabaZone() {
  return {
    id: 'zone-caba',
    provinceCode: 'C',
    cityKey: normalizeCityKey('CABA'),
    postalCodePrefix: '',
    createdAt: new Date('2024-01-01T00:00:00Z'),
    methods: [{ method: 'local_delivery', price: { toString: () => '10000.00' } }],
  };
}

function dbWith(zones: unknown[] = []) {
  return {
    storeShippingConfig: { findUnique: async () => null },
    shippingZone: { findMany: async () => zones },
    shippingRateRule: { findMany: async () => [] },
  } as never;
}

function quote(address: unknown, options?: { geoCacheOnly?: boolean }) {
  return getShippingQuote(
    dbWith([]),
    { storeId: 'store-1', subtotal: '0.00', fulfillment: 'delivery', address },
    options,
  );
}

beforeEach(() => {
  vi.stubEnv('SHIPPING_DISTANCE_PRICE', '8000');
  vi.stubEnv('SHIPPING_LANUS_PRICE', '5000');
  vi.stubEnv('SHIPPING_WHATSAPP_NUMBER', '5491100000000');
  vi.stubEnv('SHIPPING_MAX_ROUTE_METERS', '50000');
});

afterEach(() => {
  resetGeoResolver();
  vi.unstubAllEnvs();
});

describe('cotización con cobertura por distancia', () => {
  it('las zonas explícitas tienen prioridad y CABA conserva ARS 10.000', async () => {
    const resolver: GeoResolver = { resolve: vi.fn() };
    setGeoResolverForTests(resolver);

    const result = await getShippingQuote(dbWith([cabaZone()]), {
      storeId: 'store-1',
      subtotal: '0.00',
      fulfillment: 'delivery',
      address: CABA,
    });

    expect(result.coverage).toBe('COVERED');
    expect(result.methods).toEqual([
      expect.objectContaining({ method: 'local_delivery', total: '10000.00', zoneId: 'zone-caba' }),
    ]);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it('con el flag apagado conserva NOT_COVERED cuando no hay zona que coincida', async () => {
    setGeoResolverForTests(
      fakeResolver({ ...resolved(), status: 'DISABLED', distanceMeters: null }),
    );
    const result = await getShippingQuote(dbWith([cabaZone()]), {
      storeId: 'store-1',
      subtotal: '0.00',
      fulfillment: 'delivery',
      address: GBA,
    });
    expect(result.coverage).toBe('NOT_COVERED');
    expect(result.methods).toEqual([]);
  });

  it('el retiro sigue siendo ARS 0 sin consultar distancia', async () => {
    const resolver: GeoResolver = { resolve: vi.fn() };
    setGeoResolverForTests(resolver);
    const result = await getShippingQuote(dbWith([]), {
      storeId: 'store-1',
      subtotal: '0.00',
      fulfillment: 'pickup',
      address: null,
    });
    expect(result.coverage).toBe('COVERED');
    expect(result.methods).toEqual([expect.objectContaining({ method: 'pickup', total: '0.00' })]);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it.each([
    [49_999, 'COVERED'],
    [50_000, 'COVERED'],
    [50_001, 'MANUAL_QUOTE_REQUIRED'],
  ])('aplica el límite exacto de 50.000 m: %i m => %s', async (distance, coverage) => {
    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: distance })));
    const result = await quote(GBA);
    expect(result.coverage).toBe(coverage);
    if (coverage === 'COVERED') {
      expect(result.methods[0]).toMatchObject({
        method: 'local_delivery',
        total: '8000.00',
        zoneId: null,
      });
    } else {
      expect(result.manualQuote).toMatchObject({ reason: 'OUT_OF_RANGE' });
    }
  });

  it('Lanús usa la tarifa de Lanús para todo el partido', async () => {
    setGeoResolverForTests(
      fakeResolver(resolved({ isLanusPartido: true, distanceMeters: 12_000 })),
    );
    const result = await quote(LANUS);
    expect(result.coverage).toBe('COVERED');
    expect(result.methods[0]).toMatchObject({ method: 'local_delivery', total: '5000.00' });
  });

  it('Lanús cae a la tarifa general si no hay tarifa específica', async () => {
    vi.stubEnv('SHIPPING_LANUS_PRICE', '');
    setGeoResolverForTests(fakeResolver(resolved({ isLanusPartido: true })));
    const result = await quote(LANUS);
    expect(result.coverage).toBe('COVERED');
    expect(result.methods[0]).toMatchObject({ total: '8000.00' });
  });

  it('sin tarifa configurada no inventa un precio automático', async () => {
    vi.stubEnv('SHIPPING_LANUS_PRICE', '');
    vi.stubEnv('SHIPPING_DISTANCE_PRICE', '');
    setGeoResolverForTests(fakeResolver(resolved()));
    const result = await quote(GBA);
    expect(result.coverage).toBe('RATES_UNAVAILABLE');
    expect(result.methods).toEqual([]);
  });

  it('un fallo del proveedor deriva a indisponibilidad sin precio', async () => {
    setGeoResolverForTests(
      fakeResolver({
        status: 'UNAVAILABLE',
        reason: 'PROVIDER_UNAVAILABLE',
        isLanusPartido: false,
        distanceMeters: null,
        geocode: null,
      }),
    );
    const result = await quote(GBA);
    expect(result.coverage).toBe('RATES_UNAVAILABLE');
    expect(result.methods).toEqual([]);
  });

  it('una dirección imprecisa deriva a cotización manual', async () => {
    setGeoResolverForTests(
      fakeResolver({
        status: 'UNRELIABLE',
        reason: 'LOW_PRECISION',
        isLanusPartido: false,
        distanceMeters: null,
        geocode: null,
      }),
    );
    const result = await quote(GBA);
    expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(result.manualQuote?.reason).toBe('LOW_PRECISION');
    expect(result.manualQuote?.whatsappUrl).toContain('https://wa.me/5491100000000?text=');
  });

  it('no expone enlace de WhatsApp si no hay número configurado', async () => {
    vi.stubEnv('SHIPPING_WHATSAPP_NUMBER', '');
    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: 60_000 })));
    const result = await quote(GBA);
    expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(result.manualQuote?.whatsappUrl).toBeNull();
  });

  it('el cliente no puede imponer distancia, cobertura ni precio', async () => {
    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: 50_001 })));
    const tampered = {
      ...GBA,
      distanceMeters: 1,
      coverage: 'COVERED',
      price: '1.00',
      total: '1.00',
      shippingTotal: '1.00',
      shippingMethod: 'local_delivery',
    };
    const result = await quote(tampered);
    expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(result.methods).toEqual([]);

    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: 10_000 })));
    const covered = await quote({ ...tampered, distanceMeters: 10_000 });
    expect(covered.coverage).toBe('COVERED');
    expect(covered.methods[0]?.total).toBe('8000.00');
  });

  it('rechaza el método cuando la cotización es manual', async () => {
    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: 80_000 })));
    const result = await quote(GBA);
    expect(() => requireShippingMethod(result, 'local_delivery')).toThrowError(
      expect.objectContaining({ code: 'SHIPPING_MANUAL_QUOTE_REQUIRED' }),
    );
  });

  it('en transacción usa solo caché y falla seguro si no está disponible', async () => {
    const resolve = vi.fn(async (_input, options?: { cacheOnly?: boolean }) =>
      options?.cacheOnly
        ? {
            status: 'UNAVAILABLE' as const,
            reason: 'PROVIDER_UNAVAILABLE' as const,
            isLanusPartido: false,
            distanceMeters: null,
            geocode: null,
          }
        : resolved(),
    );
    setGeoResolverForTests({ resolve });

    const result = await quote(GBA, { geoCacheOnly: true });

    expect(resolve).toHaveBeenCalledWith(expect.anything(), { cacheOnly: true });
    expect(result.coverage).toBe('RATES_UNAVAILABLE');
  });

  it('integra geocodificación, ruta y cotización con proveedores simulados', async () => {
    const geocoding = {
      geocode: vi.fn(async () => [
        {
          latitude: -34.7,
          longitude: -58.4,
          precision: 'BUILDING' as const,
          confidence: 0.95,
          countryCode: 'ar',
          stateCode: 'B',
          state: 'Buenos Aires',
          county: 'Quilmes',
          district: '',
          city: 'Quilmes',
          postalCode: '1878',
          resultType: 'building',
        },
      ]),
    };
    const routing = {
      route: vi.fn(async () => ({ distanceMeters: 50_001, durationSeconds: 900 })),
    };
    setGeoResolverForTests(
      createGeoResolver({
        config: geoConfig(),
        geocoding,
        routing,
        cache: new TtlCache<GeoResolution>(60_000, 100),
      }),
    );

    const result = await quote(GBA);

    expect(geocoding.geocode).toHaveBeenCalledTimes(1);
    expect(routing.route).toHaveBeenCalledTimes(1);
    expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(result.manualQuote).toMatchObject({ reason: 'OUT_OF_RANGE', distanceMeters: 50_001 });
  });

  it('muestra la distancia exacta sin redondear 50.001 m a 50,0 km', async () => {
    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: 50_001 })));
    const result = await quote(GBA);
    expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(result.manualQuote?.distanceMeters).toBe(50_001);
    expect(result.manualQuote?.message).toContain('50.001 m');
    expect(result.manualQuote?.message).toContain('50,001 km');
    expect(result.manualQuote?.message).not.toContain('50,0 km');
  });

  it('usa mensajes distintos por motivo y no muestra distancia inventada', async () => {
    const reasons = ['LOW_PRECISION', 'ADDRESS_INCOMPLETE', 'AMBIGUOUS_ADDRESS'] as const;
    const messages = new Set<string>();
    for (const reason of reasons) {
      setGeoResolverForTests(
        fakeResolver({
          status: 'UNRELIABLE',
          reason,
          isLanusPartido: false,
          distanceMeters: null,
          geocode: null,
        }),
      );
      const result = await quote(GBA);
      expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
      expect(result.manualQuote?.reason).toBe(reason);
      expect(result.manualQuote?.distanceMeters).toBeNull();
      expect(result.manualQuote?.message).toBeTruthy();
      expect(result.manualQuote?.message).not.toContain('Distancia');
      messages.add(result.manualQuote?.message ?? '');
    }
    expect(messages.size).toBe(reasons.length);
  });

  it('no muestra distancia cuando la ruta no se pudo calcular', async () => {
    setGeoResolverForTests(
      fakeResolver({
        status: 'UNRELIABLE',
        reason: 'OUT_OF_RANGE',
        isLanusPartido: false,
        distanceMeters: null,
        geocode: null,
      }),
    );
    const result = await quote(GBA);
    expect(result.coverage).toBe('MANUAL_QUOTE_REQUIRED');
    expect(result.manualQuote?.distanceMeters).toBeNull();
    expect(result.manualQuote?.message).not.toContain('La distancia por ruta');
  });

  it('expone el motivo de indisponibilidad del proveedor', async () => {
    setGeoResolverForTests(
      fakeResolver({
        status: 'UNAVAILABLE',
        reason: 'PROVIDER_UNAVAILABLE',
        isLanusPartido: false,
        distanceMeters: null,
        geocode: null,
      }),
    );
    const result = await quote(GBA);
    expect(result.coverage).toBe('RATES_UNAVAILABLE');
    expect(result.unavailableReason).toBe('PROVIDER_UNAVAILABLE');
  });

  it('no aplica cobertura por distancia con moneda distinta de ARS', async () => {
    const resolve = vi.fn(async () => resolved());
    setGeoResolverForTests({ resolve });
    const result = await getShippingQuote(
      dbWith([cabaZone()]),
      {
        storeId: 'store-1',
        subtotal: '0.00',
        currency: 'USD',
        fulfillment: 'delivery',
        address: GBA,
      },
      {},
    );
    expect(result.coverage).toBe('NOT_COVERED');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('ignora un subtotal impuesto por el llamador', async () => {
    setGeoResolverForTests(fakeResolver(resolved({ distanceMeters: 60_000 })));
    const normal = await quote(GBA);
    const inflated = await getShippingQuote(
      dbWith([]),
      {
        storeId: 'store-1',
        subtotal: '999999999.99',
        fulfillment: 'delivery',
        address: GBA,
      },
      {},
    );
    expect(inflated.coverage).toBe(normal.coverage);
    expect(inflated.manualQuote?.message).toBe(normal.manualQuote?.message);
  });

  it('integra Lanús por división administrativa con tarifa automática', async () => {
    const geocoding = {
      geocode: vi.fn(async () => [
        {
          latitude: -34.7,
          longitude: -58.4,
          precision: 'BUILDING' as const,
          confidence: 0.95,
          countryCode: 'ar',
          stateCode: 'B',
          state: 'Buenos Aires',
          county: 'Partido de Lanús',
          district: '',
          city: 'Remedios de Escalada',
          postalCode: '1826',
          resultType: 'building',
        },
      ]),
    };
    const routing = {
      route: vi.fn(async () => ({ distanceMeters: 12_000, durationSeconds: 900 })),
    };
    setGeoResolverForTests(
      createGeoResolver({
        config: geoConfig(),
        geocoding,
        routing,
        cache: new TtlCache<GeoResolution>(60_000, 100),
      }),
    );

    const result = await quote(LANUS);

    expect(result.coverage).toBe('COVERED');
    expect(result.methods[0]).toMatchObject({ method: 'local_delivery', total: '5000.00' });
  });
});
