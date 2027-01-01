-- Vínculo de cotizaciones manuales Zona 4 al contenido canónico del carrito.
-- Migración AUTORADA, no ejecutada en entornos compartidos.
ALTER TABLE "manual_shipping_quotes"
  ADD COLUMN "cartSnapshotJson" JSONB,
  ADD COLUMN "cartFingerprint" TEXT;
