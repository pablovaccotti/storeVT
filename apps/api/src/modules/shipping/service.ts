import { Prisma } from '@prisma/client';
import {
  FREE_SHIPPING_DISABLED_MESSAGE,
  normalizeCityKey,
  normalizePostalCodePrefix,
  type ShippingCoveragePreviewInput,
  type ShippingSettingsInput,
  type ShippingZoneInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import { DEFAULT_PICKUP_ADDRESS, DEFAULT_PICKUP_HOURS } from './defaults.js';
import type { ShippingRepository, ShippingZoneData, ShippingZoneMethodData } from './repository.js';

function decimal(value: { toString(): string } | null): string | null {
  return value === null ? null : Number(value.toString()).toFixed(2);
}

interface ZoneShape {
  id: string;
  name: string;
  provinceCode: string;
  city: string | null;
  postalCodePrefix: string;
  isActive: boolean;
  createdAt: Date;
  methods: Array<{
    method: string;
    price: { toString(): string } | null;
    isActive: boolean;
  }>;
}

function serializeZone(zone: ZoneShape) {
  return {
    id: zone.id,
    name: zone.name,
    provinceCode: zone.provinceCode,
    city: zone.city,
    postalCodePrefix: zone.postalCodePrefix,
    isActive: zone.isActive,
    createdAt: zone.createdAt.toISOString(),
    methods: zone.methods.map((method) => ({
      method: method.method,
      price: decimal(method.price),
      isActive: method.isActive,
    })),
  };
}

function serializeSettings(
  config: {
    pickupAddress: string | null;
    pickupHours: string | null;
    freeShippingEnabled: boolean;
    freeShippingThreshold: { toString(): string } | null;
  } | null,
) {
  return {
    pickupAddress: config?.pickupAddress ?? null,
    pickupHours: config?.pickupHours ?? null,
    // Política comercial: el envío gratis no se ofrece. Se normaliza también
    // la lectura para que una fila antigua no reactive el control desde la API.
    freeShippingEnabled: false,
    freeShippingThreshold: null,
  };
}

async function requireStore(repo: ShippingRepository, tenantId: string, storeId: string) {
  const store = await repo.findStore(tenantId, storeId);
  if (!store) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return store;
}

export async function getShippingAdmin(
  repo: ShippingRepository,
  tenantId: string,
  storeId: string,
) {
  await requireStore(repo, tenantId, storeId);
  const [config, zones] = await Promise.all([repo.findConfig(storeId), repo.listZones(storeId)]);
  return {
    settings: serializeSettings(config),
    defaults: {
      pickupAddress: DEFAULT_PICKUP_ADDRESS,
      pickupHours: DEFAULT_PICKUP_HOURS,
    },
    zones: zones.map(serializeZone),
  };
}

// Prueba de cobertura (solo lectura): devuelve el resultado de la cotización
// vigente para una dirección, con la zona que la cubre. No persiste ni audita.
export async function previewShippingCoverage(
  repo: ShippingRepository,
  tenantId: string,
  storeId: string,
  input: ShippingCoveragePreviewInput,
) {
  await requireStore(repo, tenantId, storeId);
  const quote = await repo.quoteForAddress(storeId, input);
  return {
    coverage: quote.coverage,
    methods: quote.methods.map((method) => ({
      method: method.method,
      label: method.label,
      total: method.total,
      zoneId: method.zoneId,
    })),
    // Motivo y distancia solo cuando corresponden: la cotización manual los
    // calcula el backend y la indisponibilidad conserva su causa. No se
    // devuelve ninguna distancia para una dirección inválida o no resuelta.
    distanceMeters: quote.distanceMeters ?? null,
    manualQuote: quote.manualQuote ?? null,
    unavailableReason: quote.unavailableReason ?? null,
  };
}

export async function updateShippingSettings(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  input: ShippingSettingsInput,
  ctx: RequestContext,
) {
  await requireStore(repo, tenantId, storeId);
  if (input.freeShippingEnabled) {
    throw new AppError(400, 'VALIDATION_ERROR', FREE_SHIPPING_DISABLED_MESSAGE);
  }
  const settings = {
    ...input,
    freeShippingEnabled: false,
    freeShippingThreshold: null,
  };
  const config = await repo.upsertConfig(storeId, settings);
  await safeAudit(identity, {
    action: 'shipping.settings_updated',
    actorUserId,
    tenantId,
    entity: 'StoreShippingConfig',
    entityId: storeId,
    metadata: {
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    },
    ipAddress: ctx.ip,
  });
  return serializeSettings(config);
}

function toZoneData(input: ShippingZoneInput): ShippingZoneData {
  const cityKey = normalizeCityKey(input.city ?? '');
  if (input.city !== null && cityKey === '') {
    throw new AppError(400, 'VALIDATION_ERROR', 'La ciudad no es válida');
  }
  const methods: ShippingZoneMethodData[] = input.methods.map((method) => {
    // Defensa adicional al borde: nunca persistir una tarifa activa nula ni
    // un precio cero/negativo presentado como tarifa de entrega.
    if (method.isActive && method.price === null) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Una tarifa activa necesita un importe');
    }
    if (method.price !== null && Number(method.price) <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'La tarifa debe ser mayor a 0');
    }
    return {
      method: method.method,
      price: method.price,
      isActive: method.isActive,
    };
  });
  return {
    name: input.name,
    provinceCode: input.provinceCode,
    city: input.city,
    cityKey,
    postalCodePrefix: normalizePostalCodePrefix(input.postalCodePrefix),
    isActive: input.isActive,
    methods,
  };
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export async function createShippingZone(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  input: ShippingZoneInput,
  ctx: RequestContext,
) {
  await requireStore(repo, tenantId, storeId);
  try {
    const zone = await repo.createZone(tenantId, storeId, toZoneData(input));
    await safeAudit(identity, {
      action: 'shipping.zone_created',
      actorUserId,
      tenantId,
      entity: 'ShippingZone',
      entityId: zone.id,
      metadata: { name: zone.name, provinceCode: zone.provinceCode, isActive: zone.isActive },
      ipAddress: ctx.ip,
    });
    return serializeZone(zone);
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new AppError(
        409,
        'SHIPPING_ZONE_EXISTS',
        'Ya existe una zona con esa provincia, localidad y prefijo postal',
      );
    }
    throw err;
  }
}

export async function updateShippingZone(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  zoneId: string,
  input: ShippingZoneInput,
  ctx: RequestContext,
) {
  await requireStore(repo, tenantId, storeId);
  try {
    const zone = await repo.updateZone(tenantId, storeId, zoneId, toZoneData(input));
    if (!zone) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    await safeAudit(identity, {
      action: 'shipping.zone_updated',
      actorUserId,
      tenantId,
      entity: 'ShippingZone',
      entityId: zone.id,
      metadata: { name: zone.name, provinceCode: zone.provinceCode, isActive: zone.isActive },
      ipAddress: ctx.ip,
    });
    return serializeZone(zone);
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new AppError(
        409,
        'SHIPPING_ZONE_EXISTS',
        'Ya existe una zona con esa provincia, localidad y prefijo postal',
      );
    }
    throw err;
  }
}
