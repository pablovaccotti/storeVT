-- Configuración de envíos por tienda (B7.2; lectura en checkout B5.2c).
-- Los valores por defecto son provisionales y deben confirmarse con el
-- negocio antes de configurar una tienda real. No se crean filas ni backfill:
-- sin configuración, el servicio responde SHIPPING_UNAVAILABLE fuera de
-- desarrollo/pruebas.
CREATE TABLE "store_shipping_configs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "pickupTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "localDeliveryTotal" DECIMAL(12,2) NOT NULL DEFAULT 5000,
    "standardShippingTotal" DECIMAL(12,2) NOT NULL DEFAULT 10000,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_shipping_configs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "store_shipping_configs_totals_non_negative" CHECK (
        "pickupTotal" >= 0 AND
        "localDeliveryTotal" >= 0 AND
        "standardShippingTotal" >= 0
    )
);

CREATE UNIQUE INDEX "store_shipping_configs_storeId_key" ON "store_shipping_configs"("storeId");

ALTER TABLE "store_shipping_configs" ADD CONSTRAINT "store_shipping_configs_storeId_fkey"
FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Token de recuperación de carrito abandonado (B5.3). Solo se persiste el
-- hash SHA-256; el token en claro nunca llega a la base. La coherencia
-- cartId/tenantId se valida en el servicio (las FKs son independientes).
CREATE TABLE "abandon_tokens" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "abandon_tokens_pkey" PRIMARY KEY ("id")
);

-- El índice único de tokenHash ya cubre las búsquedas por hash.
CREATE UNIQUE INDEX "abandon_tokens_tokenHash_key" ON "abandon_tokens"("tokenHash");
CREATE INDEX "abandon_tokens_cartId_idx" ON "abandon_tokens"("cartId");
CREATE INDEX "abandon_tokens_tenantId_idx" ON "abandon_tokens"("tenantId");
CREATE INDEX "abandon_tokens_expiresAt_idx" ON "abandon_tokens"("expiresAt");

ALTER TABLE "abandon_tokens" ADD CONSTRAINT "abandon_tokens_cartId_fkey"
FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "abandon_tokens" ADD CONSTRAINT "abandon_tokens_tenantId_fkey"
FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Baseline de la tarifa de envío confirmada en REVIEW (B5.2c). Nullable: las
-- sesiones anteriores a esta migración deberán volver a revisar la compra.
ALTER TABLE "checkout_sessions" ADD COLUMN "reviewShippingTotal" DECIMAL(12,2);
ALTER TABLE "checkout_sessions" ADD COLUMN "reviewShippingMethod" TEXT;
