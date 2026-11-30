import { normalizePostalCodeDigits, normalizeProvinceCode } from '@tienda-saas/validation';
import type { TtlCache } from './cache.js';
import type { GeoConfig } from './config.js';
import { GeoProviderError } from './types.js';
import type {
  GeoAddressInput,
  GeocodeResult,
  GeocodingProvider,
  GeoResolution,
  GeoResolver,
  ManualQuoteReason,
  RoutingProvider,
} from './types.js';

export interface GeoResolverDeps {
  config: GeoConfig;
  geocoding: GeocodingProvider;
  routing: RoutingProvider;
  cache: TtlCache<GeoResolution>;
}

const STOPWORDS = new Set([
  'partido',
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'provincia',
  'ciudad',
]);

// Localidades no ambiguas del partido de Lanús. Solo se usan como respaldo
// cuando el proveedor no informa `county` ni `district`; nunca se comparan
// contra el texto libre del comprador.
const LANUS_LOCALITIES = [
  'remedios de escalada',
  'monte chingolo',
  'valentin alsina',
  'lanus este',
  'lanus oeste',
];

// Normalización estable para claves de caché y comparaciones administrativas:
// sin acentos, minúsculas, puntuación colapsada y espacios simples. No elimina
// dígitos ni altera la identidad de una dirección distinta.
function normalizeField(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensOf(value: string): string[] {
  return normalizeField(value)
    .split(' ')
    .filter((token) => token.length > 0 && !STOPWORDS.has(token));
}

function sameTokens(a: string, b: string): boolean {
  const left = tokensOf(a);
  const right = tokensOf(b);
  if (left.length === 0 && right.length === 0) {
    return true;
  }
  if (left.length !== right.length) {
    return false;
  }
  return left.every((token) => right.includes(token));
}

// Lanús se reconoce por la división administrativa estructurada que devuelve
// el proveedor. El partido (county) manda; si falta, se usa `district` y luego
// la ciudad/localidad. Nunca se usa el texto que escribió el comprador. Así
// todo el partido (Lanús Este/Oeste, Remedios de Escalada, Monte Chingolo,
// Valentín Alsina, etc.) queda identificado de la misma forma (H2).
export function isLanusAdminDivision(result: GeocodeResult): boolean {
  const stateCode = result.stateCode.trim().toUpperCase();
  // Si el proveedor informa una provincia distinta de Buenos Aires, no es el
  // partido de Lanús aunque el nombre coincida.
  if (stateCode !== '' && stateCode !== 'B') {
    return false;
  }
  const county = tokensOf(result.county);
  if (county.length > 0) {
    return county.includes('lanus');
  }
  const district = tokensOf(result.district);
  if (district.length > 0) {
    return district.includes('lanus');
  }
  const city = tokensOf(result.city);
  if (city.includes('lanus')) {
    return true;
  }
  const cityText = normalizeField(result.city);
  return LANUS_LOCALITIES.some((locality) => cityText.includes(locality));
}

function emptyResolution(
  status: GeoResolution['status'],
  reason: ManualQuoteReason | null,
): GeoResolution {
  return { status, reason, isLanusPartido: false, distanceMeters: null, geocode: null };
}

// Clave estructurada: JSON evita colisiones por separadores (`|`) en los
// campos y la normalización deduplica variantes de puntuación/espacios (C1/B12).
function cacheKeyOf(storeId: string, address: GeoAddressInput): string {
  return JSON.stringify([
    storeId,
    normalizeField(address.street),
    normalizeField(address.number),
    normalizeField(address.city),
    normalizeField(address.province),
    normalizeField(address.postalCode),
  ]);
}

function isAmbiguous(top: GeocodeResult, second: GeocodeResult): boolean {
  // Comparación por tokens canónicos: "Partido de Lanús" y "Lanús" son la
  // misma división administrativa (M1).
  const sameCounty =
    sameTokens(top.county, second.county) && sameTokens(top.district, second.district);
  const sameCity = sameTokens(top.city, second.city);
  const nearby =
    Math.abs(top.latitude - second.latitude) < 0.001 &&
    Math.abs(top.longitude - second.longitude) < 0.001;
  return !(sameCounty && sameCity && nearby);
}

function provinceMatches(result: GeocodeResult, provinceCode: string | null): boolean {
  if (!provinceCode) {
    return true;
  }
  const resultCode = result.stateCode.trim().toUpperCase();
  // Sin dato no se puede contradecir; con dato debe coincidir.
  return resultCode === '' || resultCode === provinceCode;
}

function postalMatches(result: GeocodeResult, postalDigits: string): boolean {
  if (postalDigits.length < 3) {
    return true;
  }
  const resultDigits = normalizePostalCodeDigits(result.postalCode);
  return resultDigits.length < 3 || resultDigits === postalDigits;
}

interface PickedResult {
  result: GeocodeResult | null;
  reason: ManualQuoteReason | null;
}

function pickResult(
  results: GeocodeResult[],
  minConfidence: number,
  address: GeoAddressInput,
): PickedResult {
  const inCountry = results.filter((result) => result.countryCode === 'ar');
  if (inCountry.length === 0) {
    return { result: null, reason: 'LOW_PRECISION' };
  }
  const provinceCode = normalizeProvinceCode(address.province);
  const postalDigits = normalizePostalCodeDigits(address.postalCode);
  // Un candidato con provincia o CP incompatible no puede cotizarse
  // automáticamente aunque tenga buena confianza (M2/T7).
  const consistent = inCountry.filter(
    (result) => provinceMatches(result, provinceCode) && postalMatches(result, postalDigits),
  );
  if (consistent.length === 0) {
    return { result: null, reason: 'LOW_PRECISION' };
  }
  const ranked = [...consistent].sort((a, b) => b.confidence - a.confidence);
  const top = ranked[0];
  if (!top || top.confidence < minConfidence) {
    return { result: null, reason: 'LOW_PRECISION' };
  }
  if (top.precision !== 'BUILDING' && top.precision !== 'STREET') {
    return { result: null, reason: 'LOW_PRECISION' };
  }
  const second = ranked[1];
  // Dos candidatos casi empatados en zonas distintas son una dirección
  // ambigua: no se elige uno al azar ni se cotiza automáticamente.
  if (second && second.confidence >= top.confidence - 0.02 && isAmbiguous(top, second)) {
    return { result: null, reason: 'AMBIGUOUS_ADDRESS' };
  }
  return { result: top, reason: null };
}

function failureResolution(error: unknown): GeoResolution {
  if (error instanceof GeoProviderError && error.kind === 'MISSING_CONFIG') {
    return emptyResolution('CONFIG_MISSING', 'CONFIG_MISSING');
  }
  return emptyResolution('UNAVAILABLE', 'PROVIDER_UNAVAILABLE');
}

export function createGeoResolver(deps: GeoResolverDeps): GeoResolver {
  const { config, geocoding, routing, cache } = deps;

  return {
    async resolve(input, options): Promise<GeoResolution> {
      if (!config.enabled) {
        return emptyResolution('DISABLED', null);
      }
      // M7: si falta la tienda objetivo, la cobertura por distancia queda
      // deshabilitada y cada tienda conserva su comportamiento anterior por
      // zonas. El arranque rechaza esta configuración; nunca se convierte un
      // error de configuración en `CONFIG_MISSING` para todas las tiendas.
      if (!config.storeId) {
        return emptyResolution('DISABLED', null);
      }
      if (config.storeId !== input.storeId) {
        return emptyResolution('DISABLED', null);
      }
      // Solo la tienda configurada puede quedar indisponible por falta de
      // clave/origen; las demás tiendas conservan su cobertura por zonas.
      if (!config.apiKey || !config.origin) {
        return emptyResolution('CONFIG_MISSING', 'CONFIG_MISSING');
      }
      if (!input.address.street.trim() || !input.address.number.trim()) {
        return emptyResolution('UNRELIABLE', 'ADDRESS_INCOMPLETE');
      }

      const key = cacheKeyOf(input.storeId, input.address);
      const cached = cache.get(key);
      if (cached) {
        return cached;
      }
      // Dentro de una transacción de checkout no se hace I/O de red: si no hay
      // caché se falla seguro y la cotización deriva a revisión/manual.
      if (options?.cacheOnly) {
        return emptyResolution('UNAVAILABLE', 'PROVIDER_UNAVAILABLE');
      }

      // Deadline total compartido por geocodificación y ruteo (M9).
      const deadlineAt = Date.now() + config.totalDeadlineMs;
      let results: GeocodeResult[];
      try {
        results = await geocoding.geocode(input.address, { deadlineAt });
      } catch (error) {
        return failureResolution(error);
      }

      const picked = pickResult(results, config.minConfidence, input.address);
      if (!picked.result) {
        const resolution = emptyResolution('UNRELIABLE', picked.reason ?? 'LOW_PRECISION');
        // Un resultado no confiable no debe bloquear la dirección durante 24 h:
        // se cachea con TTL corto y un reintento puede recuperarla (M6).
        cache.set(key, resolution, config.unreliableCacheTtlMs);
        return resolution;
      }

      const result = picked.result;
      let distanceMeters: number;
      try {
        const route = await routing.route(
          config.origin,
          {
            latitude: result.latitude,
            longitude: result.longitude,
          },
          { deadlineAt },
        );
        distanceMeters = route.distanceMeters;
      } catch (error) {
        return failureResolution(error);
      }

      const resolution: GeoResolution = {
        status: 'RESOLVED',
        reason: null,
        isLanusPartido: isLanusAdminDivision(result),
        distanceMeters,
        geocode: result,
      };
      cache.set(key, resolution);
      return resolution;
    },
  };
}
