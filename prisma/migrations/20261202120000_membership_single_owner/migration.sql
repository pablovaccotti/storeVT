-- B8.1-R2 — Unicidad estructural de OWNER (migración aditiva).
--
-- Regla: un tenant puede tener como máximo una membresía OWNER. ADMIN y STAFF
-- siguen siendo múltiples y `@@unique([userId, tenantId])` se conserva.
-- Prisma no expresa índices parciales, por eso la restricción vive acá, igual
-- que `carts_one_active_per_owner` y `checkout_one_active_per_cart`.
--
-- Protección previa: si ya existen tenants con más de un OWNER, la migración
-- aborta con un mensaje explícito antes de crear el índice. Diagnóstico:
--
--   SELECT "tenantId", COUNT(*) AS owners
--   FROM "memberships"
--   WHERE "role" = 'OWNER'
--   GROUP BY "tenantId"
--   HAVING COUNT(*) > 1;
--
-- No hay backfill automático. Resolver cada caso es una decisión operativa
-- (transferencia desde el panel con el OWNER actual, o una regla documentada);
-- elegir un OWNER histórico en silencio queda fuera de alcance.

DO $$
DECLARE
  duplicate_tenants integer;
BEGIN
  SELECT COUNT(*) INTO duplicate_tenants
  FROM (
    SELECT "tenantId"
    FROM "memberships"
    WHERE "role" = 'OWNER'
    GROUP BY "tenantId"
    HAVING COUNT(*) > 1
  ) AS duplicated;

  IF duplicate_tenants > 0 THEN
    RAISE EXCEPTION
      'B8.1-R2: % tenant(s) tienen más de un OWNER. Resolvé los duplicados antes de aplicar el índice único parcial.',
      duplicate_tenants
      USING ERRCODE = 'unique_violation';
  END IF;
END
$$;

-- Como máximo un OWNER por tenant. El orden de la transferencia (degradar al
-- OWNER y después promover al ADMIN, B8.1-R1) es compatible con un índice no
-- diferible: en ningún statement hay dos OWNER.
CREATE UNIQUE INDEX "memberships_one_owner_per_tenant"
  ON "memberships"("tenantId")
  WHERE "role" = 'OWNER';
