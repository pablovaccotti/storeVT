-- B8.1-R3 — Corrección de la función del trigger de al menos un OWNER.
--
-- La migración 20261219120000_membership_requires_owner creó la función con una
-- condición que referenciaba OLD y NEW en la misma expresión para INSERT y
-- DELETE. PL/pgSQL evalúa el registro no asignado y aborta con
-- `record "old" has no field "tenantId"`. Esta migración reemplaza únicamente
-- la función; los triggers de constraint y sus nombres se conservan.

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

  -- Solo se consultan OLD y NEW cuando el trigger es realmente un UPDATE de
  -- membresía; en INSERT/DELETE el registro no asignado no debe tocarse.
  IF TG_TABLE_NAME = 'memberships' THEN
    IF TG_OP = 'UPDATE' THEN
      IF OLD."tenantId" IS DISTINCT FROM NEW."tenantId" THEN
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
    END IF;
  END IF;

  RETURN NULL;
END;
$$;
