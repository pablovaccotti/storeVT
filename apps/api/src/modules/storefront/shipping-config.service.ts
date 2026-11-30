import type { Prisma, PrismaClient } from '@prisma/client';
import {
  checkoutAddressSchema,
  normalizeCityKey,
  normalizePostalCodeDigits,
  normalizeProvinceCode,
  shippingQuoteAddressSchema,
  type ShippingMethod,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { readGeoConfig } from '../geo/config.js';
import { resolveDistanceCoverage } from '../geo/coverage.js';
import type { ManualQuoteReason } from '../geo/types.js';
import {
  DEFAULT_PICKUP_ADDRESS,
  DEFAULT_PICKUP_HOURS,
  DELIVERY_COORDINATION_NOTE,
  SHIPPING_METHOD_LABELS,
} from '../shipping/defaults.js';

export type QuoteFulfillment = 'pickup' | 'delivery' | null;

export type ShippingCoverage =
  'ADDRESS_REQUIRED' | 'COVERED' | 'NOT_COVERED' | 'RATES_UNAVAILABLE' | 'MANUAL_QUOTE_REQUIRED';

export interface ShippingManualQuote {
  reason: ManualQuoteReason;
  distanceMeters: number | null;
  whatsappUrl: string | null;
  // Mensaje listo para mostrar, específico del motivo. No incluye datos
  // personales y nunca muestra una distancia que no se pudo calcular.
  message: string;
}

export interface ShippingQuoteMethod {
  method: ShippingMethod;
  label: string;
  total: string;
  baseTotal: string;
  freeShippingApplied: boolean;
  zoneId: string | null;
}

export interface ShippingQuote {
  fulfillment: QuoteFulfillment;
  coverage: ShippingCoverage;
  methods: ShippingQuoteMethod[];
  pickup: {
    address: string;
    hours: string;
    coordinationNote: string;
  };
  freeShipping: {
    enabled: boolean;
    threshold: string | null;
    applied: boolean;
  };
  // Distancia por ruta cuando la cobertura automática por distancia la calculó.
  // Es null/ausente para zonas explícitas y para retiro.
  distanceMeters?: number | null;
  manualQuote?: ShippingManualQuote | null;
  // Motivo cuando la cobertura por distancia quedó indisponible (por ejemplo,
  // proveedor caído o configuración incompleta). Es informativo para el panel;
  // no se expone como precio ni como cobertura.
  unavailableReason?: ManualQuoteReason | null;
}

interface ShippingClient {
  storeShippingConfig: PrismaClient['storeShippingConfig'];
  shippingZone: PrismaClient['shippingZone'];
}

type ShippingDb = PrismaClient | Prisma.TransactionClient | ShippingClient;

interface QuoteInput {
  storeId: string;
  /**
   * Contrato B7: el subtotal lo calcula el servidor desde el carrito/pedido y
   * hoy no participa de la cotización porque el envío gratis está deshabilitado
   * por política. Un llamador no puede imponerlo para obtener un beneficio:
   * cualquier valor se ignora y nunca altera la tarifa.
   */
  subtotal: string;
  /**
   * Moneda del carrito/pedido calculada por el servidor. La cobertura por
   * distancia solo está expresada en ARS; con otra moneda se conserva el
   * comportamiento por zonas y no se convierte ningún importe.
   */
  currency?: string;
  fulfillment: QuoteFulfillment;
  address: unknown;
}

interface QuoteOptions {
  /**
   * Evita llamadas de red al proveedor geográfico dentro de una transacción.
   * Si la resolución no está en caché, la cotización falla de forma segura.
   */
  geoCacheOnly?: boolean;
}

function centsOf(text: string): number {
  return Math.round(Number(text) * 100);
}

function moneyOf(cents: number): string {
  return (cents / 100).toFixed(2);
}

function deliveryPriceCents(price: { toString(): string }): number {
  return centsOf(price.toString());
}

// Formato inequívoco: se muestran metros exactos y, recién desde 1.000 m, la
// equivalencia en km con tres decimales. Así 50.001 m nunca se presenta como
// "50,0 km" (B1/B5).
function formatDistance(meters: number): string {
  const metersLabel = new Intl.NumberFormat('es-AR', {
    maximumFractionDigits: 0,
  }).format(Math.round(meters));
  if (meters < 1_000) {
    return `${metersLabel} m`;
  }
  const kmLabel = new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(meters / 1000);
  return `${metersLabel} m (${kmLabel} km)`;
}

function manualQuoteMessage(
  reason: ManualQuoteReason,
  maxRouteMeters: number,
  distanceMeters: number | null,
): string {
  switch (reason) {
    case 'OUT_OF_RANGE':
      return distanceMeters === null
        ? `La dirección está fuera del radio de ${formatDistance(maxRouteMeters)}. Coordiná el envío por WhatsApp.`
        : `La dirección está fuera del radio de ${formatDistance(maxRouteMeters)}. La distancia por ruta es de ${formatDistance(distanceMeters)}. Coordiná el envío por WhatsApp.`;
    case 'ADDRESS_INCOMPLETE':
      return 'Faltan la calle o la altura de la dirección. Completala o coordiná el envío por WhatsApp.';
    case 'LOW_PRECISION':
      return 'No pudimos ubicar la dirección con precisión suficiente. Coordiná el envío por WhatsApp para confirmar la cobertura.';
    case 'AMBIGUOUS_ADDRESS':
      return 'La dirección es ambigua: hay más de una ubicación posible. Coordiná el envío por WhatsApp para confirmar la cobertura.';
    case 'PROVIDER_UNAVAILABLE':
      return 'No pudimos verificar la distancia en este momento. Coordiná el envío por WhatsApp o elegí retiro en local.';
    case 'CONFIG_MISSING':
      return 'La cobertura automática por distancia no está configurada. Coordiná el envío por WhatsApp o elegí retiro en local.';
    default:
      return 'Coordiná el envío por WhatsApp antes de confirmar la compra.';
  }
}

function manualQuoteOf(
  reason: ManualQuoteReason,
  address: unknown,
  distanceMeters: number | null,
): ShippingManualQuote {
  const config = readGeoConfig();
  // Solo OUT_OF_RANGE tiene una distancia calculada y verificable. Para el
  // resto de los motivos no se muestra ni se envía una distancia inventada.
  const effectiveDistance = reason === 'OUT_OF_RANGE' ? distanceMeters : null;
  const message = manualQuoteMessage(reason, config.maxRouteMeters, effectiveDistance);
  if (!config.whatsappNumber) {
    // No se inventa un número: sin configuración segura no hay enlace.
    return { reason, distanceMeters: effectiveDistance, whatsappUrl: null, message };
  }
  const parsed = checkoutAddressSchema.safeParse(address);
  const where = parsed.success
    ? `${parsed.data.street} ${parsed.data.number}, ${parsed.data.city}, ${parsed.data.province} (CP ${parsed.data.postalCode})`
    : 'la dirección indicada en la compra';
  const distanceText =
    effectiveDistance === null
      ? ''
      : ` La distancia por ruta es de ${formatDistance(effectiveDistance)}.`;
  const text = `Hola, necesito cotizar el envío a ${where}.${distanceText}`;
  return {
    reason,
    distanceMeters: effectiveDistance,
    whatsappUrl: `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(text)}`,
    message,
  };
}

interface ZoneForMatch {
  id: string;
  provinceCode: string;
  cityKey: string;
  postalCodePrefix: string;
  createdAt: Date;
  methods: Array<{
    method: string;
    price: { toString(): string } | null;
  }>;
}

function zoneScore(
  zone: ZoneForMatch,
  provinceCode: string,
  cityKey: string,
  postalDigits: string,
): number | null {
  if (zone.provinceCode !== provinceCode) {
    return null;
  }
  if (zone.cityKey && zone.cityKey !== cityKey) {
    return null;
  }
  if (zone.postalCodePrefix && !postalDigits.startsWith(zone.postalCodePrefix)) {
    return null;
  }
  let score = 0;
  if (zone.cityKey) {
    score += 4;
  }
  if (zone.postalCodePrefix) {
    score += 4 + zone.postalCodePrefix.length;
  }
  if (zone.cityKey && zone.postalCodePrefix) {
    score += 2;
  }
  return score;
}

function matchZone<T extends ZoneForMatch>(
  zones: T[],
  provinceCode: string,
  cityKey: string,
  postalDigits: string,
): T | null {
  const ranked = zones
    .map((zone) => ({ zone, score: zoneScore(zone, provinceCode, cityKey, postalDigits) }))
    .filter((candidate): candidate is { zone: T; score: number } => candidate.score !== null)
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      const prefixDiff = b.zone.postalCodePrefix.length - a.zone.postalCodePrefix.length;
      if (prefixDiff !== 0) {
        return prefixDiff;
      }
      return a.zone.createdAt.getTime() - b.zone.createdAt.getTime();
    });
  return ranked[0]?.zone ?? null;
}

const METHOD_ORDER: Array<'local_delivery' | 'standard_shipping'> = [
  'local_delivery',
  'standard_shipping',
];

export async function getShippingQuote(
  db: ShippingDb,
  input: QuoteInput,
  options?: QuoteOptions,
): Promise<ShippingQuote> {
  const config = await db.storeShippingConfig.findUnique({
    where: { storeId: input.storeId },
    select: {
      pickupAddress: true,
      pickupHours: true,
    },
  });
  const pickup = {
    address: config?.pickupAddress?.trim() || DEFAULT_PICKUP_ADDRESS,
    hours: config?.pickupHours?.trim() || DEFAULT_PICKUP_HOURS,
    coordinationNote: DELIVERY_COORDINATION_NOTE,
  };
  // Política comercial vigente: el envío gratis no se ofrece. La cotización
  // ignora cualquier configuración antigua o inesperada que lo habilite.
  const freeShipping = { enabled: false, threshold: null, applied: false };

  if (input.fulfillment === 'pickup') {
    return {
      fulfillment: 'pickup',
      coverage: 'COVERED',
      methods: [
        {
          method: 'pickup',
          label: SHIPPING_METHOD_LABELS.pickup,
          total: '0.00',
          baseTotal: '0.00',
          freeShippingApplied: false,
          zoneId: null,
        },
      ],
      pickup,
      freeShipping,
    };
  }

  const parsedAddress = shippingQuoteAddressSchema.safeParse(input.address);
  if (input.fulfillment !== 'delivery' || !parsedAddress.success) {
    return {
      fulfillment: input.fulfillment,
      coverage: 'ADDRESS_REQUIRED',
      methods: [],
      pickup,
      freeShipping,
    };
  }

  const provinceCode = normalizeProvinceCode(parsedAddress.data.province);
  const cityKey = normalizeCityKey(parsedAddress.data.city);
  const postalDigits = normalizePostalCodeDigits(parsedAddress.data.postalCode);
  const zones = await db.shippingZone.findMany({
    where: { storeId: input.storeId, isActive: true },
    select: {
      id: true,
      provinceCode: true,
      cityKey: true,
      postalCodePrefix: true,
      createdAt: true,
      methods: {
        // Una tarifa de entrega activa y almacenada siempre debe ser > 0.
        // Los valores nulos o cero no se ofrecen ni se normalizan a cero.
        where: { isActive: true, price: { gt: 0 } },
        select: { method: true, price: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const zone = provinceCode ? matchZone(zones, provinceCode, cityKey, postalDigits) : null;

  // Las zonas explícitas siempre tienen prioridad. Si una zona coincide pero
  // no tiene tarifas válidas, no se cae a distancia: se informa indisponible.
  if (zone) {
    const methods = METHOD_ORDER.flatMap((methodName) => {
      const method = zone.methods.find((candidate) => candidate.method === methodName);
      if (!method || method.price === null) {
        return [];
      }
      const baseCents = deliveryPriceCents(method.price);
      if (baseCents <= 0) {
        return [];
      }
      return [
        {
          method: methodName,
          label: SHIPPING_METHOD_LABELS[methodName],
          total: moneyOf(baseCents),
          baseTotal: moneyOf(baseCents),
          freeShippingApplied: false,
          zoneId: zone.id,
        },
      ];
    });

    if (methods.length === 0) {
      return {
        fulfillment: 'delivery',
        coverage: 'RATES_UNAVAILABLE',
        methods: [],
        pickup,
        freeShipping,
      };
    }

    return {
      fulfillment: 'delivery',
      coverage: 'COVERED',
      methods,
      pickup,
      freeShipping,
    };
  }

  // Sin zona explícita se evalúa la cobertura por distancia. El resolutor
  // devuelve `none` con el flag apagado, conservando el comportamiento previo.
  const distance = await resolveDistanceCoverage(
    { storeId: input.storeId, currency: input.currency, address: input.address },
    { cacheOnly: options?.geoCacheOnly },
  );

  if (distance.kind === 'covered') {
    return {
      fulfillment: 'delivery',
      coverage: 'COVERED',
      methods: [
        {
          method: 'local_delivery',
          label: SHIPPING_METHOD_LABELS.local_delivery,
          total: distance.total,
          baseTotal: distance.total,
          freeShippingApplied: false,
          zoneId: null,
        },
      ],
      pickup,
      freeShipping,
      distanceMeters: distance.distanceMeters,
    };
  }

  if (distance.kind === 'manual') {
    return {
      fulfillment: 'delivery',
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      pickup,
      freeShipping,
      manualQuote: manualQuoteOf(distance.reason, input.address, distance.distanceMeters),
    };
  }

  if (distance.kind === 'unavailable') {
    return {
      fulfillment: 'delivery',
      coverage: 'RATES_UNAVAILABLE',
      methods: [],
      pickup,
      freeShipping,
      unavailableReason: distance.reason,
    };
  }

  if (!provinceCode || zones.length === 0) {
    return {
      fulfillment: 'delivery',
      coverage: 'RATES_UNAVAILABLE',
      methods: [],
      pickup,
      freeShipping,
    };
  }

  return {
    fulfillment: 'delivery',
    coverage: 'NOT_COVERED',
    methods: [],
    pickup,
    freeShipping,
  };
}

// Valida la selección contra la cotización vigente. El cliente solo elige un
// identificador; nunca envía ni fija el importe.
export function requireShippingMethod(quote: ShippingQuote, method: string): ShippingQuoteMethod {
  const selected = quote.methods.find((candidate) => candidate.method === method);
  if (selected) {
    return selected;
  }
  if (quote.coverage === 'ADDRESS_REQUIRED') {
    throw new AppError(
      422,
      'SHIPPING_ADDRESS_REQUIRED',
      'Completá la dirección de entrega para cotizar el envío',
    );
  }
  if (quote.coverage === 'NOT_COVERED') {
    throw new AppError(
      422,
      'SHIPPING_NOT_COVERED',
      'La dirección no está dentro de una zona de entrega habilitada',
    );
  }
  if (quote.coverage === 'MANUAL_QUOTE_REQUIRED') {
    throw new AppError(
      422,
      'SHIPPING_MANUAL_QUOTE_REQUIRED',
      'La dirección requiere coordinar el envío por WhatsApp',
    );
  }
  if (quote.coverage === 'RATES_UNAVAILABLE') {
    throw new AppError(
      503,
      'SHIPPING_UNAVAILABLE',
      'La tienda todavía no tiene una tarifa operativa para esta zona',
    );
  }
  throw new AppError(422, 'SHIPPING_METHOD_INVALID', 'El método de envío no está disponible');
}

export function shippingTotalOf(quote: ShippingQuote, method: string): string {
  return requireShippingMethod(quote, method).total;
}
