import type {
  GeocodeResult,
  GeocodingProvider,
  GeoPrecision,
  ProviderCallOptions,
  RoutingProvider,
} from './types.js';
import { GeoProviderError } from './types.js';
import type { GeoConfig } from './config.js';

// Tipos mínimos para poder inyectar un fetch falso en pruebas sin depender de
// los tipos DOM ni de undici.
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  headers?: {
    get(name: string): string | null;
  };
}

export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<HttpResponseLike>;

interface GeoapifyProviders {
  geocoding: GeocodingProvider;
  routing: RoutingProvider;
}

/**
 * Punto de inyección para pruebas de resiliencia. En producción se usan el
 * reloj real, `Math.random` y `setTimeout`; las pruebas pueden sustituirlos
 * para verificar el circuit breaker y el deadline sin esperas reales.
 */
export interface GeoapifyRuntime {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
  maxConcurrentRequests?: number;
}

const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 5;
const DEFAULT_CIRCUIT_COOLDOWN_MS = 30_000;
const MAX_RETRY_AFTER_MS = 10_000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = textOf(value).trim();
    if (text !== '') {
      return text;
    }
  }
  return '';
}

function isValidCoordinate(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

// Los resultados se filtran por `countrycode:ar`, pero un cuerpo malformado
// podría devolver (0,0) o coordenadas de otro continente. Este rango amplio de
// Argentina descarta esos casos antes de cotizar.
function isArgentinaCoordinate(latitude: number, longitude: number): boolean {
  return latitude >= -56 && latitude <= -21 && longitude >= -74 && longitude <= -53;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'AbortError') ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'AbortError')
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timeoutError(): GeoProviderError {
  return new GeoProviderError('TIMEOUT', 'El proveedor no respondió a tiempo', true);
}

function circuitOpenError(): GeoProviderError {
  return new GeoProviderError(
    'CIRCUIT_OPEN',
    'El proveedor está temporalmente deshabilitado por fallos repetidos',
    false,
  );
}

function quotaExhaustedError(): GeoProviderError {
  return new GeoProviderError(
    'QUOTA_EXHAUSTED',
    'Se agotó el presupuesto diario del proveedor',
    false,
  );
}

function retryAfterMsOf(headers: HttpResponseLike['headers'], now: number): number {
  const raw = headers?.get('retry-after')?.trim();
  if (!raw) {
    return 0;
  }
  // Solo segundos enteros no negativos o una fecha HTTP. Se evitan formatos
  // alternativos como hexadecimales o notación científica.
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const date = Date.parse(raw);
  if (Number.isFinite(date)) {
    return Math.min(Math.max(date - now, 0), MAX_RETRY_AFTER_MS);
  }
  return 0;
}

class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly threshold: number,
    private readonly cooldownMs: number,
    private readonly now: () => number,
  ) {}

  canRequest(): boolean {
    if (this.failures < this.threshold) {
      return true;
    }
    return this.now() - this.openedAt >= this.cooldownMs;
  }

  onSuccess(): void {
    this.failures = 0;
    this.openedAt = 0;
  }

  onFailure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) {
      this.openedAt = this.now();
    }
  }
}

class DailyBudget {
  private dayKey: string;
  private used = 0;

  constructor(
    private readonly limit: number,
    private readonly now: () => number,
  ) {
    this.dayKey = this.keyOf(now());
  }

  private keyOf(epoch: number): string {
    return new Date(epoch).toISOString().slice(0, 10);
  }

  private rollover(): void {
    const key = this.keyOf(this.now());
    if (key !== this.dayKey) {
      this.dayKey = key;
      this.used = 0;
    }
  }

  consume(): boolean {
    this.rollover();
    if (this.used >= this.limit) {
      return false;
    }
    this.used += 1;
    return true;
  }
}

interface Waiter {
  resolve: () => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Semáforo con cola justa. Evita ráfagas contra el proveedor y libera el
 * turno al siguiente en la cola. Si el deadline se agota esperando, rechaza
 * con TIMEOUT en lugar de acumular solicitudes.
 */
class ConcurrencyLimiter {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(private readonly max: number) {}

  acquire(deadlineAt: number, now: () => number): Promise<() => void> {
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve(this.releaseFunction());
    }
    return new Promise<() => void>((resolve, reject) => {
      const wait = deadlineAt - now();
      if (wait <= 0) {
        reject(timeoutError());
        return;
      }
      const waiter: Waiter = {
        resolve: () => resolve(this.releaseFunction()),
        reject,
        timer: null,
      };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) {
          this.waiters.splice(index, 1);
        }
        reject(timeoutError());
      }, wait);
      this.waiters.push(waiter);
    });
  }

  private releaseFunction(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const next = this.waiters.shift();
      if (next) {
        if (next.timer) {
          clearTimeout(next.timer);
        }
        // El turno se transfiere: `active` no cambia.
        next.resolve();
        return;
      }
      this.active -= 1;
    };
  }
}

interface ProviderState {
  breaker: CircuitBreaker;
  limiter: ConcurrencyLimiter;
  budget: DailyBudget;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

async function requestJson(
  url: string,
  config: GeoConfig,
  fetchImpl: FetchLike,
  state: ProviderState,
  deadlineAt: number,
): Promise<unknown> {
  if (!state.breaker.canRequest()) {
    throw circuitOpenError();
  }

  let lastError: GeoProviderError | null = null;

  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    // Otra solicitud concurrente pudo abrir el circuito mientras esperábamos:
    // no se amplifica el error con reintentos adicionales.
    if (!state.breaker.canRequest()) {
      throw circuitOpenError();
    }
    const remaining = deadlineAt - state.now();
    if (remaining <= 0) {
      throw timeoutError();
    }
    if (!state.budget.consume()) {
      throw quotaExhaustedError();
    }

    const timeout = Math.min(config.timeoutMs, remaining);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let retryAfterMs = 0;
    let release: () => void;
    try {
      release = await state.limiter.acquire(deadlineAt, state.now);
    } catch (error) {
      clearTimeout(timer);
      throw error;
    }

    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (response.ok) {
        try {
          const payload = await response.json();
          state.breaker.onSuccess();
          return payload;
        } catch (error) {
          // Un aborto durante la lectura del cuerpo sigue siendo un timeout,
          // no una respuesta inválida (B4).
          if (isAbortError(error)) {
            throw timeoutError();
          }
          throw new GeoProviderError('INVALID_RESPONSE', 'Respuesta inválida del proveedor');
        }
      }
      if (response.status === 429) {
        lastError = new GeoProviderError(
          'RATE_LIMIT',
          'El proveedor limitó las solicitudes',
          true,
          429,
        );
        retryAfterMs = retryAfterMsOf(response.headers, state.now());
      } else if (response.status >= 500) {
        lastError = new GeoProviderError(
          'HTTP',
          `El proveedor respondió con estado ${response.status}`,
          true,
          response.status,
        );
        retryAfterMs = retryAfterMsOf(response.headers, state.now());
      } else {
        throw new GeoProviderError(
          'HTTP',
          `El proveedor rechazó la solicitud con estado ${response.status}`,
          false,
          response.status,
        );
      }
    } catch (error) {
      if (error instanceof GeoProviderError) {
        if (!error.retryable) {
          throw error;
        }
        lastError = error;
      } else if (isAbortError(error)) {
        lastError = timeoutError();
      } else {
        lastError = new GeoProviderError('HTTP', 'No se pudo contactar al proveedor', true);
      }
    } finally {
      clearTimeout(timer);
      release();
    }

    if (attempt >= config.maxRetries) {
      state.breaker.onFailure();
      throw lastError ?? new GeoProviderError('HTTP', 'El proveedor no respondió', false);
    }

    const remainingAfter = deadlineAt - state.now();
    if (remainingAfter <= 0) {
      state.breaker.onFailure();
      throw timeoutError();
    }
    const base = config.retryDelayMs;
    const backoff = base > 0 ? base * 2 ** attempt : 0;
    const jitter = base > 0 ? Math.floor(state.random() * base) : 0;
    const wait = Math.min(Math.max(backoff + jitter, retryAfterMs), remainingAfter);
    if (wait > 0) {
      await state.sleep(wait);
    }
  }

  state.breaker.onFailure();
  throw lastError ?? new GeoProviderError('HTTP', 'El proveedor no respondió', false);
}

function precisionOf(resultType: string, hasHouseNumber: boolean): GeoPrecision {
  if (
    ['building', 'housenumber', 'address'].includes(resultType) ||
    (resultType === 'street' && hasHouseNumber)
  ) {
    return 'BUILDING';
  }
  if (resultType === 'street') {
    return 'STREET';
  }
  if (
    ['postcode', 'city', 'county', 'state', 'country', 'locality', 'district', 'suburb'].includes(
      resultType,
    )
  ) {
    return 'AREA';
  }
  return 'UNKNOWN';
}

function mapGeocodeResult(value: unknown): GeocodeResult | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  // Se exige un número real: `Number(null)`, `Number('')` y `Number(false)`
  // producen 0 y harían pasar una coordenada inválida como válida (C2).
  const latitude = finiteNumber(record['lat']);
  const longitude = finiteNumber(record['lon']);
  if (
    latitude === null ||
    longitude === null ||
    !isValidCoordinate(latitude, longitude) ||
    !isArgentinaCoordinate(latitude, longitude)
  ) {
    return null;
  }
  const rank = asRecord(record['rank']);
  const confidence = finiteNumber(rank?.['confidence']) ?? 0;
  const resultType = textOf(record['result_type']).toLowerCase();
  const stateCode = firstText(record['state_code']).toUpperCase().split('-').pop() ?? '';

  return {
    latitude,
    longitude,
    precision: precisionOf(resultType, firstText(record['housenumber']) !== ''),
    confidence,
    countryCode: textOf(record['country_code']).toLowerCase(),
    stateCode,
    state: firstText(record['state']),
    county: firstText(record['county']),
    district: firstText(record['district']),
    city: firstText(
      record['city'],
      record['locality'],
      record['suburb'],
      record['town'],
      record['village'],
    ),
    postalCode: firstText(record['postcode']),
    resultType,
  };
}

export function createGeoapifyProviders(
  config: GeoConfig,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
  runtime: GeoapifyRuntime = {},
): GeoapifyProviders {
  const now = runtime.now ?? (() => Date.now());
  const sleep = runtime.sleep ?? delay;
  const random = runtime.random ?? Math.random;
  const breaker = new CircuitBreaker(
    Math.max(1, runtime.circuitFailureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD),
    Math.max(0, runtime.circuitCooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS),
    now,
  );
  const limiter = new ConcurrencyLimiter(
    Math.max(1, runtime.maxConcurrentRequests ?? config.maxConcurrentRequests),
  );
  const budget = new DailyBudget(config.dailyCreditBudget, now);
  const state: ProviderState = { breaker, limiter, budget, now, sleep, random };

  function deadlineOf(options?: ProviderCallOptions): number {
    return options?.deadlineAt ?? now() + config.totalDeadlineMs;
  }

  function requireKey(): void {
    if (!config.apiKey) {
      throw new GeoProviderError('MISSING_CONFIG', 'Falta configurar la clave de Geoapify', false);
    }
  }

  const geocoding: GeocodingProvider = {
    async geocode(input, options) {
      requireKey();
      const text = [input.street, input.number, input.city, input.province, input.postalCode]
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .join(', ');

      const url = new URL('https://api.geoapify.com/v1/geocode/search');
      url.searchParams.set('text', text);
      url.searchParams.set('filter', 'countrycode:ar');
      url.searchParams.set('lang', 'es');
      url.searchParams.set('limit', '5');
      url.searchParams.set('format', 'json');
      if (config.origin) {
        // Geoapify espera longitud,latitud en bias=proximity.
        url.searchParams.set(
          'bias',
          `proximity:${config.origin.longitude},${config.origin.latitude}`,
        );
      }
      // La clave viaja como query param porque es el mecanismo del proveedor;
      // nunca se registra ni se incluye en mensajes de error.
      url.searchParams.set('apiKey', config.apiKey);

      const payload = await requestJson(
        url.toString(),
        config,
        fetchImpl,
        state,
        deadlineOf(options),
      );
      const results = asRecord(payload)?.['results'];
      if (!Array.isArray(results)) {
        throw new GeoProviderError('INVALID_RESPONSE', 'Respuesta de geocodificación inválida');
      }
      return results
        .map((result) => mapGeocodeResult(result))
        .filter((result): result is GeocodeResult => result !== null);
    },
  };

  const routing: RoutingProvider = {
    async route(origin, destination, options) {
      requireKey();
      if (
        !isValidCoordinate(origin.latitude, origin.longitude) ||
        !isValidCoordinate(destination.latitude, destination.longitude)
      ) {
        throw new GeoProviderError('INVALID_INPUT', 'Coordenadas inválidas para calcular la ruta');
      }

      const url = new URL('https://api.geoapify.com/v1/routing');
      url.searchParams.set(
        'waypoints',
        `${origin.latitude},${origin.longitude}|${destination.latitude},${destination.longitude}`,
      );
      url.searchParams.set('mode', 'drive');
      url.searchParams.set('units', 'metric');
      url.searchParams.set('apiKey', config.apiKey);

      const payload = await requestJson(
        url.toString(),
        config,
        fetchImpl,
        state,
        deadlineOf(options),
      );
      const features = asRecord(payload)?.['features'];
      const first = Array.isArray(features) ? asRecord(features[0]) : null;
      const properties = asRecord(first?.['properties']);
      const distance = finiteNumber(properties?.['distance']);
      // Cero, null, cadena vacía o booleano no son una distancia de ruta
      // válida: se falla seguro en lugar de cotizar como si fuera 0 m (C2).
      if (distance === null || distance <= 0 || distance > 20_000_000) {
        throw new GeoProviderError('INVALID_RESPONSE', 'Distancia de ruta inválida');
      }
      const time = finiteNumber(properties?.['time']);
      return {
        // No se redondea antes de comparar: 50.000 m exactos entran y
        // 50.000,4 m quedan fuera del límite automático (B5).
        distanceMeters: distance,
        durationSeconds: time === null ? null : Math.round(time),
      };
    },
  };

  return { geocoding, routing };
}
