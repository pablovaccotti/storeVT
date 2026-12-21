import type { Prisma, PrismaClient } from '@prisma/client';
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

export function createShippingRepository(db: PrismaClient) {
  return {
    findStore(tenantId: string, storeId: string) {
      return db.store.findFirst({
        where: { id: storeId, tenantId },
        select: { id: true, name: true },
      });
    },
    findConfig(storeId: string) {
      return db.storeShippingConfig.findUnique({
        where: { storeId },
        select: {
          pickupAddress: true,
          pickupHours: true,
          freeShippingEnabled: true,
          freeShippingThreshold: true,
        },
      });
    },
    listZones(storeId: string) {
      return db.shippingZone.findMany({
        where: { storeId },
        include: zoneInclude,
        orderBy: [{ createdAt: 'asc' }, { name: 'asc' }],
      });
    },
    // Reutiliza la cotización pública (misma regla de zonas y tarifas) para
    // probar una dirección desde el panel sin escribir nada.
    quoteForAddress(
      storeId: string,
      address: {
        province: string;
        city: string;
        postalCode: string;
        street?: string;
        number?: string;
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
    upsertConfig(
      storeId: string,
      data: {
        pickupAddress: string | null;
        pickupHours: string | null;
        freeShippingEnabled: boolean;
        freeShippingThreshold: string | null;
      },
    ) {
      return db.storeShippingConfig.upsert({
        where: { storeId },
        create: { storeId, ...data },
        update: data,
        select: {
          pickupAddress: true,
          pickupHours: true,
          freeShippingEnabled: true,
          freeShippingThreshold: true,
        },
      });
    },
    createZone(tenantId: string, storeId: string, data: ShippingZoneData) {
      return db.$transaction(async (tx) => {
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
      });
    },
    updateZone(tenantId: string, storeId: string, zoneId: string, data: ShippingZoneData) {
      return db.$transaction(async (tx) => {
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
      });
    },
  };
}

export type ShippingRepository = ReturnType<typeof createShippingRepository>;
