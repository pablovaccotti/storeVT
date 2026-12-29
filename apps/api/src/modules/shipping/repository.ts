import type { Prisma, PrismaClient } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { getShippingQuote } from '../storefront/shipping-config.service.js';

const zoneInclude = {
  methods: { orderBy: { method: 'asc' } },
} satisfies Prisma.ShippingZoneInclude;

export interface ShippingZoneMethodData {
  method: string;
  price: string | null;
  isActive: boolean;
}

export interface ShippingZoneData {
  name: string;
  provinceCode: string;
  city: string | null;
  cityKey: string;
  postalCodePrefix: string;
  isActive: boolean;
  methods: ShippingZoneMethodData[];
}

export interface ShippingSettingsData {
  pickupAddress: string | null;
  pickupHours: string | null;
  freeShippingEnabled: boolean;
  freeShippingThreshold: string | null;
  shippingEnabled?: boolean;
  pickupEnabled?: boolean;
  pickupInstructions?: string | null;
  originAddress?: string | null;
  originCity?: string | null;
  originProvinceCode?: string | null;
  originPostalCode?: string | null;
  volumetricDivisor?: number;
  quoteTtlMinutes?: number;
  specialHandlingSurcharge?: string | null;
}

export interface ShippingRateRuleData {
  zoneId: string;
  method: string;
  name: string;
  strategy: string;
  carrierCode: string | null;
  basePrice: string | null;
  pricePerKg: string | null;
  minPrice: string | null;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  surcharge: string | null;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  priority: number;
  isActive: boolean;
}

const configSelect = {
  pickupAddress: true,
  pickupHours: true,
  pickupEnabled: true,
  pickupInstructions: true,
  shippingEnabled: true,
  originAddress: true,
  originCity: true,
  originProvinceCode: true,
  originPostalCode: true,
  volumetricDivisor: true,
  quoteTtlMinutes: true,
  specialHandlingSurcharge: true,
  freeShippingEnabled: true,
  freeShippingThreshold: true,
} satisfies Prisma.StoreShippingConfigSelect;

const rateRuleSelect = {
  id: true,
  zoneId: true,
  method: true,
  name: true,
  strategy: true,
  carrierCode: true,
  basePrice: true,
  pricePerKg: true,
  minPrice: true,
  minWeightGrams: true,
  maxWeightGrams: true,
  surcharge: true,
  estimatedDaysMin: true,
  estimatedDaysMax: true,
  priority: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ShippingRateRuleSelect;

const carrierSelect = {
  id: true,
  tenantId: true,
  storeId: true,
  provider: true,
  enabled: true,
  credentialsCiphertext: true,
  configuredAt: true,
  updatedAt: true,
} satisfies Prisma.StoreCarrierConfigSelect;

function normalizeConfigData(data: ShippingSettingsData) {
  return {
    pickupAddress: data.pickupAddress,
    pickupHours: data.pickupHours,
    freeShippingEnabled: data.freeShippingEnabled,
    freeShippingThreshold: data.freeShippingThreshold,
    ...(data.shippingEnabled !== undefined ? { shippingEnabled: data.shippingEnabled } : {}),
    ...(data.pickupEnabled !== undefined ? { pickupEnabled: data.pickupEnabled } : {}),
    ...(data.pickupInstructions !== undefined
      ? { pickupInstructions: data.pickupInstructions }
      : {}),
    ...(data.originAddress !== undefined ? { originAddress: data.originAddress } : {}),
    ...(data.originCity !== undefined ? { originCity: data.originCity } : {}),
    ...(data.originProvinceCode !== undefined
      ? { originProvinceCode: data.originProvinceCode }
      : {}),
    ...(data.originPostalCode !== undefined ? { originPostalCode: data.originPostalCode } : {}),
    ...(data.volumetricDivisor !== undefined ? { volumetricDivisor: data.volumetricDivisor } : {}),
    ...(data.quoteTtlMinutes !== undefined ? { quoteTtlMinutes: data.quoteTtlMinutes } : {}),
    ...(data.specialHandlingSurcharge !== undefined
      ? { specialHandlingSurcharge: data.specialHandlingSurcharge }
      : {}),
  };
}

export function createShippingRepository(db: PrismaClient) {
  return {
    findStore(tenantId: string, storeId: string) {
      return db.store.findFirst({
        where: { id: storeId, tenantId },
        select: { id: true, name: true },
      });
    },
    runTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
      return db.$transaction(fn);
    },
    // Bloquea la fila de la tienda para serializar escrituras concurrentes de
    // configuración de envíos (merge de PUT parciales) y evitar carreras de
    // creación del registro único por tienda.
    async findStoreForUpdate(tx: Prisma.TransactionClient, tenantId: string, storeId: string) {
      const rows = await tx.$queryRaw<Array<{ id: string; name: string }>>`
        SELECT "id", "name" FROM "stores"
        WHERE "id" = ${storeId} AND "tenantId" = ${tenantId}
        FOR UPDATE
      `;
      return rows[0] ?? null;
    },
    findConfig(storeId: string) {
      return db.storeShippingConfig.findUnique({
        where: { storeId },
        select: configSelect,
      });
    },
    listRateRules(storeId: string, tenantId: string) {
      return db.shippingRateRule.findMany({
        where: { storeId, tenantId },
        select: rateRuleSelect,
        orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      });
    },
    findRateRule(tenantId: string, storeId: string, ruleId: string) {
      return db.shippingRateRule.findFirst({
        where: { id: ruleId, tenantId, storeId },
        select: rateRuleSelect,
      });
    },
    // Bloquea la fila de la regla dentro de la transacción antes de leerla,
    // fusionar un PUT parcial y validar el resultado completo.
    async findRateRuleForUpdate(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      ruleId: string,
    ) {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "shipping_rate_rules"
        WHERE "id" = ${ruleId} AND "tenantId" = ${tenantId} AND "storeId" = ${storeId}
        FOR UPDATE
      `;
      if (rows.length === 0) {
        return null;
      }
      return tx.shippingRateRule.findFirst({
        where: { id: ruleId, tenantId, storeId },
        select: rateRuleSelect,
      });
    },
    listCarrierConfigs(storeId: string, tenantId: string) {
      return db.storeCarrierConfig.findMany({
        where: { storeId, tenantId },
        select: carrierSelect,
      });
    },
    findCarrierConfig(tenantId: string, storeId: string, provider: string) {
      return db.storeCarrierConfig.findFirst({
        where: { storeId, tenantId, provider },
        select: carrierSelect,
      });
    },
    async upsertCarrierConfigInTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      provider: string,
      data: {
        enabled: boolean;
        credentialsCiphertext?: string | null;
        configuredAt?: Date | null;
      },
    ) {
      const existing = await tx.storeCarrierConfig.findUnique({
        where: { storeId_provider: { storeId, provider } },
        select: { id: true, tenantId: true },
      });
      if (existing && existing.tenantId !== tenantId) {
        throw new AppError(
          409,
          'CARRIER_CONFIG_CONFLICT',
          'La configuración del transportista no pertenece a este comercio',
        );
      }
      return tx.storeCarrierConfig.upsert({
        where: { storeId_provider: { storeId, provider } },
        create: {
          tenantId,
          storeId,
          provider,
          enabled: data.enabled,
          credentialsCiphertext: data.credentialsCiphertext ?? null,
          configuredAt: data.configuredAt ?? null,
        },
        update: {
          enabled: data.enabled,
          ...(data.credentialsCiphertext !== undefined
            ? { credentialsCiphertext: data.credentialsCiphertext }
            : {}),
          ...(data.configuredAt !== undefined ? { configuredAt: data.configuredAt } : {}),
        },
        select: carrierSelect,
      });
    },
    listZones(storeId: string, tenantId: string) {
      return db.shippingZone.findMany({
        where: { storeId, tenantId },
        include: zoneInclude,
        orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      });
    },
    // Reutiliza la cotización pública (misma regla de zonas y tarifas) para
    // probar una dirección desde el panel sin escribir nada.
    quoteForAddress(
      storeId: string,
      address: {
        province?: string;
        city?: string;
        postalCode?: string;
        street?: string;
        number?: string;
        provinceId?: string | null;
        municipalityId?: string | null;
        localityId?: string | null;
      },
    ) {
      return getShippingQuote(db, {
        storeId,
        subtotal: '0.00',
        fulfillment: 'delivery',
        address,
      });
    },
    findZone(tenantId: string, storeId: string, zoneId: string) {
      return db.shippingZone.findFirst({
        where: { id: zoneId, tenantId, storeId },
        include: zoneInclude,
      });
    },
    findZoneInTx(tx: Prisma.TransactionClient, tenantId: string, storeId: string, zoneId: string) {
      return tx.shippingZone.findFirst({
        where: { id: zoneId, tenantId, storeId },
        include: zoneInclude,
      });
    },
    findConfigInTx(tx: Prisma.TransactionClient, storeId: string) {
      return tx.storeShippingConfig.findUnique({
        where: { storeId },
        select: configSelect,
      });
    },
    upsertConfigInTx(tx: Prisma.TransactionClient, storeId: string, data: ShippingSettingsData) {
      const normalized = normalizeConfigData(data);
      return tx.storeShippingConfig.upsert({
        where: { storeId },
        create: { storeId, ...normalized },
        update: normalized,
        select: configSelect,
      });
    },
    createRateRuleInTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      data: ShippingRateRuleData,
    ) {
      return tx.shippingRateRule.create({
        data: { tenantId, storeId, ...data },
        select: rateRuleSelect,
      });
    },
    async updateRateRuleInTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      ruleId: string,
      data: Partial<ShippingRateRuleData>,
    ) {
      const existing = await tx.shippingRateRule.findFirst({
        where: { id: ruleId, tenantId, storeId },
        select: { id: true },
      });
      if (!existing) {
        return null;
      }
      return tx.shippingRateRule.update({
        where: { id: ruleId },
        data,
        select: rateRuleSelect,
      });
    },
    async deactivateRateRuleInTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      ruleId: string,
    ) {
      const existing = await tx.shippingRateRule.findFirst({
        where: { id: ruleId, tenantId, storeId },
        select: { id: true },
      });
      if (!existing) {
        return null;
      }
      return tx.shippingRateRule.update({
        where: { id: ruleId },
        data: { isActive: false },
        select: rateRuleSelect,
      });
    },
    async createZoneInTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      data: ShippingZoneData,
    ) {
      const zone = await tx.shippingZone.create({
        data: {
          tenantId,
          storeId,
          name: data.name,
          provinceCode: data.provinceCode,
          city: data.city,
          cityKey: data.cityKey,
          postalCodePrefix: data.postalCodePrefix,
          isActive: data.isActive,
        },
        select: { id: true },
      });
      if (data.methods.length > 0) {
        await tx.shippingZoneMethod.createManyAndReturn({
          data: data.methods.map((method) => ({ zoneId: zone.id, ...method })),
        });
      }
      return tx.shippingZone.findUniqueOrThrow({
        where: { id: zone.id },
        include: zoneInclude,
      });
    },
    async updateZoneInTx(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
      zoneId: string,
      data: ShippingZoneData,
    ) {
      const existing = await tx.shippingZone.findFirst({
        where: { id: zoneId, tenantId, storeId },
        select: { id: true },
      });
      if (!existing) {
        return null;
      }
      await tx.shippingZone.update({
        where: { id: zoneId },
        data: {
          name: data.name,
          provinceCode: data.provinceCode,
          city: data.city,
          cityKey: data.cityKey,
          postalCodePrefix: data.postalCodePrefix,
          isActive: data.isActive,
        },
      });
      await tx.shippingZoneMethod.deleteMany({ where: { zoneId } });
      if (data.methods.length > 0) {
        await tx.shippingZoneMethod.createManyAndReturn({
          data: data.methods.map((method) => ({ zoneId, ...method })),
        });
      }
      return tx.shippingZone.findUniqueOrThrow({
        where: { id: zoneId },
        include: zoneInclude,
      });
    },
  };
}

export type ShippingRepository = ReturnType<typeof createShippingRepository>;
