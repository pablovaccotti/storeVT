import { z } from 'zod';

// Configuración de la cobertura por distancia. Se valida con Zod al arranque:
// un valor inválido o una combinación incompleta con el flag activo detiene el
// proceso con un mensaje claro y sin exponer secretos. El flag apagado
// conserva el comportamiento anterior de zonas explícitas.
export interface GeoConfig {
  enabled: boolean;
  storeId: string | null;
  origin: { latitude: number; longitude: number } | null;
  lanusPrice: string | null;
  distancePrice: string | null;
  maxRouteMeters: number;
  whatsappNumber: string | null;
  apiKey: string;
  timeoutMs: number;
  maxRetries: number;
  retryDelayMs: number;
  minConfidence: number;
  cacheTtlMs: number;
  unreliableCacheTtlMs: number;
  cacheMaxEntries: number;
  totalDeadlineMs: number;
  maxConcurrentRequests: number;
  dailyCreditBudget: number;
}

/**
 * Error de configuración geográfica. Solo contiene nombres de variables y
 * mensajes de rango; nunca valores, direcciones ni claves.
 */
export class GeoConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Configuración geográfica inválida: ${issues.join('; ')}`);
    this.name = 'GeoConfigError';
    this.issues = issues;
  }
}

function envText(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  return typeof value === 'string' ? value.trim() : '';
}

const integerField = (label: string, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, `${label} debe ser un entero positivo`)
    .transform(Number)
    .refine(
      (value) => Number.isInteger(value) && value >= min && value <= max,
      `${label} debe estar entre ${min} y ${max}`,
    );

const decimalField = (label: string, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/, `${label} debe ser un decimal con hasta 2 decimales`)
    .transform(Number)
    .refine(
      (value) => Number.isFinite(value) && value >= min && value <= max,
      `${label} debe estar entre ${min} y ${max}`,
    );

const coordinateField = (label: string, min: number, max: number) =>
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/, `${label} debe ser un número decimal`)
    .transform(Number)
    .refine(
      (value) => Number.isFinite(value) && value >= min && value <= max,
      `${label} debe estar entre ${min} y ${max}`,
    );

const confidenceField = z
  .string()
  .regex(/^(0(\.\d+)?|1(\.0+)?)$/, 'GEOAPIFY_MIN_CONFIDENCE debe ser un número entre 0 y 1')
  .transform(Number)
  .refine(
    (value) => Number.isFinite(value) && value >= 0 && value <= 1,
    'GEOAPIFY_MIN_CONFIDENCE debe estar entre 0 y 1',
  );

const storeIdField = z
  .string()
  .trim()
  .min(1, 'SHIPPING_DISTANCE_STORE_ID no puede estar vacío')
  .max(64, 'SHIPPING_DISTANCE_STORE_ID es demasiado largo')
  .regex(/^[A-Za-z0-9_-]+$/, 'SHIPPING_DISTANCE_STORE_ID tiene caracteres inválidos');

const apiKeyField = z
  .string()
  .trim()
  .min(1, 'GEOAPIFY_API_KEY no puede estar vacía')
  .max(200, 'GEOAPIFY_API_KEY es demasiado larga')
  .regex(/^[A-Za-z0-9_-]+$/, 'GEOAPIFY_API_KEY tiene caracteres inválidos');

function parseOptional<T>(schema: z.ZodType<T>, raw: string, key: string): T | null {
  if (raw === '') {
    return null;
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new GeoConfigError([`${key}: ${result.error.issues[0]?.message ?? 'valor inválido'}`]);
  }
  return result.data;
}

function parseWithDefault<T>(schema: z.ZodType<T>, raw: string, key: string, fallback: T): T {
  if (raw === '') {
    return fallback;
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new GeoConfigError([`${key}: ${result.error.issues[0]?.message ?? 'valor inválido'}`]);
  }
  return result.data;
}

function readFlag(env: NodeJS.ProcessEnv, key: string): boolean {
  const raw = envText(env, key).toLowerCase();
  if (raw === '' || raw === 'false' || raw === '0' || raw === 'no') {
    return false;
  }
  if (raw === 'true' || raw === '1' || raw === 'yes') {
    return true;
  }
  throw new GeoConfigError([`${key}: valor booleano inválido (use true o false)`]);
}

function readOrigin(env: NodeJS.ProcessEnv): { latitude: number; longitude: number } | null {
  const rawLat = envText(env, 'SHIPPING_ORIGIN_LAT');
  const rawLng = envText(env, 'SHIPPING_ORIGIN_LNG');
  if (rawLat === '' && rawLng === '') {
    return null;
  }
  if (rawLat === '' || rawLng === '') {
    throw new GeoConfigError([
      'SHIPPING_ORIGIN_LAT y SHIPPING_ORIGIN_LNG deben configurarse juntas',
    ]);
  }
  return {
    latitude: parseOptional(
      coordinateField('SHIPPING_ORIGIN_LAT', -90, 90),
      rawLat,
      'SHIPPING_ORIGIN_LAT',
    ) as number,
    longitude: parseOptional(
      coordinateField('SHIPPING_ORIGIN_LNG', -180, 180),
      rawLng,
      'SHIPPING_ORIGIN_LNG',
    ) as number,
  };
}

function readWhatsappNumber(env: NodeJS.ProcessEnv): string | null {
  const raw = envText(env, 'SHIPPING_WHATSAPP_NUMBER');
  if (raw === '') {
    return null;
  }
  // Se aceptan separadores visuales habituales (espacios, paréntesis, puntos y
  // guiones) y los prefijos internacionales `+` o `00`. Cualquier otro carácter,
  // un prefijo local `0` o una longitud fuera de 10–15 dígitos se rechaza: no se
  // adivina un número ni se completa con dígitos inventados.
  let digits = raw.replace(/[\s().-]/g, '');
  if (digits.startsWith('+')) {
    digits = digits.slice(1);
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (!/^[1-9]\d{9,14}$/.test(digits)) {
    throw new GeoConfigError([
      'SHIPPING_WHATSAPP_NUMBER debe tener entre 10 y 15 dígitos, con código de país y sin prefijo local 0',
    ]);
  }
  return digits;
}

export function readGeoConfig(env: NodeJS.ProcessEnv = process.env): GeoConfig {
  const enabled = readFlag(env, 'SHIPPING_DISTANCE_ENABLED');
  const storeId = parseOptional(
    storeIdField,
    envText(env, 'SHIPPING_DISTANCE_STORE_ID'),
    'SHIPPING_DISTANCE_STORE_ID',
  );
  const origin = readOrigin(env);
  const lanusPrice = parseOptional(
    decimalField('SHIPPING_LANUS_PRICE', 0.01, 9_999_999_999.99),
    envText(env, 'SHIPPING_LANUS_PRICE'),
    'SHIPPING_LANUS_PRICE',
  );
  const distancePrice = parseOptional(
    decimalField('SHIPPING_DISTANCE_PRICE', 0.01, 9_999_999_999.99),
    envText(env, 'SHIPPING_DISTANCE_PRICE'),
    'SHIPPING_DISTANCE_PRICE',
  );
  const maxRouteMeters = parseWithDefault(
    integerField('SHIPPING_MAX_ROUTE_METERS', 1, 200_000),
    envText(env, 'SHIPPING_MAX_ROUTE_METERS'),
    'SHIPPING_MAX_ROUTE_METERS',
    50_000,
  );
  const whatsappNumber = readWhatsappNumber(env);
  const apiKey = parseOptional(apiKeyField, envText(env, 'GEOAPIFY_API_KEY'), 'GEOAPIFY_API_KEY');
  const timeoutMs = parseWithDefault(
    integerField('GEOAPIFY_TIMEOUT_MS', 500, 15_000),
    envText(env, 'GEOAPIFY_TIMEOUT_MS'),
    'GEOAPIFY_TIMEOUT_MS',
    3_000,
  );
  const maxRetries = parseWithDefault(
    integerField('GEOAPIFY_MAX_RETRIES', 0, 3),
    envText(env, 'GEOAPIFY_MAX_RETRIES'),
    'GEOAPIFY_MAX_RETRIES',
    1,
  );
  const retryDelayMs = parseWithDefault(
    integerField('GEOAPIFY_RETRY_DELAY_MS', 0, 2_000),
    envText(env, 'GEOAPIFY_RETRY_DELAY_MS'),
    'GEOAPIFY_RETRY_DELAY_MS',
    200,
  );
  const minConfidence = parseWithDefault(
    confidenceField,
    envText(env, 'GEOAPIFY_MIN_CONFIDENCE'),
    'GEOAPIFY_MIN_CONFIDENCE',
    0.8,
  );
  const cacheTtlMs = parseWithDefault(
    integerField('SHIPPING_GEO_CACHE_TTL_MS', 60_000, 2_592_000_000),
    envText(env, 'SHIPPING_GEO_CACHE_TTL_MS'),
    'SHIPPING_GEO_CACHE_TTL_MS',
    86_400_000,
  );
  const unreliableCacheTtlMs = parseWithDefault(
    integerField('SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS', 60_000, 86_400_000),
    envText(env, 'SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS'),
    'SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS',
    300_000,
  );
  const cacheMaxEntries = parseWithDefault(
    integerField('SHIPPING_GEO_CACHE_MAX_ENTRIES', 10, 10_000),
    envText(env, 'SHIPPING_GEO_CACHE_MAX_ENTRIES'),
    'SHIPPING_GEO_CACHE_MAX_ENTRIES',
    500,
  );
  const totalDeadlineMs = parseWithDefault(
    integerField('GEOAPIFY_TOTAL_DEADLINE_MS', 1_000, 30_000),
    envText(env, 'GEOAPIFY_TOTAL_DEADLINE_MS'),
    'GEOAPIFY_TOTAL_DEADLINE_MS',
    8_000,
  );
  const maxConcurrentRequests = parseWithDefault(
    integerField('GEOAPIFY_MAX_CONCURRENT', 1, 50),
    envText(env, 'GEOAPIFY_MAX_CONCURRENT'),
    'GEOAPIFY_MAX_CONCURRENT',
    5,
  );
  const dailyCreditBudget = parseWithDefault(
    integerField('GEOAPIFY_DAILY_CREDIT_BUDGET', 1, 1_000_000),
    envText(env, 'GEOAPIFY_DAILY_CREDIT_BUDGET'),
    'GEOAPIFY_DAILY_CREDIT_BUDGET',
    3_000,
  );
  if (unreliableCacheTtlMs > cacheTtlMs) {
    throw new GeoConfigError([
      'SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS no puede superar SHIPPING_GEO_CACHE_TTL_MS',
    ]);
  }

  return {
    enabled,
    storeId,
    origin,
    lanusPrice: lanusPrice === null ? null : lanusPrice.toFixed(2),
    distancePrice: distancePrice === null ? null : distancePrice.toFixed(2),
    maxRouteMeters,
    whatsappNumber,
    apiKey: apiKey ?? '',
    timeoutMs,
    maxRetries,
    retryDelayMs,
    minConfidence,
    cacheTtlMs,
    unreliableCacheTtlMs,
    cacheMaxEntries,
    totalDeadlineMs,
    maxConcurrentRequests,
    dailyCreditBudget,
  };
}

/**
 * Exige la configuración mínima cuando el flag está activo. Se invoca al
 * arranque y antes de construir el resolutor. Si falta la tienda objetivo no
 * se degrada a ninguna tienda: el proceso no acepta solicitudes con una
 * configuración incompleta (M7/M8).
 */
export function assertGeoConfigReady(config: GeoConfig): void {
  if (!config.enabled) {
    return;
  }
  const issues: string[] = [];
  if (!config.storeId) {
    issues.push('SHIPPING_DISTANCE_STORE_ID es obligatoria cuando SHIPPING_DISTANCE_ENABLED=true');
  }
  if (!config.origin) {
    issues.push(
      'SHIPPING_ORIGIN_LAT y SHIPPING_ORIGIN_LNG son obligatorias cuando SHIPPING_DISTANCE_ENABLED=true',
    );
  }
  if (!config.apiKey) {
    issues.push('GEOAPIFY_API_KEY es obligatoria cuando SHIPPING_DISTANCE_ENABLED=true');
  }
  // Sin al menos una tarifa aprobada no existe cotización automática posible.
  // No se inventa un importe ni se habilita el flag con precios incompletos.
  if (config.lanusPrice === null && config.distancePrice === null) {
    issues.push(
      'SHIPPING_LANUS_PRICE o SHIPPING_DISTANCE_PRICE son obligatorias cuando SHIPPING_DISTANCE_ENABLED=true',
    );
  }
  if (issues.length > 0) {
    throw new GeoConfigError(issues);
  }
}

/** Resumen sanitizado para logs de arranque: nunca incluye claves ni valores. */
export function geoConfigSummary(config: GeoConfig): Record<string, unknown> {
  return {
    enabled: config.enabled,
    storeConfigured: config.storeId !== null,
    originConfigured: config.origin !== null,
    apiKeyConfigured: config.apiKey !== '',
    pricesConfigured: config.lanusPrice !== null || config.distancePrice !== null,
    maxRouteMeters: config.maxRouteMeters,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries,
    retryDelayMs: config.retryDelayMs,
    minConfidence: config.minConfidence,
    cacheTtlMs: config.cacheTtlMs,
    unreliableCacheTtlMs: config.unreliableCacheTtlMs,
    cacheMaxEntries: config.cacheMaxEntries,
    totalDeadlineMs: config.totalDeadlineMs,
    maxConcurrentRequests: config.maxConcurrentRequests,
    dailyCreditBudget: config.dailyCreditBudget,
  };
}
