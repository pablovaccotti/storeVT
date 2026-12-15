-- B5.4b-R1/R2 — Integridad de lease y resolución de AMBIGUOUS (aditiva).
--
-- Esta migración NO se ejecuta en esta sesión. No modifica migraciones
-- históricas. No requiere tabla nueva: la resolución manual se registra en la
-- propia `notification_logs` (actor, resultado, motivo y fecha), y la única
-- sesión ACTIVE por carrito ya está garantizada por el índice parcial
-- `checkout_one_active_per_cart` de `20261015220000_checkout_session`.
--
-- Los UPDATE previos a los CHECK son una normalización conservadora, no un
-- backfill destructivo: un `SENDING` sin lease demuestra que no hay claim
-- válido y se reclasifica como AMBIGUOUS (nunca PENDING ni FAILED). Un estado
-- no-SENDING con lease residual solo limpia el lease, que ya no aplica.

-- CreateEnum
CREATE TYPE "NotificationResolutionOutcome" AS ENUM ('SENT', 'FAILED');

-- AlterTable
ALTER TABLE "notification_logs"
    ADD COLUMN "resolutionOutcome" "NotificationResolutionOutcome",
    ADD COLUMN "resolutionReason" TEXT,
    ADD COLUMN "resolutionActorUserId" TEXT,
    ADD COLUMN "resolvedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "notification_logs_resolutionActorUserId_idx" ON "notification_logs"("resolutionActorUserId");

-- AddForeignKey
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_resolutionActorUserId_fkey" FOREIGN KEY ("resolutionActorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Normalización previa: SENDING sin claimedAt o sin leaseExpiresAt no es un
-- claim válido. El resultado externo es desconocido, así que se conserva como
-- AMBIGUOUS y no se reenvía automáticamente.
UPDATE "notification_logs"
SET "status" = 'AMBIGUOUS',
    "errorCode" = 'SEND_LEASE_MISSING',
    "leaseExpiresAt" = NULL
WHERE "status" = 'SENDING'
  AND ("claimedAt" IS NULL OR "leaseExpiresAt" IS NULL);

-- Normalización previa: un lease solo tiene sentido mientras el estado es
-- SENDING. Se limpia el residuo sin cambiar el estado terminal.
UPDATE "notification_logs"
SET "leaseExpiresAt" = NULL
WHERE "status" <> 'SENDING'
  AND "leaseExpiresAt" IS NOT NULL;

-- SENDING implica claim y lease no nulos. Cualquier otro estado no conserva
-- lease. Esto impide escrituras directas incoherentes y hace que la detección
-- de lease nulo sea defensa en profundidad, no la única barrera.
ALTER TABLE "notification_logs"
    ADD CONSTRAINT "notification_logs_sending_lease_check" CHECK (
        ("status" = 'SENDING' AND "claimedAt" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)
        OR ("status" <> 'SENDING' AND "leaseExpiresAt" IS NULL)
    );

-- Resultado y fecha de resolución se registran juntos.
ALTER TABLE "notification_logs"
    ADD CONSTRAINT "notification_logs_resolution_outcome_check" CHECK (
        ("resolvedAt" IS NULL AND "resolutionOutcome" IS NULL)
        OR ("resolvedAt" IS NOT NULL AND "resolutionOutcome" IS NOT NULL)
    );

-- El resultado de resolución debe coincidir con el estado terminal.
ALTER TABLE "notification_logs"
    ADD CONSTRAINT "notification_logs_resolution_status_check" CHECK (
        "resolutionOutcome" IS NULL
        OR ("status" = 'SENT' AND "resolutionOutcome" = 'SENT')
        OR ("status" = 'FAILED' AND "resolutionOutcome" = 'FAILED')
    );

-- Una resolución con actor exige motivo, resultado y fecha. El actor usa
-- `ON DELETE SET NULL` como el resto de las referencias de auditoría: si el
-- usuario se elimina, el motivo/resultado/fecha permanecen y el CHECK sigue
-- siendo válido. El servicio es quien exige actor y motivo para una resolución
-- manual; la base impone la coherencia mínima.
ALTER TABLE "notification_logs"
    ADD CONSTRAINT "notification_logs_resolution_actor_check" CHECK (
        "resolutionActorUserId" IS NULL
        OR (
            "resolutionReason" IS NOT NULL
            AND "resolvedAt" IS NOT NULL
            AND "resolutionOutcome" IS NOT NULL
        )
    );
