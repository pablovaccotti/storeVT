-- B8.1-R3 — Al menos un OWNER por comercio (migración aditiva).
--
-- Complementa el índice único parcial de 20261202120000_membership_single_owner:
--   1. como máximo un OWNER por tenant (índice parcial existente);
--   2. al menos un OWNER por tenant (este trigger de constraint diferible).
--
-- El trigger valida en COMMIT, no por sentencia. Así la transferencia atómica
-- de B8.1-R1 (degradar OWNER -> ADMIN y luego promover ADMIN -> OWNER dentro de
-- la misma transacción) y la creación atómica tenant + OWNER siguen siendo
-- válidas, mientras que un commit que deja un tenant sin OWNER falla.
--
-- La protección no usa `Tenant.ownerUserId` ni cambia la fuente de verdad
-- (D45 opción b). No hay backfill: si existen tenants sin exactamente un OWNER,
-- la migración aborta y el operador debe resolverlos antes de aplicarla.
--
-- Diagnóstico previo (solo lectura):
--   SELECT t."id", t."slug", COUNT(m."id") AS owners
--   FROM "tenants" t
--   LEFT JOIN "memberships" m
--     ON m."tenantId" = t."id" AND m."role" = 'OWNER'
--   GROUP BY t."id", t."slug"
--   HAVING COUNT(m."id") <> 1;

DO $$
DECLARE
  invalid_tenants integer;
BEGIN
  SELECT COUNT(*) INTO invalid_tenants
  FROM (
    SELECT t."id"
    FROM "tenants" t
    LEFT JOIN "memberships" m
      ON m."tenantId" = t."id" AND m."role" = 'OWNER'
    GROUP BY t."id"
    HAVING COUNT(m."id") <> 1
  ) AS invalid;

  IF invalid_tenants > 0 THEN
    RAISE EXCEPTION
      'B8.1-R3: % tenant(s) no tienen exactamente un OWNER. Resolvé cada caso antes de aplicar la garantía de al menos un OWNER.',
      invalid_tenants
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- Una única función sirve a los dos triggers de constraint. En COMMIT:
-- - si el tenant todavía existe, debe existir una membresía OWNER para él;
-- - si el tenant fue eliminado en la misma transacción (borrado en cascada),
--   no hay nada que exigir;
-- - un UPDATE que mueve una membresía de tenant controla ambos comercios.
CREATE OR REPLACE FUNCTION "enforce_tenant_has_owner"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_tenant_id text;
BEGIN
  IF TG_TABLE_NAME = 'tenants' THEN
    target_tenant_id := NEW."id";
  ELSIF TG_OP = 'DELETE' THEN
    target_tenant_id := OLD."tenantId";
  ELSE
    target_tenant_id := NEW."tenantId";
  END IF;

  IF EXISTS (SELECT 1 FROM "tenants" WHERE "id" = target_tenant_id)
     AND NOT EXISTS (
       SELECT 1
       FROM "memberships"
       WHERE "tenantId" = target_tenant_id
         AND "role" = 'OWNER'
     ) THEN
    RAISE EXCEPTION 'El comercio % debe conservar exactamente un OWNER', target_tenant_id
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'tenant_requires_owner';
  END IF;

  IF TG_TABLE_NAME = 'memberships'
     AND TG_OP = 'UPDATE'
     AND OLD."tenantId" IS DISTINCT FROM NEW."tenantId" THEN
    IF EXISTS (SELECT 1 FROM "tenants" WHERE "id" = OLD."tenantId")
       AND NOT EXISTS (
         SELECT 1
         FROM "memberships"
         WHERE "tenantId" = OLD."tenantId"
           AND "role" = 'OWNER'
       ) THEN
      RAISE EXCEPTION 'El comercio % debe conservar exactamente un OWNER', OLD."tenantId"
        USING ERRCODE = 'check_violation',
              CONSTRAINT = 'tenant_requires_owner';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

-- Alta de tenant: el commit debe incluir su OWNER. La creación de la app es
-- atómica (tenant + OWNER), así que una inserción directa huérfana falla.
CREATE CONSTRAINT TRIGGER "tenants_require_owner"
  AFTER INSERT ON "tenants"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_tenant_has_owner"();

-- Cambios en membresías: no se puede eliminar, degradar ni mover al último
-- OWNER de un tenant existente. La cascada de borrado del tenant completo se
-- permite porque al commit el tenant ya no existe.
CREATE CONSTRAINT TRIGGER "memberships_require_tenant_owner"
  AFTER INSERT OR UPDATE OR DELETE ON "memberships"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "enforce_tenant_has_owner"();
