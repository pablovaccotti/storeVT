import { describe, expect, it, vi } from 'vitest';
import type { GeoConfig } from '../src/modules/geo/config.js';
import {
  createGeoapifyProviders,
  type FetchLike,
  type HttpResponseLike,
} from '../src/modules/geo/geoapify-provider.js';
import { GeoProviderError } from '../src/modules/geo/types.js';

function config(overrides: Partial<GeoConfig> = {}): GeoConfig {
  return {
    enabled: true,
    storeId: 'store-1',
    origin: { latitude: -34.7, longitude: -58.4 },
    lanusPrice: null,
    distancePrice: null,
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

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: headers ? { get: (name: string) => headers[name.toLowerCase()] ?? null } : undefined,
  };
}

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

const ADDRESS = {
  street: 'Calle Falsa',
  number: '123',
  city: 'Lanús',
  province: 'B',
  postalCode: '1824',
};

describe('createGeoapifyProviders', () => {
  it('mapea geocodificación estructurada y usa la clave en la URL', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({
        results: [
          {
            lat: -34.7,
            lon: -58.4,
            result_type: 'building',
            housenumber: '123',
            rank: { confidence: 0.95 },
            country_code: 'ar',
            state_code: 'AR-B',
            state: 'Buenos Aires',
            county: 'Lanús',
            city: 'Lanús Oeste',
            postcode: '1824',
          },
        ],
      }),
    );
    const providers = createGeoapifyProviders(config(), fetchImpl);

    const results = await providers.geocoding.geocode(ADDRESS);

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      latitude: -34.7,
      longitude: -58.4,
      precision: 'BUILDING',
      confidence: 0.95,
      countryCode: 'ar',
      stateCode: 'B',
      county: 'Lanús',
      city: 'Lanús Oeste',
      postalCode: '1824',
    });
    const url = String(fetchImpl.mock.calls[0]?.[0]);
    expect(url).toContain('apiKey=test-key');
    expect(url).toContain('countrycode%3Aar');
    expect(url).toContain('bias=proximity');
  });

  it('rechaza resultados sin coordenadas válidas', async () => {
    const providers = createGeoapifyProviders(config(), async () =>
      jsonResponse({ results: [{ lat: 'x', lon: null }] }),
    );
    await expect(providers.geocoding.geocode(ADDRESS)).resolves.toEqual([]);
  });

  it('reintenta ante 429 y luego devuelve el resultado', async () => {
    const fetchImpl = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse({}, 429))
      .mockResolvedValueOnce(jsonResponse({ results: [] }));
    const providers = createGeoapifyProviders(config({ maxRetries: 1 }), fetchImpl);

    await expect(providers.geocoding.geocode(ADDRESS)).resolves.toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('falla de forma segura ante 500 persistente', async () => {
    const providers = createGeoapifyProviders(config(), async () => jsonResponse({}, 500));
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      name: 'GeoProviderError',
      kind: 'HTTP',
      status: 500,
    });
  });

  it('falla de forma segura ante JSON inválido', async () => {
    const providers = createGeoapifyProviders(config(), async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json');
      },
    }));
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'INVALID_RESPONSE',
    });
  });

  it('trata un aborto como timeout', async () => {
    const providers = createGeoapifyProviders(config(), async () => {
      throw abortError();
    });
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'TIMEOUT',
      retryable: true,
    });
  });

  it('no llama al proveedor si falta la clave', async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const providers = createGeoapifyProviders(config({ apiKey: '' }), fetchImpl);
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toBeInstanceOf(GeoProviderError);
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'MISSING_CONFIG',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('calcula la distancia de ruta y rechaza respuestas inválidas', async () => {
    const ok = createGeoapifyProviders(config(), async () =>
      jsonResponse({ features: [{ properties: { distance: 12_345.4, time: 900 } }] }),
    );
    await expect(
      ok.routing.route(
        { latitude: -34.7, longitude: -58.4 },
        { latitude: -34.6, longitude: -58.3 },
      ),
    ).resolves.toEqual({ distanceMeters: 12_345.4, durationSeconds: 900 });

    const invalid = createGeoapifyProviders(config(), async () =>
      jsonResponse({ features: [{ properties: { distance: 'nope' } }] }),
    );
    await expect(
      invalid.routing.route(
        { latitude: -34.7, longitude: -58.4 },
        { latitude: -34.6, longitude: -58.3 },
      ),
    ).rejects.toMatchObject({ kind: 'INVALID_RESPONSE' });
  });

  it('rechaza coordenadas inválidas antes de llamar al proveedor', async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const providers = createGeoapifyProviders(config(), fetchImpl);
    await expect(
      providers.routing.route({ latitude: 100, longitude: -58.4 }, { latitude: 0, longitude: 0 }),
    ).rejects.toMatchObject({ kind: 'INVALID_INPUT' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('aborta una solicitud individual por timeout', async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(abortError()));
      });
    const providers = createGeoapifyProviders(
      config({ timeoutMs: 20, maxRetries: 0, totalDeadlineMs: 1_000 }),
      fetchImpl,
    );

    const started = Date.now();
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'TIMEOUT',
      retryable: true,
    });
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('respeta el deadline total aunque queden reintentos', async () => {
    const fetchImpl = vi.fn<FetchLike>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(abortError()));
        }),
    );
    const providers = createGeoapifyProviders(
      config({ timeoutMs: 3_000, maxRetries: 3, totalDeadlineMs: 60_000 }),
      fetchImpl,
    );

    const started = Date.now();
    await expect(
      providers.geocoding.geocode(ADDRESS, { deadlineAt: Date.now() + 50 }),
    ).rejects.toMatchObject({ kind: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(500);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('respeta Retry-After en un 429 antes de reintentar', async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse({}, 429, { 'retry-after': '1' }))
      .mockResolvedValueOnce(jsonResponse({ results: [] }));
    const providers = createGeoapifyProviders(config({ maxRetries: 1 }), fetchImpl, {
      sleep,
      random: () => 0,
    });

    await expect(providers.geocoding.geocode(ADDRESS)).resolves.toEqual([]);
    expect(sleep).toHaveBeenCalledWith(1_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('no reintenta un 4xx no recuperable', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse({}, 400));
    const providers = createGeoapifyProviders(config({ maxRetries: 3 }), fetchImpl);
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'HTTP',
      status: 400,
      retryable: false,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('abre el circuit breaker tras fallos repetidos y se recupera', async () => {
    let now = 0;
    let fail = true;
    const fetchImpl = vi.fn<FetchLike>(async () =>
      fail ? jsonResponse({}, 500) : jsonResponse({ results: [] }),
    );
    const providers = createGeoapifyProviders(config({ maxRetries: 0 }), fetchImpl, {
      now: () => now,
      sleep: async () => {},
      circuitFailureThreshold: 2,
      circuitCooldownMs: 1_000,
    });

    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({ kind: 'HTTP' });
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({ kind: 'HTTP' });
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'CIRCUIT_OPEN',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    now = 1_001;
    fail = false;
    await expect(providers.geocoding.geocode(ADDRESS)).resolves.toEqual([]);
    await expect(providers.geocoding.geocode(ADDRESS)).resolves.toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('trata un proveedor inalcanzable como error controlado', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => {
      throw new Error('ECONNREFUSED');
    });
    const providers = createGeoapifyProviders(config({ maxRetries: 1 }), fetchImpl, {
      sleep: async () => {},
    });
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'HTTP',
      retryable: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('limita la concurrencia contra el proveedor', async () => {
    let active = 0;
    let maxActive = 0;
    const pending: Array<() => void> = [];
    const fetchImpl: FetchLike = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      return new Promise<HttpResponseLike>((resolve) => {
        pending.push(() => {
          active -= 1;
          resolve(jsonResponse({ results: [] }));
        });
      });
    };
    const providers = createGeoapifyProviders(config(), fetchImpl, {
      maxConcurrentRequests: 1,
    });

    const first = providers.geocoding.geocode(ADDRESS);
    const second = providers.geocoding.geocode(ADDRESS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pending).toHaveLength(1);

    pending.shift()?.();
    await first;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pending).toHaveLength(1);

    pending.shift()?.();
    await second;
    expect(maxActive).toBe(1);
  });

  it('clasifica como timeout un aborto durante la lectura del cuerpo', async () => {
    const providers = createGeoapifyProviders(config(), async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw abortError();
      },
    }));
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'TIMEOUT',
      retryable: true,
    });
  });

  it('respeta el presupuesto diario de créditos', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse({ results: [] }));
    const providers = createGeoapifyProviders(config({ dailyCreditBudget: 1 }), fetchImpl);
    await expect(providers.geocoding.geocode(ADDRESS)).resolves.toEqual([]);
    await expect(providers.geocoding.geocode(ADDRESS)).rejects.toMatchObject({
      kind: 'QUOTA_EXHAUSTED',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
