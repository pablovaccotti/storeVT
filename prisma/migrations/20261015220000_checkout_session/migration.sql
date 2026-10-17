-- CreateEnum
CREATE TYPE "CheckoutStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CheckoutStep" AS ENUM ('CONTACT', 'ADDRESS', 'SHIPPING', 'PAYMENT', 'REVIEW');

-- CreateTable
CREATE TABLE "checkout_sessions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "status" "CheckoutStatus" NOT NULL DEFAULT 'ACTIVE',
    "currentStep" "CheckoutStep" NOT NULL DEFAULT 'CONTACT',
    "contactJson" JSONB,
    "addressJson" JSONB,
    "shippingMethod" TEXT,
    "paymentMethod" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "checkout_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "checkout_sessions_tokenHash_key" ON "checkout_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "checkout_sessions_storeId_status_idx" ON "checkout_sessions"("storeId", "status");

-- CreateIndex
CREATE INDEX "checkout_sessions_cartId_status_idx" ON "checkout_sessions"("cartId", "status");

-- CreateIndex
CREATE INDEX "checkout_sessions_expiresAt_idx" ON "checkout_sessions"("expiresAt");

-- AddForeignKey
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkout_sessions" ADD CONSTRAINT "checkout_sessions_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Como máximo una sesión ACTIVE por carrito (B5.1, apartado A). Prisma no
-- expresa índices parciales: se declara aquí.
CREATE UNIQUE INDEX "checkout_one_active_per_cart" ON "checkout_sessions"("cartId") WHERE "status" = 'ACTIVE';
