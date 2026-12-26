-- B7: integridad de pertenencia tenant/tienda/pedido en envíos.
-- Alinea la base con las relaciones compuestas de prisma/schema.prisma:
-- reemplaza siete FKs simples por FKs compuestas y agrega la pertenencia
-- orders(tenantId, storeId) -> stores(tenantId, id).
-- Conserva ON DELETE CASCADE y ON UPDATE CASCADE de las FKs reemplazadas,
-- por lo que no amplía la política de borrado/actualización vigente.
-- Las FKs simples hacia tenants y los CHECK de migraciones previas permanecen.
-- No modifica datos: si existieran filas inconsistentes, la migración falla
-- de forma segura y debe revisarse antes de reintentar.

-- Destinos de las FKs compuestas. Los nombres coinciden con los índices únicos
-- que genera Prisma para las claves declaradas en el schema.
CREATE UNIQUE INDEX "stores_tenantId_id_key"
  ON "stores"("tenantId", "id");

CREATE UNIQUE INDEX "shipping_zones_tenantId_storeId_id_key"
  ON "shipping_zones"("tenantId", "storeId", "id");

CREATE UNIQUE INDEX "orders_tenantId_storeId_id_key"
  ON "orders"("tenantId", "storeId", "id");

-- Unicidad del envío por pedido alineada con la relación uno a uno del schema.
DROP INDEX "shipments_orderId_key";

CREATE UNIQUE INDEX "shipments_tenantId_storeId_orderId_key"
  ON "shipments"("tenantId", "storeId", "orderId");

-- FKs simples reemplazadas por pertenencia compuesta.
ALTER TABLE "shipping_zones"
  DROP CONSTRAINT "shipping_zones_storeId_fkey";

ALTER TABLE "shipping_rate_rules"
  DROP CONSTRAINT "shipping_rate_rules_storeId_fkey";

ALTER TABLE "shipping_rate_rules"
  DROP CONSTRAINT "shipping_rate_rules_zoneId_fkey";

ALTER TABLE "store_carrier_configs"
  DROP CONSTRAINT "store_carrier_configs_storeId_fkey";

ALTER TABLE "shipments"
  DROP CONSTRAINT "shipments_storeId_fkey";

ALTER TABLE "shipments"
  DROP CONSTRAINT "shipments_orderId_fkey";

ALTER TABLE "orders"
  DROP CONSTRAINT "orders_storeId_fkey";

-- FKs compuestas definitivas. El orden de columnas coincide con las claves
-- únicas referenciadas y con los campos de las relaciones Prisma.
ALTER TABLE "shipping_zones"
  ADD CONSTRAINT "shipping_zones_tenantId_storeId_fkey"
  FOREIGN KEY ("tenantId", "storeId") REFERENCES "stores"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shipping_rate_rules"
  ADD CONSTRAINT "shipping_rate_rules_tenantId_storeId_fkey"
  FOREIGN KEY ("tenantId", "storeId") REFERENCES "stores"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shipping_rate_rules"
  ADD CONSTRAINT "shipping_rate_rules_tenantId_storeId_zoneId_fkey"
  FOREIGN KEY ("tenantId", "storeId", "zoneId")
  REFERENCES "shipping_zones"("tenantId", "storeId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "store_carrier_configs"
  ADD CONSTRAINT "store_carrier_configs_tenantId_storeId_fkey"
  FOREIGN KEY ("tenantId", "storeId") REFERENCES "stores"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shipments"
  ADD CONSTRAINT "shipments_tenantId_storeId_fkey"
  FOREIGN KEY ("tenantId", "storeId") REFERENCES "stores"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shipments"
  ADD CONSTRAINT "shipments_tenantId_storeId_orderId_fkey"
  FOREIGN KEY ("tenantId", "storeId", "orderId")
  REFERENCES "orders"("tenantId", "storeId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_tenantId_storeId_fkey"
  FOREIGN KEY ("tenantId", "storeId") REFERENCES "stores"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
