-- Configuración de pagos manuales por tienda (D55): efectivo/transferencia y
-- datos para transferir. No crea filas: la ausencia de configuración equivale
-- a ambos métodos habilitados sin datos bancarios (comportamiento previo).
CREATE TABLE "store_payment_configs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "cashEnabled" BOOLEAN NOT NULL DEFAULT true,
    "transferEnabled" BOOLEAN NOT NULL DEFAULT true,
    "transferAlias" TEXT,
    "transferHolder" TEXT,
    "transferInstructions" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_payment_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "store_payment_configs_storeId_key" ON "store_payment_configs"("storeId");

ALTER TABLE "store_payment_configs"
    ADD CONSTRAINT "store_payment_configs_storeId_fkey"
    FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
