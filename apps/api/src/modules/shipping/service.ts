import { Prisma } from '@prisma/client';
import {
  FREE_SHIPPING_DISABLED_MESSAGE,
  normalizeCityKey,
  normalizePostalCodePrefix,
  shippingRateRuleInputSchema,
  type CarrierConfigInput,
  type CarrierProvider,
  type ShippingCoveragePreviewInput,
  type ShippingRateRuleInput,
  type ShippingRateRuleUpdateInput,
  type ShippingSettingsInput,
  type ShippingZoneInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import {
  encryptCarrierCredentials,
  isCarrierEncryptionConfigured,
} from './carriers/credentials.js';
import { getCarrierAdapter, listCarrierAdapters } from './carriers/registry.js';
import type { CarrierConfigShape } from './carriers/types.js';
import { DEFAULT_PICKUP_ADDRESS, DEFAULT_PICKUP_HOURS } from './defaults.js';
import type {
  ShippingRateRuleData,
  ShippingRepository,
  ShippingSettingsData,
  ShippingZoneData,
  ShippingZoneMethodData,
} from './repository.js';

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
    shippingEnabled?: boolean | null;
    pickupEnabled?: boolean | null;
    pickupInstructions?: string | null;
    originAddress?: string | null;
    originCity?: string | null;
    originProvinceCode?: string | null;
    originPostalCode?: string | null;
    volumetricDivisor?: number | null;
    quoteTtlMinutes?: number | null;
    specialHandlingSurcharge?: { toString(): string } | null;
  } | null,
) {
  return {
    pickupAddress: config?.pickupAddress ?? null,
    pickupHours: config?.pickupHours ?? null,
    // Política comercial: el envío gratis legado no se ofrece. Se normaliza
    // también la lectura para que una fila antigua no reactive el control.
    freeShippingEnabled: false,
    freeShippingThreshold: null,
    shippingEnabled: config?.shippingEnabled !== false,
    pickupEnabled: config?.pickupEnabled !== false,
    pickupInstructions: config?.pickupInstructions ?? null,
    originAddress: config?.originAddress ?? null,
    originCity: config?.originCity ?? null,
    originProvinceCode: config?.originProvinceCode ?? null,
    originPostalCode: config?.originPostalCode ?? null,
    volumetricDivisor: config?.volumetricDivisor ?? 5000,
    quoteTtlMinutes: config?.quoteTtlMinutes ?? 15,
    specialHandlingSurcharge: decimal(config?.specialHandlingSurcharge ?? null),
  };
}

interface RateRuleShape {
  id: string;
  zoneId: string;
  method: string;
  name: string;
  strategy: string;
  carrierCode: string | null;
  basePrice: { toString(): string } | null;
  pricePerKg: { toString(): string } | null;
  minPrice: { toString(): string } | null;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  surcharge: { toString(): string } | null;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  priority: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function serializeRateRule(rule: RateRuleShape) {
  return {
    id: rule.id,
    zoneId: rule.zoneId,
    method: rule.method,
    name: rule.name,
    strategy: rule.strategy,
    carrierCode: rule.carrierCode,
    basePrice: decimal(rule.basePrice),
    pricePerKg: decimal(rule.pricePerKg),
    minPrice: decimal(rule.minPrice),
    minWeightGrams: rule.minWeightGrams,
    maxWeightGrams: rule.maxWeightGrams,
    surcharge: decimal(rule.surcharge),
    estimatedDaysMin: rule.estimatedDaysMin,
    estimatedDaysMax: rule.estimatedDaysMax,
    priority: rule.priority,
    isActive: rule.isActive,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

interface CarrierConfigRowShape extends CarrierConfigShape {
  id?: string;
  tenantId?: string;
  storeId?: string;
  updatedAt?: Date;
}

function serializeCarriers(rows: CarrierConfigRowShape[]) {
  const byProvider = new Map(rows.map((row) => [row.provider, row]));
  return listCarrierAdapters().map((adapter) =>
    adapter.statusOf(byProvider.get(adapter.code) ?? null),
  );
}

function carrierStatusOf(provider: string, row: CarrierConfigRowShape | null) {
  const adapter = getCarrierAdapter(provider);
  if (!adapter) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Transportista inválido');
  }
  return adapter.statusOf(row);
}

async function requireStore(repo: ShippingRepository, tenantId: string, storeId: string) {
  const store = await repo.findStore(tenantId, storeId);
  if (!store) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return store;
}

async function requireStoreForUpdate(
  repo: ShippingRepository,
  tx: Prisma.TransactionClient,
  tenantId: string,
  storeId: string,
) {
  const store = await repo.findStoreForUpdate(tx, tenantId, storeId);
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
  const [config, zones, rules, carriers] = await Promise.all([
    repo.findConfig(storeId),
    repo.listZones(storeId, tenantId),
    typeof repo.listRateRules === 'function'
      ? repo.listRateRules(storeId, tenantId)
      : Promise.resolve([]),
    typeof repo.listCarrierConfigs === 'function'
      ? repo.listCarrierConfigs(storeId, tenantId)
      : Promise.resolve([]),
  ]);
  return {
    settings: serializeSettings(config),
    defaults: {
      pickupAddress: DEFAULT_PICKUP_ADDRESS,
      pickupHours: DEFAULT_PICKUP_HOURS,
    },
    zones: zones.map(serializeZone),
    rateRules: rules.map(serializeRateRule),
    carriers: serializeCarriers(carriers as CarrierConfigRowShape[]),
    carrierEncryptionConfigured: isCarrierEncryptionConfigured(),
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
    georef: quote.georef ?? null,
    canonicalAddress: quote.canonicalAddress ?? null,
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
  // Lectura, merge y escritura dentro de una única transacción con lock de la
  // tienda: dos PUT parciales concurrentes no pueden pisarse entre sí ni
  // competir por el alta de la fila única de configuración. La auditoría es
  // parte de la transacción (si falla, revierte el cambio de tarifas).
  return repo.runTransaction(async (tx) => {
    const store = await repo.findStoreForUpdate(tx, tenantId, storeId);
    if (!store) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    const current = (await repo.findConfigInTx(tx, storeId)) as Record<string, unknown> | null;
    const settings: ShippingSettingsData = {
      pickupAddress: input.pickupAddress ?? null,
      pickupHours: input.pickupHours ?? null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
      shippingEnabled:
        input.shippingEnabled ?? (current?.['shippingEnabled'] as boolean | undefined) ?? true,
      pickupEnabled:
        input.pickupEnabled ?? (current?.['pickupEnabled'] as boolean | undefined) ?? true,
      pickupInstructions:
        input.pickupInstructions !== undefined
          ? (input.pickupInstructions ?? null)
          : ((current?.['pickupInstructions'] as string | null | undefined) ?? null),
      originAddress:
        input.originAddress !== undefined
          ? (input.originAddress ?? null)
          : ((current?.['originAddress'] as string | null | undefined) ?? null),
      originCity:
        input.originCity !== undefined
          ? (input.originCity ?? null)
          : ((current?.['originCity'] as string | null | undefined) ?? null),
      originProvinceCode:
        input.originProvinceCode !== undefined
          ? input.originProvinceCode
          : ((current?.['originProvinceCode'] as string | null | undefined) ?? null),
      originPostalCode:
        input.originPostalCode !== undefined
          ? (input.originPostalCode ?? null)
          : ((current?.['originPostalCode'] as string | null | undefined) ?? null),
      volumetricDivisor:
        input.volumetricDivisor ?? (current?.['volumetricDivisor'] as number | undefined) ?? 5000,
      quoteTtlMinutes:
        input.quoteTtlMinutes ?? (current?.['quoteTtlMinutes'] as number | undefined) ?? 15,
      specialHandlingSurcharge:
        input.specialHandlingSurcharge !== undefined
          ? (input.specialHandlingSurcharge ?? null)
          : current?.['specialHandlingSurcharge'] !== null &&
              current?.['specialHandlingSurcharge'] !== undefined
            ? String(current['specialHandlingSurcharge'])
            : null,
    };
    const config = await repo.upsertConfigInTx(tx, storeId, settings);
    await identity.insertAuditTx(tx, {
      action: 'shipping.settings_updated',
      actorUserId,
      tenantId,
      entity: 'StoreShippingConfig',
      entityId: storeId,
      metadata: {
        freeShippingEnabled: false,
        freeShippingThreshold: null,
        shippingEnabled: settings.shippingEnabled ?? true,
        pickupEnabled: settings.pickupEnabled ?? true,
      },
      ipAddress: ctx.ip,
    });
    return serializeSettings(config);
  });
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
  const data = toZoneData(input);
  try {
    const zone = await repo.runTransaction(async (tx) => {
      await requireStoreForUpdate(repo, tx, tenantId, storeId);
      const created = await repo.createZoneInTx(tx, tenantId, storeId, data);
      await identity.insertAuditTx(tx, {
        action: 'shipping.zone_created',
        actorUserId,
        tenantId,
        entity: 'ShippingZone',
        entityId: created.id,
        metadata: {
          name: created.name,
          provinceCode: created.provinceCode,
          isActive: created.isActive,
        },
        ipAddress: ctx.ip,
      });
      return created;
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
  const data = toZoneData(input);
  try {
    const zone = await repo.runTransaction(async (tx) => {
      await requireStoreForUpdate(repo, tx, tenantId, storeId);
      const updated = await repo.updateZoneInTx(tx, tenantId, storeId, zoneId, data);
      if (!updated) {
        return null;
      }
      await identity.insertAuditTx(tx, {
        action: 'shipping.zone_updated',
        actorUserId,
        tenantId,
        entity: 'ShippingZone',
        entityId: updated.id,
        metadata: {
          name: updated.name,
          provinceCode: updated.provinceCode,
          isActive: updated.isActive,
        },
        ipAddress: ctx.ip,
      });
      return updated;
    });
    if (!zone) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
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

function toRateRuleData(input: ShippingRateRuleInput): ShippingRateRuleData {
  return {
    zoneId: input.zoneId,
    method: input.method,
    name: input.name,
    strategy: input.strategy,
    carrierCode: input.carrierCode ?? null,
    basePrice: input.basePrice ?? null,
    pricePerKg: input.pricePerKg ?? null,
    minPrice: input.minPrice ?? null,
    minWeightGrams: input.minWeightGrams ?? null,
    maxWeightGrams: input.maxWeightGrams ?? null,
    surcharge: input.surcharge ?? null,
    estimatedDaysMin: input.estimatedDaysMin ?? null,
    estimatedDaysMax: input.estimatedDaysMax ?? null,
    priority: input.priority,
    isActive: input.isActive,
  };
}

function rateRuleDataFromShape(rule: RateRuleShape): ShippingRateRuleData {
  return {
    zoneId: rule.zoneId,
    method: rule.method,
    name: rule.name,
    strategy: rule.strategy,
    carrierCode: rule.carrierCode,
    basePrice: decimal(rule.basePrice),
    pricePerKg: decimal(rule.pricePerKg),
    minPrice: decimal(rule.minPrice),
    minWeightGrams: rule.minWeightGrams,
    maxWeightGrams: rule.maxWeightGrams,
    surcharge: decimal(rule.surcharge),
    estimatedDaysMin: rule.estimatedDaysMin,
    estimatedDaysMax: rule.estimatedDaysMax,
    priority: rule.priority,
    isActive: rule.isActive,
  };
}

function mergeRateRuleData(
  existing: ShippingRateRuleData,
  input: ShippingRateRuleUpdateInput,
): ShippingRateRuleData {
  return {
    zoneId: input.zoneId === undefined ? existing.zoneId : input.zoneId,
    method: input.method === undefined ? existing.method : input.method,
    name: input.name === undefined ? existing.name : input.name,
    strategy: input.strategy === undefined ? existing.strategy : input.strategy,
    carrierCode: input.carrierCode === undefined ? existing.carrierCode : input.carrierCode,
    basePrice: input.basePrice === undefined ? existing.basePrice : input.basePrice,
    pricePerKg: input.pricePerKg === undefined ? existing.pricePerKg : input.pricePerKg,
    minPrice: input.minPrice === undefined ? existing.minPrice : input.minPrice,
    minWeightGrams:
      input.minWeightGrams === undefined ? existing.minWeightGrams : input.minWeightGrams,
    maxWeightGrams:
      input.maxWeightGrams === undefined ? existing.maxWeightGrams : input.maxWeightGrams,
    surcharge: input.surcharge === undefined ? existing.surcharge : input.surcharge,
    estimatedDaysMin:
      input.estimatedDaysMin === undefined ? existing.estimatedDaysMin : input.estimatedDaysMin,
    estimatedDaysMax:
      input.estimatedDaysMax === undefined ? existing.estimatedDaysMax : input.estimatedDaysMax,
    priority: input.priority === undefined ? existing.priority : input.priority,
    isActive: input.isActive === undefined ? existing.isActive : input.isActive,
  };
}

export async function createShippingRateRule(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  input: ShippingRateRuleInput,
  ctx: RequestContext,
) {
  const data = toRateRuleData(input);
  const rule = await repo.runTransaction(async (tx) => {
    await requireStoreForUpdate(repo, tx, tenantId, storeId);
    const zone = await repo.findZoneInTx(tx, tenantId, storeId, input.zoneId);
    if (!zone) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    const created = await repo.createRateRuleInTx(tx, tenantId, storeId, data);
    await identity.insertAuditTx(tx, {
      action: 'shipping.rate_created',
      actorUserId,
      tenantId,
      entity: 'ShippingRateRule',
      entityId: created.id,
      metadata: {
        zoneId: created.zoneId,
        method: created.method,
        strategy: created.strategy,
        isActive: created.isActive,
      },
      ipAddress: ctx.ip,
    });
    return created;
  });
  return serializeRateRule(rule);
}

export async function updateShippingRateRule(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  ruleId: string,
  input: ShippingRateRuleUpdateInput,
  ctx: RequestContext,
) {
  const rule = await repo.runTransaction(async (tx) => {
    // Orden de locks del flujo: tienda -> regla. Todo el ciclo de lectura,
    // fusión, validación, escritura y auditoría ocurre en esta transacción.
    await requireStoreForUpdate(repo, tx, tenantId, storeId);
    const existing = await repo.findRateRuleForUpdate(tx, tenantId, storeId, ruleId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    const merged = mergeRateRuleData(rateRuleDataFromShape(existing), input);
    const zone = await repo.findZoneInTx(tx, tenantId, storeId, merged.zoneId);
    if (!zone) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    const validation = shippingRateRuleInputSchema.safeParse(merged);
    if (!validation.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        validation.error.issues[0]?.message ?? 'Datos inválidos',
      );
    }
    const data = toRateRuleData(validation.data);
    const updated = await repo.updateRateRuleInTx(tx, tenantId, storeId, ruleId, data);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    await identity.insertAuditTx(tx, {
      action: 'shipping.rate_updated',
      actorUserId,
      tenantId,
      entity: 'ShippingRateRule',
      entityId: updated.id,
      metadata: {
        zoneId: updated.zoneId,
        method: updated.method,
        strategy: updated.strategy,
        isActive: updated.isActive,
      },
      ipAddress: ctx.ip,
    });
    return updated;
  });
  return serializeRateRule(rule);
}

export async function deactivateShippingRateRule(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  ruleId: string,
  ctx: RequestContext,
) {
  const rule = await repo.runTransaction(async (tx) => {
    await requireStoreForUpdate(repo, tx, tenantId, storeId);
    const existing = await repo.findRateRuleForUpdate(tx, tenantId, storeId, ruleId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    const updated = await repo.deactivateRateRuleInTx(tx, tenantId, storeId, ruleId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    await identity.insertAuditTx(tx, {
      action: 'shipping.rate_deactivated',
      actorUserId,
      tenantId,
      entity: 'ShippingRateRule',
      entityId: updated.id,
      metadata: { zoneId: updated.zoneId, method: updated.method },
      ipAddress: ctx.ip,
    });
    return updated;
  });
  return serializeRateRule(rule);
}

export async function updateShippingCarrier(
  repo: ShippingRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  provider: CarrierProvider,
  input: CarrierConfigInput,
  ctx: RequestContext,
) {
  // Sin credenciales nuevas se conservan las ya guardadas; para borrarlas se
  // requiere una operación explícita que no existe en este incremento.
  const updated = await repo.runTransaction(async (tx) => {
    await requireStoreForUpdate(repo, tx, tenantId, storeId);
    const adapter = getCarrierAdapter(provider);
    if (!adapter) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Transportista inválido');
    }
    let credentialsCiphertext: string | undefined;
    let configuredAt: Date | null | undefined;
    const credentials = input.credentials;
    if (credentials && Object.keys(credentials).length > 0) {
      const allowedKeys = new Set(adapter.credentialKeys);
      if (Object.keys(credentials).some((key) => !allowedKeys.has(key))) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'El transportista no admite una o más credenciales enviadas',
        );
      }
      if (!isCarrierEncryptionConfigured()) {
        throw new AppError(
          422,
          'CARRIER_CREDENTIALS_KEY_NOT_CONFIGURED',
          'No se pueden guardar credenciales: falta configurar CARRIER_CREDENTIALS_KEY en el servidor',
        );
      }
      credentialsCiphertext = encryptCarrierCredentials(credentials);
      configuredAt = new Date();
    }
    const saved = await repo.upsertCarrierConfigInTx(tx, tenantId, storeId, provider, {
      enabled: input.enabled,
      ...(credentialsCiphertext !== undefined ? { credentialsCiphertext } : {}),
      ...(configuredAt !== undefined ? { configuredAt } : {}),
    });
    await identity.insertAuditTx(tx, {
      action: 'shipping.carrier_updated',
      actorUserId,
      tenantId,
      entity: 'StoreCarrierConfig',
      entityId: saved.id ?? `${storeId}:${provider}`,
      metadata: {
        provider,
        enabled: saved.enabled,
        credentialsSaved: Boolean(saved.credentialsCiphertext),
      },
      ipAddress: ctx.ip,
    });
    return saved;
  });
  return carrierStatusOf(provider, updated as CarrierConfigRowShape);
}
