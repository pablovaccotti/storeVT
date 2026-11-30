import { describe, expect, it, vi } from 'vitest';
import { TtlCache } from '../src/modules/geo/cache.js';
import type { GeoConfig } from '../src/modules/geo/config.js';
import { createGeoResolver } from '../src/modules/geo/resolver.js';
import { GeoProviderError } from '../src/modules/geo/types.js';
import type {
  GeoResolution,
  GeocodeResult,
  GeocodingProvider,
  RoutingProvider,
} from '../src/modules/geo/types.js';

const ADDRESS = {
  street: 'Calle Falsa',
  number: '123',
  city: 'Lanús Oeste',
  province: 'B',
  postalCode: '1824',
};

function config(overrides: Partial<GeoConfig> = {}): GeoConfig {
  return {
    enabled: true,
    storeId: 'store-1',
    origin: { latitude: -34.7, longitude: -58.4 },
    lanusPrice: '5000.00',
    distancePrice: '8000.00',
    maxRouteMeters: 50_000,
    whatsappNumber: null,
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
    ...overrides,
  };
}

function geocode(overrides: Partial<GeocodeResult> = {}): GeocodeResult {
  return {
    latitude: -34.7,
    longitude: -58.4,
    precision: 'BUILDING',
    confidence: 0.95,
    countryCode: 'ar',
    stateCode: 'B',
    state: 'Buenos Aires',
    county: 'Lanús',
    district: '',
    city: 'Lanús Oeste',
    postalCode: '1824',
    resultType: 'building',
    ...overrides,
  };
}

function setup(
  options: {
    results?: GeocodeResult[];
    route?: { distanceMeters: number; durationSeconds: number | null };
    geocodeError?: unknown;
    routeError?: unknown;
    config?: Partial<GeoConfig>;
  } = {},
) {
  const geocoding: GeocodingProvider = {
    geocode: vi.fn(async () => {
      if (options.geocodeError) {
        throw options.geocodeError;
      }
      return options.results ?? [geocode()];
    }),
  };
  const routing: RoutingProvider = {
    route: vi.fn(async () => {
      if (options.routeError) {
        throw options.routeError;
      }
      return options.route ?? { distanceMeters: 12_000, durationSeconds: 900 };
    }),
  };
  const cache = new TtlCache<GeoResolution>(60_000, 100);
  const resolver = createGeoResolver({
    config: config(options.config),
    geocoding,
    routing,
    cache,
  });
  return { resolver, geocoding, routing, cache };
}

describe('createGeoResolver', () => {
  it('con el flag apagado devuelve DISABLED sin tocar proveedores', async () => {
    const { resolver, geocoding, routing } = setup({ config: { enabled: false } });
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      {
        status: 'DISABLED',
        reason: null,
      },
    );
    expect(geocoding.geocode).not.toHaveBeenCalled();
    expect(routing.route).not.toHaveBeenCalled();
  });

  it('no se activa para otra tienda', async () => {
    const { resolver, geocoding } = setup();
    await expect(resolver.resolve({ storeId: 'otra', address: ADDRESS })).resolves.toMatchObject({
      status: 'DISABLED',
    });
    expect(geocoding.geocode).not.toHaveBeenCalled();
  });

  it('sin tienda objetivo queda deshabilitado sin degradar a otras tiendas', async () => {
    const withoutStore = setup({ config: { storeId: null } }).resolver;
    await expect(
      withoutStore.resolve({ storeId: 'store-1', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'DISABLED', reason: null });
    await expect(
      withoutStore.resolve({ storeId: 'otra', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'DISABLED', reason: null });
  });

  it('falla seguro para la tienda configurada si falta clave u origen', async () => {
    const withoutKey = setup({ config: { apiKey: '' } }).resolver;
    await expect(
      withoutKey.resolve({ storeId: 'store-1', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'CONFIG_MISSING' });

    const withoutOrigin = setup({ config: { origin: null } }).resolver;
    await expect(
      withoutOrigin.resolve({ storeId: 'store-1', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'CONFIG_MISSING' });
  });

  it('sin calle o altura deriva a revisión manual', async () => {
    const { resolver, geocoding } = setup();
    await expect(
      resolver.resolve({
        storeId: 'store-1',
        address: { ...ADDRESS, street: '', number: '' },
      }),
    ).resolves.toMatchObject({ status: 'UNRELIABLE', reason: 'ADDRESS_INCOMPLETE' });
    expect(geocoding.geocode).not.toHaveBeenCalled();
  });

  it('reconoce todo el partido de Lanús por división administrativa', async () => {
    const { resolver } = setup({
      results: [
        geocode({ county: 'Partido de Lanús', city: 'Remedios de Escalada', postalCode: '1826' }),
      ],
    });
    const resolution = await resolver.resolve({
      storeId: 'store-1',
      address: { ...ADDRESS, postalCode: '1826' },
    });
    expect(resolution).toMatchObject({ status: 'RESOLVED', isLanusPartido: true });
    expect(resolution.distanceMeters).toBe(12_000);
  });

  it('no resuelve si la provincia o el código postal contradicen al proveedor', async () => {
    const provinceMismatch = setup({
      results: [geocode({ stateCode: 'C' })],
    }).resolver;
    await expect(
      provinceMismatch.resolve({ storeId: 'store-1', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'UNRELIABLE', reason: 'LOW_PRECISION' });

    const postalMismatch = setup({
      results: [geocode({ postalCode: '9999' })],
    }).resolver;
    await expect(
      postalMismatch.resolve({ storeId: 'store-1', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'UNRELIABLE', reason: 'LOW_PRECISION' });
  });

  it('resuelve distintas localidades del partido de Lanús', async () => {
    for (const [city, postalCode] of [
      ['Lanús Oeste', '1824'],
      ['Lanús Este', '1824'],
      ['Remedios de Escalada', '1826'],
      ['Monte Chingolo', '1825'],
      ['Valentín Alsina', '1822'],
    ] as const) {
      const { resolver } = setup({
        results: [geocode({ county: 'Lanús', city, postalCode })],
      });
      await expect(
        resolver.resolve({
          storeId: 'store-1',
          address: { ...ADDRESS, city, postalCode },
        }),
      ).resolves.toMatchObject({ status: 'RESOLVED', isLanusPartido: true });
    }
  });

  it('no confunde el texto de la ciudad con la división administrativa', async () => {
    const { resolver } = setup({
      results: [geocode({ county: 'Quilmes', city: 'Lanús Oeste' })],
    });
    const resolution = await resolver.resolve({ storeId: 'store-1', address: ADDRESS });
    expect(resolution.isLanusPartido).toBe(false);
  });

  it('rechaza baja confianza o precisión de área', async () => {
    const lowConfidence = setup({ results: [geocode({ confidence: 0.5 })] }).resolver;
    await expect(
      lowConfidence.resolve({ storeId: 'store-1', address: ADDRESS }),
    ).resolves.toMatchObject({ status: 'UNRELIABLE', reason: 'LOW_PRECISION' });

    const area = setup({ results: [geocode({ precision: 'AREA', resultType: 'city' })] }).resolver;
    await expect(area.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject({
      status: 'UNRELIABLE',
      reason: 'LOW_PRECISION',
    });
  });

  it('detecta direcciones ambiguas y no elige un candidato al azar', async () => {
    const { resolver, routing } = setup({
      results: [
        geocode({ county: 'Lanús', city: 'Lanús Oeste' }),
        geocode({
          latitude: -34.6,
          longitude: -58.3,
          county: 'Avellaneda',
          city: 'Avellaneda',
        }),
      ],
    });
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      {
        status: 'UNRELIABLE',
        reason: 'AMBIGUOUS_ADDRESS',
      },
    );
    expect(routing.route).not.toHaveBeenCalled();
  });

  it('falla seguro si la ruta falla o expira', async () => {
    const { resolver } = setup({
      routeError: new GeoProviderError('TIMEOUT', 'timeout', true),
    });
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      {
        status: 'UNAVAILABLE',
        reason: 'PROVIDER_UNAVAILABLE',
      },
    );
  });

  it('falla seguro si la geocodificación falla', async () => {
    const { resolver } = setup({
      geocodeError: new GeoProviderError('RATE_LIMIT', 'limit', true, 429),
    });
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      {
        status: 'UNAVAILABLE',
        reason: 'PROVIDER_UNAVAILABLE',
      },
    );
  });

  it('usa la caché y evita llamadas repetidas', async () => {
    const { resolver, geocoding, routing } = setup();
    await resolver.resolve({ storeId: 'store-1', address: ADDRESS });
    await resolver.resolve({ storeId: 'store-1', address: ADDRESS });
    expect(geocoding.geocode).toHaveBeenCalledTimes(1);
    expect(routing.route).toHaveBeenCalledTimes(1);
  });

  it('en modo cacheOnly no hace red y falla seguro si no hay caché', async () => {
    const { resolver, geocoding } = setup();
    await expect(
      resolver.resolve({ storeId: 'store-1', address: ADDRESS }, { cacheOnly: true }),
    ).resolves.toMatchObject({ status: 'UNAVAILABLE', reason: 'PROVIDER_UNAVAILABLE' });
    expect(geocoding.geocode).not.toHaveBeenCalled();

    await resolver.resolve({ storeId: 'store-1', address: ADDRESS });
    await expect(
      resolver.resolve({ storeId: 'store-1', address: ADDRESS }, { cacheOnly: true }),
    ).resolves.toMatchObject({ status: 'RESOLVED' });
    expect(geocoding.geocode).toHaveBeenCalledTimes(1);
  });

  it('aísla la tienda configurada: otra tienda no hereda CONFIG_MISSING', async () => {
    const { resolver, geocoding } = setup({ config: { apiKey: '' } });
    await expect(resolver.resolve({ storeId: 'otra', address: ADDRESS })).resolves.toMatchObject({
      status: 'DISABLED',
      reason: null,
    });
    expect(geocoding.geocode).not.toHaveBeenCalled();
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      { status: 'CONFIG_MISSING' },
    );
  });

  it('cachea un resultado no confiable solo con TTL corto y se recupera', async () => {
    let now = 1_000_000;
    const cache = new TtlCache<GeoResolution>(86_400_000, 100, () => now);
    let results: GeocodeResult[] = [geocode({ confidence: 0.4 })];
    const geocoding: GeocodingProvider = {
      geocode: vi.fn(async () => results),
    };
    const routing: RoutingProvider = {
      route: vi.fn(async () => ({ distanceMeters: 12_000, durationSeconds: 900 })),
    };
    const resolver = createGeoResolver({
      config: config({ unreliableCacheTtlMs: 300_000 }),
      geocoding,
      routing,
      cache,
    });

    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      { status: 'UNRELIABLE', reason: 'LOW_PRECISION' },
    );

    // Dentro de los 5 minutos no se vuelve a llamar al proveedor.
    now += 299_999;
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      { status: 'UNRELIABLE' },
    );
    expect(geocoding.geocode).toHaveBeenCalledTimes(1);

    // Pasado el TTL corto se reintenta y un proveedor recuperado resuelve.
    results = [geocode()];
    now += 2;
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      { status: 'RESOLVED' },
    );
    expect(geocoding.geocode).toHaveBeenCalledTimes(2);

    // El resultado confiable usa el TTL normal.
    now += 86_399_999;
    await expect(
      resolver.resolve({ storeId: 'store-1', address: ADDRESS }, { cacheOnly: true }),
    ).resolves.toMatchObject({ status: 'RESOLVED' });
    expect(geocoding.geocode).toHaveBeenCalledTimes(2);
  });

  it('no cachea fallos transitorios del proveedor', async () => {
    let calls = 0;
    const geocoding: GeocodingProvider = {
      geocode: vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          throw new GeoProviderError('TIMEOUT', 'timeout', true);
        }
        return [geocode()];
      }),
    };
    const routing: RoutingProvider = {
      route: vi.fn(async () => ({ distanceMeters: 12_000, durationSeconds: 900 })),
    };
    const resolver = createGeoResolver({
      config: config(),
      geocoding,
      routing,
      cache: new TtlCache<GeoResolution>(86_400_000, 100),
    });

    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      { status: 'UNAVAILABLE' },
    );
    await expect(resolver.resolve({ storeId: 'store-1', address: ADDRESS })).resolves.toMatchObject(
      { status: 'RESOLVED' },
    );
    expect(geocoding.geocode).toHaveBeenCalledTimes(2);
  });

  it('normaliza espacios, acentos y puntuación sin unir direcciones distintas', async () => {
    const { resolver, geocoding } = setup();
    await resolver.resolve({
      storeId: 'store-1',
      address: { ...ADDRESS, street: 'Av.  Corrientes', number: '123' },
    });
    await resolver.resolve({
      storeId: 'store-1',
      address: { ...ADDRESS, street: 'AV CORRIENTES', number: '123' },
    });
    expect(geocoding.geocode).toHaveBeenCalledTimes(1);

    await resolver.resolve({
      storeId: 'store-1',
      address: { ...ADDRESS, street: 'Av. Corrientes', number: '124' },
    });
    expect(geocoding.geocode).toHaveBeenCalledTimes(2);
  });

  it('no comparte caché entre tiendas', async () => {
    const { resolver, geocoding } = setup();
    await resolver.resolve({ storeId: 'store-1', address: ADDRESS });
    await resolver.resolve({ storeId: 'store-2', address: ADDRESS });
    expect(geocoding.geocode).toHaveBeenCalledTimes(1);
  });
});
