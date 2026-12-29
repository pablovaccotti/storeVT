import type { Prisma, PrismaClient } from '@prisma/client';
import {
  normalizeCityKey,
  normalizePostalCodeDigits,
  normalizeProvinceCode,
  shippingQuoteAddressSchema,
  type ShippingMethod,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { isEmailAddress } from '../notifications/email-port.js';
import { readGeoConfig } from '../geo/config.js';
import { resolveDistanceCoverage } from '../geo/coverage.js';
import type { ManualQuoteReason } from '../geo/types.js';
import {
  DEFAULT_PICKUP_ADDRESS,
  DEFAULT_PICKUP_HOURS,
  DELIVERY_COORDINATION_NOTE,
  SHIPPING_METHOD_LABELS,
} from '../shipping/defaults.js';
import {
  GEOREF_COMMERCIAL_RATES,
  georefAddressPatch,
  georefSnapshotOf,
  hasGeorefSelection,
  resolveGeorefSelection,
  type ResolvedGeorefSelection,
} from '../shipping/georef-catalog.js';
import {
  centsOfText,
  moneyOfCents,
  selectRateRule,
  summarizeLogistics,
  type LogisticsLine,
  type LogisticsSummary,
  type RateRuleShape,
} from '../shipping/rate-engine.js';

export type QuoteFulfillment = 'pickup' | 'delivery' | null;

export type ShippingCoverage =
  | 'ADDRESS_REQUIRED'
  | 'INVALID_POSTAL_CODE'
  | 'INVALID_GEOGRAPHY'
  | 'COVERED'
  | 'NOT_COVERED'
  | 'RATES_UNAVAILABLE'
  | 'MANUAL_QUOTE_REQUIRED'
  | 'PICKUP_DISABLED'
  | 'SHIPPING_DISABLED';

export type ShippingUnavailableReason =
  | ManualQuoteReason
  | 'MISSING_LOGISTICS_DATA'
  | 'CARRIER_NOT_CONFIGURED'
  | 'RATE_CONFIG_INCOMPLETE'
  | 'RATES_UNAVAILABLE'
  | 'SHIPPING_DISABLED'
  | 'PICKUP_DISABLED'
  | 'INVALID_POSTAL_CODE'
  | 'INVALID_GEOGRAPHY';

export interface ShippingManualQuote {
  reason: ManualQuoteReason;
  distanceMeters: number | null;
  whatsappUrl: string | null;
  contactEmail?: string | null;
  message: string;
}

export interface ShippingQuoteMethod {
  method: ShippingMethod;
  label: string;
  total: string;
  baseTotal: string;
  freeShippingApplied: boolean;
  zoneId: string | null;
  ruleId?: string | null;
  rateStrategy?: string | null;
  carrier?: string | null;
  surcharge?: string | null;
  estimatedDaysMin?: number | null;
  estimatedDaysMax?: number | null;
}

export interface ManualQuoteAgreement {
  id: string;
  amount: string;
  currency: 'ARS';
  acceptedAt: string;
  expiresAt: string;
}

export interface AcceptedManualQuote {
  id: string;
  amount: string;
  currency: string;
  acceptedAt: Date;
  expiresAt: Date;
}

export interface ShippingQuote {
  fulfillment: QuoteFulfillment;
  coverage: ShippingCoverage;
  methods: ShippingQuoteMethod[];
  pickup: {
    address: string;
    hours: string;
    coordinationNote: string;
    instructions?: string | null;
    enabled?: boolean;
  };
  freeShipping: {
    enabled: boolean;
    threshold: string | null;
    applied: boolean;
  };
  distanceMeters?: number | null;
  manualQuote?: ShippingManualQuote | null;
  unavailableReason?: ShippingUnavailableReason | null;
  // Resolución oficial Georef cuando la dirección trae IDs (B7.4). También se
  // guarda en el snapshot del pedido para auditoría y actualizaciones futuras.
  georef?: ResolvedGeorefSelection | null;
  // Dirección canónica resuelta en servidor (nombres Georef, nunca texto del
  // cliente) para mensaje/preview/snapshot.
  canonicalAddress?: Record<string, unknown> | null;
  manualQuoteAgreement?: ManualQuoteAgreement | null;
  quotedAt?: string;
  logistics?: LogisticsSummary | null;
}

interface ShippingClient {
  storeShippingConfig: PrismaClient['storeShippingConfig'];
  shippingZone: PrismaClient['shippingZone'];
}

type ShippingDb = PrismaClient | Prisma.TransactionClient | ShippingClient;

export interface QuoteInput {
  storeId: string;
  subtotal: string;
  currency?: string;
  fulfillment: QuoteFulfillment;
  address: unknown;
  // Carrito desde el que se calculan peso/dimensiones reales del pedido.
  cartId?: string;
  // Alternativa explícita para pruebas unitarias del motor logístico.
  lines?: LogisticsLine[];
}

interface QuoteOptions {
  geoCacheOnly?: boolean;
  now?: Date;
  acceptedManualQuote?: AcceptedManualQuote | null;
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
    case 'ZONE_4_MANUAL_QUOTE':
      return 'Tu dirección está en Zona 4 (interior de Buenos Aires): el envío se cotiza de forma manual con la tienda antes de confirmar la compra.';
    default:
      return 'Coordiná el envío por WhatsApp antes de confirmar la compra.';
  }
}

// Medio de contacto alternativo cuando no hay WhatsApp configurado. Solo se
// expone la dirección de respuesta/remitente ya configurada para la tienda;
// nunca se inventa un número ni se muestran credenciales.
function configuredContactEmail(): string | null {
  const candidates = [process.env['EMAIL_REPLY_TO'], process.env['EMAIL_FROM']];
  for (const candidate of candidates) {
    const email = (candidate ?? '').trim();
    if (email !== '' && isEmailAddress(email)) {
      return email;
    }
  }
  return null;
}

// El mensaje de WhatsApp usa solo datos canónicos ya resueltos (para Georef,
// nombres oficiales inyectados por el servidor) y nunca notas ni PII extra.
function manualQuoteWhere(address: unknown): string {
  if (!address || typeof address !== 'object') {
    return 'la dirección indicada en la compra';
  }
  const data = address as Record<string, unknown>;
  const text = (key: string): string | null => {
    const value = data[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  };
  const city = text('city');
  const province = text('province');
  const postalCode = text('postalCode');
  if (!city && !province) {
    return 'la dirección indicada en la compra';
  }
  const locality = [city, province].filter((part): part is string => part !== null).join(', ');
  const cp = postalCode ? ` (CP ${postalCode})` : '';
  const street = text('street');
  const number = text('number');
  return street && number ? `${street} ${number}, ${locality}${cp}` : `${locality}${cp}`;
}

function manualQuoteOf(
  reason: ManualQuoteReason,
  address: unknown,
  distanceMeters: number | null,
): ShippingManualQuote {
  const config = readGeoConfig();
  const effectiveDistance = reason === 'OUT_OF_RANGE' ? distanceMeters : null;
  const message = manualQuoteMessage(reason, config.maxRouteMeters, effectiveDistance);
  if (!config.whatsappNumber) {
    return {
      reason,
      distanceMeters: effectiveDistance,
      whatsappUrl: null,
      contactEmail: configuredContactEmail(),
      message,
    };
  }
  const where = manualQuoteWhere(address);
  const distanceText =
    effectiveDistance === null
      ? ''
      : ` La distancia por ruta es de ${formatDistance(effectiveDistance)}.`;
  const zoneText =
    reason === 'ZONE_4_MANUAL_QUOTE'
      ? ' La localidad figura en Zona 4 (interior de Buenos Aires).'
      : '';
  const text = `Hola, necesito cotizar el envío a ${where}.${zoneText}${distanceText}`;
  return {
    reason,
    distanceMeters: effectiveDistance,
    whatsappUrl: `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(text)}`,
    contactEmail: null,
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

async function loadCartLogistics(
  db: ShippingDb,
  cartId: string | undefined,
  storeId: string,
): Promise<LogisticsLine[]> {
  if (!cartId) {
    return [];
  }
  const cartDelegate = (db as unknown as { cart?: { findFirst?: Function } }).cart;
  const delegate = (db as unknown as { cartItem?: { findMany?: Function } }).cartItem;
  if (
    !cartDelegate ||
    typeof cartDelegate.findFirst !== 'function' ||
    !delegate ||
    typeof delegate.findMany !== 'function'
  ) {
    throw new AppError(
      503,
      'SHIPPING_UNAVAILABLE',
      'No se pudo cargar el carrito para cotizar el envío',
    );
  }
  const cart = (await cartDelegate.findFirst({
    where: { id: cartId, storeId },
    select: { id: true },
  })) as { id: string } | null;
  if (!cart) {
    throw new AppError(422, 'CART_INVALID', 'El carrito cambió: revisá la compra');
  }
  const rows = (await delegate.findMany({
    where: { cartId },
    select: {
      quantity: true,
      variant: {
        select: {
          product: {
            select: {
              weightGrams: true,
              heightMm: true,
              widthMm: true,
              depthMm: true,
              specialHandling: true,
            },
          },
        },
      },
    },
  })) as Array<{
    quantity: number;
    variant: {
      product: {
        weightGrams: number | null;
        heightMm: number | null;
        widthMm: number | null;
        depthMm: number | null;
        specialHandling: string | null;
      };
    };
  }>;
  return rows.map((row) => ({
    quantity: row.quantity,
    weightGrams: row.variant.product.weightGrams,
    heightMm: row.variant.product.heightMm,
    widthMm: row.variant.product.widthMm,
    depthMm: row.variant.product.depthMm,
    specialHandling: row.variant.product.specialHandling,
  }));
}

async function loadRules(
  db: ShippingDb,
  storeId: string,
  zoneIds: string[],
): Promise<Map<string, RateRuleShape[]>> {
  const map = new Map<string, RateRuleShape[]>();
  if (zoneIds.length === 0) {
    return map;
  }
  const delegate = (
    db as unknown as {
      shippingRateRule?: {
        findMany?: (args: unknown) => Promise<Array<RateRuleShape & { zoneId: string }>>;
      };
    }
  ).shippingRateRule;
  if (!delegate || typeof delegate.findMany !== 'function') {
    throw new AppError(503, 'SHIPPING_UNAVAILABLE', 'No se pudieron cargar las tarifas de envío');
  }
  const rules = await delegate.findMany({
    where: { storeId, zoneId: { in: zoneIds }, isActive: true },
    orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
  });
  for (const rule of rules) {
    const list = map.get(rule.zoneId) ?? [];
    list.push(rule);
    map.set(rule.zoneId, list);
  }
  return map;
}

export async function getShippingQuote(
  db: ShippingDb,
  input: QuoteInput,
  options?: QuoteOptions,
): Promise<ShippingQuote> {
  const config = (await db.storeShippingConfig.findUnique({
    where: { storeId: input.storeId },
    select: {
      pickupAddress: true,
      pickupHours: true,
      pickupEnabled: true,
      pickupInstructions: true,
      shippingEnabled: true,
      volumetricDivisor: true,
      specialHandlingSurcharge: true,
      quoteTtlMinutes: true,
    },
  })) as {
    pickupAddress?: string | null;
    pickupHours?: string | null;
    pickupEnabled?: boolean | null;
    pickupInstructions?: string | null;
    shippingEnabled?: boolean | null;
    volumetricDivisor?: number | null;
    specialHandlingSurcharge?: { toString(): string } | null;
    quoteTtlMinutes?: number | null;
  } | null;
  const pickupEnabled = config?.pickupEnabled !== false;
  const pickup = {
    address: config?.pickupAddress?.trim() || DEFAULT_PICKUP_ADDRESS,
    hours: config?.pickupHours?.trim() || DEFAULT_PICKUP_HOURS,
    coordinationNote: DELIVERY_COORDINATION_NOTE,
    instructions: config?.pickupInstructions ?? null,
    enabled: pickupEnabled,
  };
  const freeShipping = { enabled: false, threshold: null, applied: false };
  const quotedAt = (options?.now ?? new Date()).toISOString();

  if (input.fulfillment === 'pickup') {
    if (!pickupEnabled) {
      return {
        fulfillment: 'pickup',
        coverage: 'PICKUP_DISABLED',
        methods: [],
        pickup: { ...pickup, enabled: false },
        freeShipping,
        unavailableReason: 'PICKUP_DISABLED',
        quotedAt,
      };
    }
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
      quotedAt,
    };
  }

  if (config?.shippingEnabled === false) {
    return {
      fulfillment: input.fulfillment,
      coverage: 'SHIPPING_DISABLED',
      methods: [],
      pickup,
      freeShipping,
      unavailableReason: 'SHIPPING_DISABLED',
      quotedAt,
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
      quotedAt,
    };
  }

  // Georef (B7.4): con IDs oficiales la zona comercial se determina solo por
  // catálogo provincial/municipal/localidad. Zona 4 nunca consulta Geoapify,
  // zonas legadas ni tarifas: deriva a cotización manual sin método elegible.
  if (hasGeorefSelection(parsedAddress.data)) {
    const resolution = resolveGeorefSelection({
      provinceId: parsedAddress.data.provinceId,
      municipalityId: parsedAddress.data.municipalityId,
      localityId: parsedAddress.data.localityId,
    });
    if (!resolution) {
      return {
        fulfillment: 'delivery',
        coverage: 'INVALID_GEOGRAPHY',
        methods: [],
        pickup,
        freeShipping,
        unavailableReason: 'INVALID_GEOGRAPHY',
        quotedAt,
      };
    }
    const georef = georefSnapshotOf(resolution);
    const rawAddress =
      input.address && typeof input.address === 'object'
        ? (input.address as Record<string, unknown>)
        : {};
    const canonicalAddress: Record<string, unknown> = {
      ...rawAddress,
      ...georefAddressPatch(resolution),
    };
    const nonArs = input.currency !== undefined && input.currency !== 'ARS';
    const accepted = options?.acceptedManualQuote ?? null;
    const now = options?.now ?? new Date();
    const acceptedValid =
      accepted !== null &&
      !nonArs &&
      accepted.currency === 'ARS' &&
      accepted.expiresAt.getTime() > now.getTime() &&
      /^\d{1,10}(?:\.\d{1,2})?$/.test(accepted.amount) &&
      Number(accepted.amount) > 0;
    if (resolution.zone === 'ZONA_4') {
      if (acceptedValid && accepted) {
        const amount = (Math.round(Number(accepted.amount) * 100) / 100).toFixed(2);
        const agreement: ManualQuoteAgreement = {
          id: accepted.id,
          amount,
          currency: 'ARS',
          acceptedAt: accepted.acceptedAt.toISOString(),
          expiresAt: accepted.expiresAt.toISOString(),
        };
        return {
          fulfillment: 'delivery',
          coverage: 'COVERED',
          methods: [
            {
              method: 'standard_shipping',
              label: SHIPPING_METHOD_LABELS.standard_shipping,
              total: amount,
              baseTotal: amount,
              freeShippingApplied: false,
              zoneId: null,
            },
          ],
          pickup,
          freeShipping,
          georef,
          canonicalAddress,
          manualQuoteAgreement: agreement,
          quotedAt,
        };
      }
      if (nonArs) {
        return {
          fulfillment: 'delivery',
          coverage: 'RATES_UNAVAILABLE',
          methods: [],
          pickup,
          freeShipping,
          unavailableReason: 'RATES_UNAVAILABLE',
          georef,
          canonicalAddress,
          quotedAt,
        };
      }
      return {
        fulfillment: 'delivery',
        coverage: 'MANUAL_QUOTE_REQUIRED',
        methods: [],
        pickup,
        freeShipping,
        manualQuote: manualQuoteOf('ZONE_4_MANUAL_QUOTE', canonicalAddress, null),
        georef,
        canonicalAddress,
        quotedAt,
      };
    }
    const rate = GEOREF_COMMERCIAL_RATES[resolution.zone];
    if (nonArs) {
      return {
        fulfillment: 'delivery',
        coverage: 'RATES_UNAVAILABLE',
        methods: [],
        pickup,
        freeShipping,
        unavailableReason: 'RATES_UNAVAILABLE',
        georef,
        canonicalAddress,
        quotedAt,
      };
    }
    if (!rate) {
      return {
        fulfillment: 'delivery',
        coverage: 'RATES_UNAVAILABLE',
        methods: [],
        pickup,
        freeShipping,
        unavailableReason: 'RATES_UNAVAILABLE',
        georef,
        quotedAt,
      };
    }
    return {
      fulfillment: 'delivery',
      coverage: 'COVERED',
      methods: [
        {
          method: 'standard_shipping',
          label: SHIPPING_METHOD_LABELS.standard_shipping,
          total: rate,
          baseTotal: rate,
          freeShippingApplied: false,
          zoneId: null,
        },
      ],
      pickup,
      freeShipping: { enabled: false, threshold: null, applied: false },
      georef,
      canonicalAddress,
      quotedAt,
    };
  }

  // Sin Georef, la validación ya garantizó los textos legacy obligatorios.
  const provinceCode = normalizeProvinceCode(parsedAddress.data.province ?? '');
  const cityKey = normalizeCityKey(parsedAddress.data.city ?? '');
  const postalDigits = normalizePostalCodeDigits(parsedAddress.data.postalCode ?? '');
  if (!provinceCode || !cityKey || postalDigits.length < 3 || postalDigits.length > 8) {
    return {
      fulfillment: 'delivery',
      coverage: 'INVALID_POSTAL_CODE',
      methods: [],
      pickup,
      freeShipping,
      unavailableReason: 'INVALID_POSTAL_CODE',
      quotedAt,
    };
  }

  const lines = input.lines ?? (await loadCartLogistics(db, input.cartId, input.storeId));
  const logistics = summarizeLogistics(
    lines,
    config?.volumetricDivisor && config.volumetricDivisor > 0 ? config.volumetricDivisor : 5000,
  );
  const specialHandlingSurchargeCents = centsOfText(config?.specialHandlingSurcharge) ?? 0;

  const zones = await db.shippingZone.findMany({
    where: { storeId: input.storeId, isActive: true },
    select: {
      id: true,
      provinceCode: true,
      cityKey: true,
      postalCodePrefix: true,
      createdAt: true,
      methods: {
        where: { isActive: true, price: { gt: 0 } },
        select: { method: true, price: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const zone = provinceCode ? matchZone(zones, provinceCode, cityKey, postalDigits) : null;

  if (zone) {
    const rulesByZone = await loadRules(db, input.storeId, [zone.id]);
    const zoneRules = rulesByZone.get(zone.id) ?? [];
    const methods: ShippingQuoteMethod[] = [];
    let unavailableReason: ShippingUnavailableReason | null = null;

    for (const methodName of METHOD_ORDER) {
      const methodRules = zoneRules.filter((rule) => rule.method === methodName);
      const legacy = zone.methods.find((candidate) => candidate.method === methodName);
      if (methodRules.length > 0) {
        const selection = selectRateRule(methodRules, {
          logistics,
          specialHandlingSurchargeCents,
        });
        if (selection.evaluation) {
          const evaluation = selection.evaluation;
          methods.push({
            method: methodName,
            label: SHIPPING_METHOD_LABELS[methodName],
            total: moneyOfCents(evaluation.totalCents),
            baseTotal: moneyOfCents(evaluation.baseTotalCents),
            freeShippingApplied: false,
            zoneId: zone.id,
            ruleId: evaluation.ruleId,
            rateStrategy: evaluation.strategy,
            carrier: evaluation.carrierCode,
            surcharge: moneyOfCents(evaluation.surchargeCents),
            estimatedDaysMin: evaluation.estimatedDaysMin,
            estimatedDaysMax: evaluation.estimatedDaysMax,
          });
        } else if (selection.reason) {
          unavailableReason =
            selection.reason === 'CARRIER_NOT_CONFIGURED'
              ? 'CARRIER_NOT_CONFIGURED'
              : selection.reason === 'MISSING_LOGISTICS_DATA'
                ? 'MISSING_LOGISTICS_DATA'
                : selection.reason === 'RATE_CONFIG_INCOMPLETE'
                  ? 'RATE_CONFIG_INCOMPLETE'
                  : unavailableReason;
        }
        continue;
      }
      if (!legacy || legacy.price === null) {
        continue;
      }
      const baseCents = deliveryPriceCents(legacy.price);
      if (baseCents <= 0) {
        continue;
      }
      methods.push({
        method: methodName,
        label: SHIPPING_METHOD_LABELS[methodName],
        total: moneyOf(baseCents),
        baseTotal: moneyOf(baseCents),
        freeShippingApplied: false,
        zoneId: zone.id,
      });
    }

    if (methods.length === 0) {
      return {
        fulfillment: 'delivery',
        coverage: 'RATES_UNAVAILABLE',
        methods: [],
        pickup,
        freeShipping,
        unavailableReason: unavailableReason ?? 'RATES_UNAVAILABLE',
        quotedAt,
        logistics,
      };
    }

    return {
      fulfillment: 'delivery',
      coverage: 'COVERED',
      methods,
      pickup,
      freeShipping: {
        enabled: false,
        threshold: null,
        applied: false,
      },
      quotedAt,
      logistics,
    };
  }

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
      quotedAt,
      logistics,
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
      quotedAt,
      logistics,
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
      quotedAt,
      logistics,
    };
  }

  if (!provinceCode || zones.length === 0) {
    return {
      fulfillment: 'delivery',
      coverage: 'RATES_UNAVAILABLE',
      methods: [],
      pickup,
      freeShipping,
      quotedAt,
      logistics,
    };
  }

  return {
    fulfillment: 'delivery',
    coverage: 'NOT_COVERED',
    methods: [],
    pickup,
    freeShipping,
    quotedAt,
    logistics,
  };
}

export const DEFAULT_SHIPPING_QUOTE_TTL_MINUTES = 15;

export async function readShippingQuoteSettings(
  db: ShippingDb,
  storeId: string,
): Promise<{ quoteTtlMinutes: number }> {
  const delegate = (
    db as unknown as {
      storeShippingConfig?: {
        findUnique?: (args: unknown) => Promise<{ quoteTtlMinutes?: number | null } | null>;
      };
    }
  ).storeShippingConfig;
  if (!delegate || typeof delegate.findUnique !== 'function') {
    throw new AppError(503, 'SHIPPING_UNAVAILABLE', 'No se pudo leer la configuración de envío');
  }
  const row = await delegate.findUnique({
    where: { storeId },
    select: { quoteTtlMinutes: true },
  });
  const ttl = row?.quoteTtlMinutes;
  return {
    quoteTtlMinutes:
      typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0
        ? ttl
        : DEFAULT_SHIPPING_QUOTE_TTL_MINUTES,
  };
}

// Vigencia de la cotización revisada: falla cerrada. Una sesión sin marca de
// cotización (p. ej. sesiones previas a B7 en REVIEW con `shippingQuotedAt`
// null) no puede acreditar que el importe revisado siga vigente, por lo que se
// trata como expirada igual que una cotización fuera de TTL.
export function isShippingQuoteExpired(
  quotedAt: Date | null | undefined,
  quoteTtlMinutes: number,
  nowMs: number = Date.now(),
): boolean {
  if (!(quotedAt instanceof Date) || Number.isNaN(quotedAt.getTime())) {
    return true;
  }
  const ttl =
    typeof quoteTtlMinutes === 'number' && Number.isFinite(quoteTtlMinutes) && quoteTtlMinutes > 0
      ? quoteTtlMinutes
      : DEFAULT_SHIPPING_QUOTE_TTL_MINUTES;
  return nowMs - quotedAt.getTime() >= ttl * 60 * 1000;
}

export function requireShippingMethod(quote: ShippingQuote, method: string): ShippingQuoteMethod {
  const selected = quote.methods.find((candidate) => candidate.method === method);
  if (selected) {
    return selected;
  }
  if (quote.coverage === 'PICKUP_DISABLED') {
    throw new AppError(422, 'SHIPPING_PICKUP_DISABLED', 'El retiro en el local no está habilitado');
  }
  if (quote.coverage === 'SHIPPING_DISABLED') {
    throw new AppError(422, 'SHIPPING_DISABLED', 'El envío a domicilio no está habilitado');
  }
  if (quote.coverage === 'INVALID_POSTAL_CODE') {
    throw new AppError(422, 'SHIPPING_INVALID_POSTAL_CODE', 'El código postal no es válido');
  }
  if (quote.coverage === 'INVALID_GEOGRAPHY') {
    throw new AppError(
      422,
      'SHIPPING_GEOGRAPHY_INVALID',
      'La provincia, el partido o la localidad seleccionados no son válidos',
    );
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
    if (quote.unavailableReason === 'CARRIER_NOT_CONFIGURED') {
      throw new AppError(
        503,
        'SHIPPING_CARRIER_NOT_CONFIGURED',
        'El transportista seleccionado no está configurado',
      );
    }
    if (quote.unavailableReason === 'MISSING_LOGISTICS_DATA') {
      throw new AppError(
        422,
        'SHIPPING_MISSING_LOGISTICS_DATA',
        'Faltan peso o dimensiones de un producto para cotizar el envío',
      );
    }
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

export function quoteSnapshotOf(
  quote: ShippingQuote,
  method: ShippingQuoteMethod,
  input: { destination: unknown; currency: string; now?: Date },
): Prisma.InputJsonValue {
  return {
    provider: method.carrier ?? 'storevt',
    method: method.method,
    label: method.label,
    rate: method.total,
    baseRate: method.baseTotal,
    surcharge: method.surcharge ?? '0.00',
    currency: input.currency,
    destination: quote.canonicalAddress ?? input.destination ?? null,
    georef: quote.georef ? georefSnapshotOf(quote.georef) : null,
    manualQuote: quote.manualQuoteAgreement ? { ...quote.manualQuoteAgreement } : null,
    weightGrams: quote.logistics?.totalWeightGrams ?? null,
    volumetricWeightGrams: quote.logistics?.volumetricWeightGrams ?? null,
    dimensions: quote.logistics?.dimensions ?? null,
    units: quote.logistics?.totalUnits ?? null,
    quoteDate: quote.quotedAt ?? (input.now ?? new Date()).toISOString(),
    zoneId: method.zoneId,
    ruleId: method.ruleId ?? null,
    strategy: method.rateStrategy ?? null,
    carrier: method.carrier ?? null,
    estimatedDaysMin: method.estimatedDaysMin ?? null,
    estimatedDaysMax: method.estimatedDaysMax ?? null,
    externalId: null,
  } as Prisma.InputJsonValue;
}
