import type { Prisma, PrismaClient } from '@prisma/client';
import {
  normalizeCityKey,
  normalizePostalCodeDigits,
  normalizeProvinceCode,
  shippingQuoteAddressSchema,
  type ShippingMethod,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import {
  DEFAULT_PICKUP_ADDRESS,
  DEFAULT_PICKUP_HOURS,
  DELIVERY_COORDINATION_NOTE,
  SHIPPING_METHOD_LABELS,
} from '../shipping/defaults.js';

export type QuoteFulfillment = 'pickup' | 'delivery' | null;

export type ShippingCoverage = 'ADDRESS_REQUIRED' | 'COVERED' | 'NOT_COVERED' | 'RATES_UNAVAILABLE';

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
}

interface ShippingClient {
  storeShippingConfig: PrismaClient['storeShippingConfig'];
  shippingZone: PrismaClient['shippingZone'];
}

type ShippingDb = PrismaClient | Prisma.TransactionClient | ShippingClient;

interface QuoteInput {
  storeId: string;
  subtotal: string;
  fulfillment: QuoteFulfillment;
  address: unknown;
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

export async function getShippingQuote(db: ShippingDb, input: QuoteInput): Promise<ShippingQuote> {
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

  if (!provinceCode || zones.length === 0) {
    return {
      fulfillment: 'delivery',
      coverage: 'RATES_UNAVAILABLE',
      methods: [],
      pickup,
      freeShipping,
    };
  }

  const zone = matchZone(zones, provinceCode, cityKey, postalDigits);
  if (!zone) {
    return {
      fulfillment: 'delivery',
      coverage: 'NOT_COVERED',
      methods: [],
      pickup,
      freeShipping,
    };
  }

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
