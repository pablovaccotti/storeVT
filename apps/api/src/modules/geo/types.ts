// Contratos del módulo geográfico. El proveedor (Geoapify) queda detrás de
// estas interfaces para poder sustituirlo sin tocar la cotización de envíos.
export type GeoPrecision = 'BUILDING' | 'STREET' | 'AREA' | 'UNKNOWN';

export interface GeoAddressInput {
  street: string;
  number: string;
  city: string;
  province: string;
  postalCode: string;
}

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  precision: GeoPrecision;
  confidence: number;
  countryCode: string;
  stateCode: string;
  state: string;
  county: string;
  // `district` es la división administrativa intermedia que algunos resultados
  // de Geoapify informan en lugar de `county` (por ejemplo, el partido).
  district: string;
  city: string;
  postalCode: string;
  resultType: string;
}

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number | null;
}

/**
 * Opciones comunes a una llamada al proveedor. `deadlineAt` es un instante
 * absoluto (epoch ms) que acota la cotización completa: geocodificación y
 * ruteo comparten el mismo presupuesto de tiempo.
 */
export interface ProviderCallOptions {
  deadlineAt?: number;
}

export interface GeocodingProvider {
  geocode(input: GeoAddressInput, options?: ProviderCallOptions): Promise<GeocodeResult[]>;
}

export interface RoutingProvider {
  route(
    origin: { latitude: number; longitude: number },
    destination: { latitude: number; longitude: number },
    options?: ProviderCallOptions,
  ): Promise<RouteResult>;
}

export type GeoFailureKind =
  | 'TIMEOUT'
  | 'RATE_LIMIT'
  | 'HTTP'
  | 'INVALID_RESPONSE'
  | 'INVALID_INPUT'
  | 'MISSING_CONFIG'
  | 'CIRCUIT_OPEN'
  | 'QUOTA_EXHAUSTED';

export class GeoProviderError extends Error {
  readonly kind: GeoFailureKind;
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(
    kind: GeoFailureKind,
    message: string,
    retryable = false,
    status: number | null = null,
  ) {
    super(message);
    this.name = 'GeoProviderError';
    this.kind = kind;
    this.status = status;
    this.retryable = retryable;
  }
}

export type ManualQuoteReason =
  | 'OUT_OF_RANGE'
  | 'LOW_PRECISION'
  | 'AMBIGUOUS_ADDRESS'
  | 'ADDRESS_INCOMPLETE'
  | 'PROVIDER_UNAVAILABLE'
  | 'CONFIG_MISSING'
  | 'ZONE_4_MANUAL_QUOTE';

export type GeoResolutionStatus =
  'RESOLVED' | 'UNRELIABLE' | 'UNAVAILABLE' | 'DISABLED' | 'CONFIG_MISSING';

export interface GeoResolution {
  status: GeoResolutionStatus;
  reason: ManualQuoteReason | null;
  isLanusPartido: boolean;
  distanceMeters: number | null;
  geocode: GeocodeResult | null;
}

export interface GeoResolveOptions {
  /**
   * Solo consulta la caché. Se usa dentro de transacciones de checkout para no
   * hacer I/O de red mientras se mantiene un lock de fila. Si falta la caché,
   * devuelve UNAVAILABLE y la cotización deriva a manual.
   */
  cacheOnly?: boolean;
}

export interface GeoResolver {
  resolve(
    input: { storeId: string; address: GeoAddressInput },
    options?: GeoResolveOptions,
  ): Promise<GeoResolution>;
}
