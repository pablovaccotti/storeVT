-- Envíos por zonas (B7.2): reemplaza las tarifas planas provisionales por
-- configuración explícita. No se crean filas ni backfill: sin zonas activas
-- el checkout solo ofrece retiro; nunca inventa una tarifa de entrega.
ALTER TABLE "store_shipping_configs" DROP CONSTRAINT "store_shipping_configs_totals_non_negative";
ALTER TABLE "store_shipping_configs" DROP COLUMN "pickupTotal";
ALTER TABLE "store_shipping_configs" DROP COLUMN "localDeliveryTotal";
ALTER TABLE "store_shipping_configs" DROP COLUMN "standardShippingTotal";

ALTER TABLE "store_shipping_configs" ADD COLUMN "pickupAddress" TEXT;
ALTER TABLE "store_shipping_configs" ADD COLUMN "pickupHours" TEXT;
ALTER TABLE "store_shipping_configs" ADD COLUMN "freeShippingEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "store_shipping_configs" ADD COLUMN "freeShippingThreshold" DECIMAL(12,2);

ALTER TABLE "store_shipping_configs" ADD CONSTRAINT "store_shipping_configs_free_shipping_check" CHECK (
    NOT "freeShippingEnabled" OR (
        "freeShippingThreshold" IS NOT NULL AND
        "freeShippingThreshold" > 0
    )
);

CREATE TABLE "shipping_zones" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provinceCode" TEXT NOT NULL,
    "city" TEXT,
    "cityKey" TEXT NOT NULL DEFAULT '',
    "postalCodePrefix" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipping_zones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shipping_zones_province_check" CHECK (
        "provinceCode" IN (
            'C', 'B', 'K', 'H', 'U', 'X', 'W', 'E', 'P', 'Y', 'L', 'F',
            'M', 'N', 'Q', 'R', 'A', 'J', 'D', 'Z', 'S', 'G', 'V', 'T'
        )
    ),
    CONSTRAINT "shipping_zones_postal_prefix_check" CHECK (
        "postalCodePrefix" ~ '^[0-9]{0,4}$'
    )
);

CREATE UNIQUE INDEX "shipping_zones_scope_key"
ON "shipping_zones"("storeId", "provinceCode", "cityKey", "postalCodePrefix");
CREATE INDEX "shipping_zones_tenant_store_idx" ON "shipping_zones"("tenantId", "storeId");
CREATE INDEX "shipping_zones_store_active_idx" ON "shipping_zones"("storeId", "isActive");

ALTER TABLE "shipping_zones" ADD CONSTRAINT "shipping_zones_tenantId_fkey"
FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shipping_zones" ADD CONSTRAINT "shipping_zones_storeId_fkey"
FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "shipping_zone_methods" (
    "id" TEXT NOT NULL,
    "zoneId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "price" DECIMAL(12,2),
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipping_zone_methods_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shipping_zone_methods_method_check" CHECK (
        "method" IN ('local_delivery', 'standard_shipping')
    ),
    CONSTRAINT "shipping_zone_methods_price_check" CHECK (
        "price" IS NULL OR "price" > 0
    ),
    CONSTRAINT "shipping_zone_methods_active_price_check" CHECK (
        NOT "isActive" OR "price" IS NOT NULL
    )
);

CREATE UNIQUE INDEX "shipping_zone_methods_zoneId_method_key"
ON "shipping_zone_methods"("zoneId", "method");

ALTER TABLE "shipping_zone_methods" ADD CONSTRAINT "shipping_zone_methods_zoneId_fkey"
FOREIGN KEY ("zoneId") REFERENCES "shipping_zones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Retiro sin dirección de entrega y trazabilidad explícita del fulfillment.
CREATE TYPE "FulfillmentType" AS ENUM ('PICKUP', 'DELIVERY');
ALTER TABLE "checkout_sessions" ADD COLUMN "fulfillmentType" "FulfillmentType";
ALTER TABLE "orders" ADD COLUMN "fulfillmentType" "FulfillmentType";
