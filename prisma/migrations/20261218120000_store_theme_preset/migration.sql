-- D52: apariencia controlada por tienda. Lista cerrada validada tambien por
-- CHECK en base para que una escritura directa no introduzca valores libres.
ALTER TABLE "stores"
ADD COLUMN "themePreset" TEXT NOT NULL DEFAULT 'storevt';

ALTER TABLE "stores"
ADD CONSTRAINT "stores_themePreset_check"
CHECK ("themePreset" IN ('storevt', 'emerald', 'amber'));
