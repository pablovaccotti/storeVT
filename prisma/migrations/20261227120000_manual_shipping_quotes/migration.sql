-- Cotizaciones manuales de Zona 4 (B7.4). Migración AUTORADA, no ejecutada.
CREATE TYPE "ManualShippingQuoteStatus" AS ENUM (
  'REQUESTED',
  'QUOTED',
  'ACCEPTED',
  'CONSUMED',
  'EXPIRED',
  'INVALIDATED'
);

CREATE TABLE "manual_shipping_quotes" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "checkoutId" TEXT NOT NULL,
  "cartId" TEXT NOT NULL,
  "ownerKey" TEXT NOT NULL,
  "status" "ManualShippingQuoteStatus" NOT NULL DEFAULT 'REQUESTED',
  "amount" DECIMAL(12,2),
  "currency" TEXT NOT NULL DEFAULT 'ARS',
  "destinationJson" JSONB NOT NULL,
  "tokenHash" TEXT,
  "expiresAt" TIMESTAMP(3),
  "quotedAt" TIMESTAMP(3),
  "acceptedAt" TIMESTAMP(3),
  "consumedAt" TIMESTAMP(3),
  "expiredAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "orderId" TEXT,
  "createdByUserId" TEXT,
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "manual_shipping_quotes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "manual_shipping_quotes_amount_positive" CHECK ("amount" IS NULL OR "amount" > 0),
  CONSTRAINT "manual_shipping_quotes_currency_ars" CHECK ("currency" = 'ARS'),
  CONSTRAINT "manual_shipping_quotes_quoted_requires_amount"
    CHECK ("status" NOT IN ('QUOTED', 'ACCEPTED', 'CONSUMED') OR ("amount" IS NOT NULL AND "expiresAt" IS NOT NULL)),
  CONSTRAINT "manual_shipping_quotes_token_active"
    CHECK ("status" NOT IN ('CONSUMED', 'EXPIRED', 'INVALIDATED') OR "tokenHash" IS NULL)
);

CREATE UNIQUE INDEX "manual_shipping_quotes_tokenHash_key" ON "manual_shipping_quotes"("tokenHash");
CREATE UNIQUE INDEX "manual_shipping_quotes_orderId_key" ON "manual_shipping_quotes"("orderId");
CREATE INDEX "manual_shipping_quotes_tenantId_storeId_status_idx"
  ON "manual_shipping_quotes"("tenantId", "storeId", "status");
CREATE INDEX "manual_shipping_quotes_checkoutId_status_idx"
  ON "manual_shipping_quotes"("checkoutId", "status");
CREATE INDEX "manual_shipping_quotes_expiresAt_idx" ON "manual_shipping_quotes"("expiresAt");
-- Una sola cotización viva por sesión de checkout.
CREATE UNIQUE INDEX "manual_shipping_quotes_one_active_per_checkout"
  ON "manual_shipping_quotes"("checkoutId")
  WHERE "status" IN ('REQUESTED', 'QUOTED', 'ACCEPTED');

ALTER TABLE "manual_shipping_quotes"
  ADD CONSTRAINT "manual_shipping_quotes_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "manual_shipping_quotes"
  ADD CONSTRAINT "manual_shipping_quotes_tenantId_storeId_fkey"
  FOREIGN KEY ("tenantId", "storeId") REFERENCES "stores"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "manual_shipping_quotes"
  ADD CONSTRAINT "manual_shipping_quotes_checkoutId_fkey"
  FOREIGN KEY ("checkoutId") REFERENCES "checkout_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "manual_shipping_quotes"
  ADD CONSTRAINT "manual_shipping_quotes_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
