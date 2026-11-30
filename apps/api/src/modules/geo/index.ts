import { TtlCache } from './cache.js';
import { assertGeoConfigReady, readGeoConfig } from './config.js';
import { createGeoapifyProviders } from './geoapify-provider.js';
import { createGeoResolver } from './resolver.js';
import type { GeoResolution, GeoResolver } from './types.js';

let cachedResolver: GeoResolver | null = null;
let overrideResolver: GeoResolver | null = null;

/**
 * Resolutor único del proceso. Se construye de forma perezosa para que la API
 * arranque sin claves de mapas cuando el flag está apagado. Antes de construir
 * se exige la configuración completa si el flag está activo (M7/M8).
 */
export function getGeoResolver(): GeoResolver {
  if (overrideResolver) {
    return overrideResolver;
  }
  if (!cachedResolver) {
    const config = readGeoConfig();
    assertGeoConfigReady(config);
    const providers = createGeoapifyProviders(config);
    cachedResolver = createGeoResolver({
      config,
      geocoding: providers.geocoding,
      routing: providers.routing,
      cache: new TtlCache<GeoResolution>(config.cacheTtlMs, config.cacheMaxEntries),
    });
  }
  return cachedResolver;
}

/**
 * Solo para pruebas: inyecta un resolutor falso y evita llamadas reales.
 * En producción no está disponible para que ningún módulo pueda sustituir la
 * resolución geográfica (B6).
 */
export function setGeoResolverForTests(resolver: GeoResolver | null): void {
  // Lista blanca: solo entornos de prueba/desarrollo pueden sustituir el
  // resolutor. Cualquier otro valor (producción, staging o ausente) se rechaza
  // para que el hook nunca sea una puerta trasera en un despliegue real (B6).
  const env = process.env['NODE_ENV'];
  if (env !== 'test' && env !== 'development') {
    throw new Error('setGeoResolverForTests solo está disponible en test/desarrollo');
  }
  overrideResolver = resolver;
}

/** Solo para pruebas: descarta el singleton y cualquier override. */
export function resetGeoResolver(): void {
  cachedResolver = null;
  overrideResolver = null;
}
