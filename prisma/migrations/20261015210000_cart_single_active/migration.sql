-- DropIndex
DROP INDEX "carts_storeId_ownerKey_status_key";

-- CreateIndex
CREATE INDEX "carts_storeId_ownerKey_status_idx" ON "carts"("storeId", "ownerKey", "status");

-- Como máximo un carrito ACTIVE por (tienda, dueño); ABANDONED/EXPIRED
-- admiten historial. Prisma no expresa índices parciales: se declara aquí.
CREATE UNIQUE INDEX "carts_one_active_per_owner" ON "carts"("storeId", "ownerKey") WHERE "status" = 'ACTIVE';
