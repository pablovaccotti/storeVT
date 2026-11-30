import { describe, expect, it } from 'vitest';
import {
  assertGeoConfigReady,
  GeoConfigError,
  geoConfigSummary,
  readGeoConfig,
} from '../src/modules/geo/config.js';

function env(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    SHIPPING_DISTANCE_ENABLED: 'false',
    SHIPPING_DISTANCE_STORE_ID: '',
    SHIPPING_ORIGIN_LAT: '',
    SHIPPING_ORIGIN_LNG: '',
    SHIPPING_LANUS_PRICE: '',
    SHIPPING_DISTANCE_PRICE: '',
    SHIPPING_MAX_ROUTE_METERS: '50000',
    SHIPPING_WHATSAPP_NUMBER: '',
    GEOAPIFY_API_KEY: '',
    GEOAPIFY_TIMEOUT_MS: '3000',
    GEOAPIFY_MAX_RETRIES: '1',
    GEOAPIFY_RETRY_DELAY_MS: '200',
    GEOAPIFY_MIN_CONFIDENCE: '0.8',
    GEOAPIFY_TOTAL_DEADLINE_MS: '8000',
    GEOAPIFY_MAX_CONCURRENT: '5',
    GEOAPIFY_DAILY_CREDIT_BUDGET: '3000',
    SHIPPING_GEO_CACHE_TTL_MS: '86400000',
    SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS: '300000',
    SHIPPING_GEO_CACHE_MAX_ENTRIES: '500',
    ...overrides,
  };
}

function completeEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return env({
    SHIPPING_DISTANCE_ENABLED: 'true',
    SHIPPING_DISTANCE_STORE_ID: 'store-1',
    SHIPPING_ORIGIN_LAT: '-34.7',
    SHIPPING_ORIGIN_LNG: '-58.4',
    SHIPPING_LANUS_PRICE: '5000.00',
    SHIPPING_DISTANCE_PRICE: '8000.00',
    GEOAPIFY_API_KEY: 'test-key',
    ...overrides,
  });
}

function configErrorOf(callback: () => void): GeoConfigError {
  try {
    callback();
  } catch (error) {
    expect(error).toBeInstanceOf(GeoConfigError);
    return error as GeoConfigError;
  }
  throw new Error('Se esperaba GeoConfigError');
}

describe('readGeoConfig', () => {
  it('acepta la configuración por defecto con el flag apagado', () => {
    const config = readGeoConfig(env());
    expect(config.enabled).toBe(false);
    expect(config.storeId).toBeNull();
    expect(config.origin).toBeNull();
    expect(config.maxRouteMeters).toBe(50_000);
    expect(config.timeoutMs).toBe(3_000);
    expect(config.cacheTtlMs).toBe(86_400_000);
    expect(config.unreliableCacheTtlMs).toBe(300_000);
  });

  it('acepta una configuración completa con el flag activo', () => {
    const config = readGeoConfig(completeEnv());
    expect(config.enabled).toBe(true);
    expect(config.storeId).toBe('store-1');
    expect(config.origin).toEqual({ latitude: -34.7, longitude: -58.4 });
    expect(config.lanusPrice).toBe('5000.00');
    expect(config.distancePrice).toBe('8000.00');
    expect(config.apiKey).toBe('test-key');
    expect(() => assertGeoConfigReady(config)).not.toThrow();
  });

  it('exige tienda, origen, clave y al menos una tarifa con el flag activo', () => {
    const error = configErrorOf(() =>
      assertGeoConfigReady(
        readGeoConfig(
          completeEnv({
            SHIPPING_DISTANCE_STORE_ID: '',
            SHIPPING_ORIGIN_LAT: '',
            SHIPPING_ORIGIN_LNG: '',
            GEOAPIFY_API_KEY: '',
            SHIPPING_LANUS_PRICE: '',
            SHIPPING_DISTANCE_PRICE: '',
          }),
        ),
      ),
    );
    expect(error.issues.join(' ')).toContain('SHIPPING_DISTANCE_STORE_ID');
    expect(error.issues.join(' ')).toContain('SHIPPING_ORIGIN_LAT');
    expect(error.issues.join(' ')).toContain('GEOAPIFY_API_KEY');
    expect(error.issues.join(' ')).toContain('SHIPPING_LANUS_PRICE');
  });

  it('no imprime la API Key ni valores sensibles en el error', () => {
    const error = configErrorOf(() =>
      readGeoConfig(env({ GEOAPIFY_API_KEY: 'secreto con espacios' })),
    );
    expect(error.message).toContain('GEOAPIFY_API_KEY');
    expect(error.message).not.toContain('secreto con espacios');
    expect(JSON.stringify(error.issues)).not.toContain('secreto con espacios');
  });

  it.each([
    ['coordenada no numérica', { SHIPPING_ORIGIN_LAT: 'NaN' }],
    ['coordenada infinita', { SHIPPING_ORIGIN_LNG: 'Infinity' }],
    ['latitud fuera de rango', { SHIPPING_ORIGIN_LAT: '91' }],
    ['longitud fuera de rango', { SHIPPING_ORIGIN_LNG: '-181' }],
    ['solo una coordenada', { SHIPPING_ORIGIN_LAT: '-34.7' }],
  ])('rechaza %s', (_label, overrides) => {
    expect(() => readGeoConfig(env(overrides))).toThrow(GeoConfigError);
  });

  it.each([
    ['timeout cero', { GEOAPIFY_TIMEOUT_MS: '0' }],
    ['timeout negativo', { GEOAPIFY_TIMEOUT_MS: '-1' }],
    ['timeout decimal', { GEOAPIFY_TIMEOUT_MS: '1500.5' }],
    ['timeout en notación científica', { GEOAPIFY_TIMEOUT_MS: '1e3' }],
    ['reintentos fuera de rango', { GEOAPIFY_MAX_RETRIES: '4' }],
    ['retraso negativo', { GEOAPIFY_RETRY_DELAY_MS: '-10' }],
    ['TTL cero', { SHIPPING_GEO_CACHE_TTL_MS: '0' }],
    ['capacidad de caché cero', { SHIPPING_GEO_CACHE_MAX_ENTRIES: '0' }],
    ['confianza mayor a 1', { GEOAPIFY_MIN_CONFIDENCE: '1.2' }],
    ['confianza negativa', { GEOAPIFY_MIN_CONFIDENCE: '-0.1' }],
    ['distancia máxima cero', { SHIPPING_MAX_ROUTE_METERS: '0' }],
    ['deadline total cero', { GEOAPIFY_TOTAL_DEADLINE_MS: '0' }],
    ['concurrencia cero', { GEOAPIFY_MAX_CONCURRENT: '0' }],
    ['presupuesto cero', { GEOAPIFY_DAILY_CREDIT_BUDGET: '0' }],
  ])('rechaza %s', (_label, overrides) => {
    expect(() => readGeoConfig(env(overrides))).toThrow(GeoConfigError);
  });

  it('rechaza importes fuera de Decimal(12,2) o con formato inesperado', () => {
    expect(() => readGeoConfig(env({ SHIPPING_LANUS_PRICE: '10000000000.00' }))).toThrow(
      GeoConfigError,
    );
    expect(() => readGeoConfig(env({ SHIPPING_DISTANCE_PRICE: '1e3' }))).toThrow(GeoConfigError);
    expect(() => readGeoConfig(env({ SHIPPING_DISTANCE_PRICE: '10.999' }))).toThrow(GeoConfigError);
    expect(() => readGeoConfig(env({ SHIPPING_LANUS_PRICE: '-1' }))).toThrow(GeoConfigError);
  });

  it('normaliza prefijos de WhatsApp y rechaza números inválidos', () => {
    expect(
      readGeoConfig(env({ SHIPPING_WHATSAPP_NUMBER: '+54 9 11 1234-5678' })).whatsappNumber,
    ).toBe('5491112345678');
    expect(readGeoConfig(env({ SHIPPING_WHATSAPP_NUMBER: '005491112345678' })).whatsappNumber).toBe(
      '5491112345678',
    );
    expect(() => readGeoConfig(env({ SHIPPING_WHATSAPP_NUMBER: '123456789' }))).toThrow(
      GeoConfigError,
    );
    expect(() => readGeoConfig(env({ SHIPPING_WHATSAPP_NUMBER: '01112345678' }))).toThrow(
      GeoConfigError,
    );
    expect(() => readGeoConfig(env({ SHIPPING_WHATSAPP_NUMBER: '+54 abc 1234' }))).toThrow(
      GeoConfigError,
    );
    expect(() => readGeoConfig(env({ SHIPPING_WHATSAPP_NUMBER: '1234567890123456' }))).toThrow(
      GeoConfigError,
    );
  });

  it('rechaza identificadores de tienda inválidos', () => {
    expect(() => readGeoConfig(env({ SHIPPING_DISTANCE_STORE_ID: 'store 1' }))).toThrow(
      GeoConfigError,
    );
    expect(() => readGeoConfig(env({ SHIPPING_DISTANCE_STORE_ID: 'x'.repeat(65) }))).toThrow(
      GeoConfigError,
    );
  });

  it('exige que el TTL no confiable no supere el TTL normal', () => {
    expect(() =>
      readGeoConfig(
        env({
          SHIPPING_GEO_CACHE_TTL_MS: '60000',
          SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS: '120000',
        }),
      ),
    ).toThrow(GeoConfigError);
  });

  it('no acepta booleanos alternativos inesperados', () => {
    expect(() => readGeoConfig(env({ SHIPPING_DISTANCE_ENABLED: 'si' }))).toThrow(GeoConfigError);
    expect(readGeoConfig(env({ SHIPPING_DISTANCE_ENABLED: '1' })).enabled).toBe(true);
  });

  it('el resumen sanitizado no incluye la clave', () => {
    const summary = geoConfigSummary(readGeoConfig(completeEnv()));
    expect(summary['apiKeyConfigured']).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('test-key');
  });
});
