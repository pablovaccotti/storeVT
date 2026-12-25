-- B7: sistema de envíos nacional — logística de producto, reglas tarifarias,
-- transportistas, envíos/seguimiento y snapshot de cotización.

ALTER TABLE "products"
  ADD COLUMN "weightGrams" INTEGER,
  ADD COLUMN "heightMm" INTEGER,
  ADD COLUMN "widthMm" INTEGER,
  ADD COLUMN "depthMm" INTEGER,
  ADD COLUMN "specialHandling" TEXT;

ALTER TABLE "products" ADD CONSTRAINT "products_logistics_check" CHECK (
  ("weightGrams" IS NULL OR "weightGrams" > 0) AND
  ("heightMm" IS NULL OR "heightMm" > 0) AND
  ("widthMm" IS NULL OR "widthMm" > 0) AND
  ("depthMm" IS NULL OR "depthMm" > 0) AND
  ("specialHandling" IS NULL OR "specialHandling" IN ('FRAGILE', 'BULKY', 'FRAGILE_BULKY'))
);

ALTER TABLE "store_shipping_configs"
  ADD COLUMN "shippingEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "pickupEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "pickupInstructions" TEXT,
  ADD COLUMN "originAddress" TEXT,
  ADD COLUMN "originCity" TEXT,
  ADD COLUMN "originProvinceCode" TEXT,
  ADD COLUMN "originPostalCode" TEXT,
  ADD COLUMN "volumetricDivisor" INTEGER NOT NULL DEFAULT 5000,
  ADD COLUMN "quoteTtlMinutes" INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN "specialHandlingSurcharge" DECIMAL(12,2);

ALTER TABLE "store_shipping_configs" ADD CONSTRAINT "store_shipping_configs_logistics_check" CHECK (
  "volumetricDivisor" BETWEEN 1000 AND 20000 AND
  "quoteTtlMinutes" BETWEEN 1 AND 240 AND
  ("specialHandlingSurcharge" IS NULL OR "specialHandlingSurcharge" >= 0) AND
  ("originProvinceCode" IS NULL OR "originProvinceCode" IN (
    'C', 'B', 'K', 'H', 'U', 'X', 'W', 'E', 'P', 'Y', 'L', 'F',
    'M', 'N', 'Q', 'R', 'A', 'J', 'D', 'Z', 'S', 'G', 'V', 'T'
  ))
);

ALTER TABLE "checkout_sessions"
  ADD COLUMN "shippingQuotedAt" TIMESTAMP(3),
  ADD COLUMN "shippingQuoteJson" JSONB;

ALTER TABLE "orders"
  ADD COLUMN "shippingQuoteJson" JSONB,
  ADD COLUMN "shippingCarrier" TEXT,
  ADD COLUMN "shippingEstimatedDaysMin" INTEGER,
  ADD COLUMN "shippingEstimatedDaysMax" INTEGER,
  ADD COLUMN "shippingQuotedAt" TIMESTAMP(3);

CREATE TABLE "shipping_rate_rules" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "zoneId" TEXT NOT NULL,
  "method" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "strategy" TEXT NOT NULL DEFAULT 'FLAT',
  "carrierCode" TEXT,
  "basePrice" DECIMAL(12,2),
  "pricePerKg" DECIMAL(12,2),
  "minPrice" DECIMAL(12,2),
  "minWeightGrams" INTEGER,
  "maxWeightGrams" INTEGER,
  "surcharge" DECIMAL(12,2),
  "estimatedDaysMin" INTEGER,
  "estimatedDaysMax" INTEGER,
  "priority" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shipping_rate_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shipping_rate_rules_method_check" CHECK (
    "method" IN ('local_delivery', 'standard_shipping')
  ),
  CONSTRAINT "shipping_rate_rules_strategy_check" CHECK (
    "strategy" IN ('FLAT', 'PER_WEIGHT', 'WEIGHT_RANGE', 'VOLUMETRIC')
  ),
  CONSTRAINT "shipping_rate_rules_money_check" CHECK (
    ("basePrice" IS NULL OR "basePrice" > 0) AND
    ("pricePerKg" IS NULL OR "pricePerKg" > 0) AND
    ("minPrice" IS NULL OR "minPrice" >= 0) AND
    ("surcharge" IS NULL OR "surcharge" >= 0)
  ),
  CONSTRAINT "shipping_rate_rules_weight_check" CHECK (
    ("minWeightGrams" IS NULL OR "minWeightGrams" >= 0) AND
    ("maxWeightGrams" IS NULL OR "maxWeightGrams" >= 0) AND
    ("minWeightGrams" IS NULL OR "maxWeightGrams" IS NULL OR "maxWeightGrams" >= "minWeightGrams")
  ),
  CONSTRAINT "shipping_rate_rules_estimate_check" CHECK (
    ("estimatedDaysMin" IS NULL OR "estimatedDaysMin" >= 0) AND
    ("estimatedDaysMax" IS NULL OR "estimatedDaysMax" >= 0) AND
    ("estimatedDaysMin" IS NULL OR "estimatedDaysMax" IS NULL OR "estimatedDaysMax" >= "estimatedDaysMin")
  )
);
CREATE INDEX "shipping_rate_rules_storeId_zoneId_method_isActive_idx"
  ON "shipping_rate_rules"("storeId", "zoneId", "method", "isActive");
ALTER TABLE "shipping_rate_rules" ADD CONSTRAINT "shipping_rate_rules_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipping_rate_rules" ADD CONSTRAINT "shipping_rate_rules_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipping_rate_rules" ADD CONSTRAINT "shipping_rate_rules_zoneId_fkey"
  FOREIGN KEY ("zoneId") REFERENCES "shipping_zones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "store_carrier_configs" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "credentialsCiphertext" TEXT,
  "configuredAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "store_carrier_configs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "store_carrier_configs_provider_check" CHECK (
    "provider" IN ('andreani', 'correo_argentino')
  )
);
CREATE UNIQUE INDEX "store_carrier_configs_storeId_provider_key"
  ON "store_carrier_configs"("storeId", "provider");
CREATE INDEX "store_carrier_configs_tenantId_storeId_idx"
  ON "store_carrier_configs"("tenantId", "storeId");
ALTER TABLE "store_carrier_configs" ADD CONSTRAINT "store_carrier_configs_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_carrier_configs" ADD CONSTRAINT "store_carrier_configs_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "shipments" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "method" TEXT,
  "carrierProvider" TEXT,
  "trackingCode" TEXT,
  "trackingUrl" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING_PREPARATION',
  "isManual" BOOLEAN NOT NULL DEFAULT true,
  "estimatedDeliveryDate" TIMESTAMP(3),
  "shippedAt" TIMESTAMP(3),
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shipments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shipments_status_check" CHECK (
    "status" IN (
      'PENDING_PREPARATION', 'PREPARING', 'READY_TO_DISPATCH', 'DISPATCHED',
      'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'INCIDENT', 'CANCELLED', 'RETURNED'
    )
  )
);
CREATE UNIQUE INDEX "shipments_orderId_key" ON "shipments"("orderId");
CREATE INDEX "shipments_tenantId_storeId_status_idx"
  ON "shipments"("tenantId", "storeId", "status");
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "shipment_events" (
  "id" TEXT NOT NULL,
  "shipmentId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'MANUAL',
  "description" TEXT,
  "externalEventId" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shipment_events_status_check" CHECK (
    "status" IN (
      'PENDING_PREPARATION', 'PREPARING', 'READY_TO_DISPATCH', 'DISPATCHED',
      'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'INCIDENT', 'CANCELLED', 'RETURNED'
    )
  ),
  CONSTRAINT "shipment_events_source_check" CHECK (
    "source" IN ('MANUAL', 'PROVIDER', 'WEBHOOK')
  )
);
CREATE UNIQUE INDEX "shipment_events_shipmentId_externalEventId_key"
  ON "shipment_events"("shipmentId", "externalEventId");
CREATE INDEX "shipment_events_shipmentId_occurredAt_idx"
  ON "shipment_events"("shipmentId", "occurredAt");
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipmentId_fkey"
  FOREIGN KEY ("shipmentId") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
