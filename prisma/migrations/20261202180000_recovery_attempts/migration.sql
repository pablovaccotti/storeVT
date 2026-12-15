-- B5.4b-R1/R2 — Trazabilidad de recuperación de carritos (migración aditiva).
--
-- Crea los modelos `RecoveryAttempt` y `NotificationLog`. No hay backfill: las
-- tablas nacen vacías. No se guardan tokens, hashes ni datos de contacto.
-- Sin proveedor configurado, una notificación queda PENDING con provider
-- 'none' y errorCode 'NO_PROVIDER'; SIMULATED y SENT solo se alcanzan con el
-- despachador de R2 y un proveedor real. AMBIGUOUS registra un resultado
-- externo desconocido y BLOCKED la falta de consentimiento; ninguno de los dos
-- se reenvía automáticamente.

-- CreateEnum
CREATE TYPE "RecoveryAttemptStatus" AS ENUM ('PENDING', 'BLOCKED', 'FAILED', 'SENT');

-- CreateEnum
CREATE TYPE "RecoveryAttemptOrigin" AS ENUM ('MANUAL', 'SCAN');

-- CreateEnum
CREATE TYPE "RecoveryAttemptResult" AS ENUM ('PENDING_PROVIDER', 'NO_CONSENT', 'FAILED', 'SENT');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('RECOVERY_EMAIL');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENDING', 'SIMULATED', 'SENT', 'FAILED', 'AMBIGUOUS', 'BLOCKED');

-- CreateTable
CREATE TABLE "recovery_attempts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "status" "RecoveryAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "origin" "RecoveryAttemptOrigin" NOT NULL,
    "result" "RecoveryAttemptResult" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recovery_attempts_pkey" PRIMARY KEY ("id"),
    -- Solo se admiten combinaciones estado/resultado coherentes; cualquier otra
    -- sería un estado ambiguo o un resultado imposible.
    CONSTRAINT "recovery_attempts_status_result_check" CHECK (
        ("status" = 'PENDING' AND "result" = 'PENDING_PROVIDER') OR
        ("status" = 'BLOCKED' AND "result" = 'NO_CONSENT') OR
        ("status" = 'FAILED' AND "result" = 'FAILED') OR
        ("status" = 'SENT' AND "result" = 'SENT')
    )
);

-- CreateTable
CREATE TABLE "notification_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL DEFAULT 'RECOVERY_EMAIL',
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT,
    "errorCode" TEXT,
    "externalId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recovery_attempts_tenantId_cartId_createdAt_idx" ON "recovery_attempts"("tenantId", "cartId", "createdAt");

-- CreateIndex
CREATE INDEX "recovery_attempts_tenantId_status_idx" ON "recovery_attempts"("tenantId", "status");

-- CreateIndex
CREATE INDEX "notification_logs_tenantId_cartId_createdAt_idx" ON "notification_logs"("tenantId", "cartId", "createdAt");

-- CreateIndex
CREATE INDEX "notification_logs_attemptId_idx" ON "notification_logs"("attemptId");

-- CreateIndex
CREATE INDEX "notification_logs_status_createdAt_idx" ON "notification_logs"("status", "createdAt");

-- CreateIndex
CREATE INDEX "notification_logs_status_leaseExpiresAt_idx" ON "notification_logs"("status", "leaseExpiresAt");

-- Un solo registro de cada tipo por intento. El despachador no puede crear dos
-- notificaciones para el mismo intento ni enviar dos veces por reintento de alta.
CREATE UNIQUE INDEX "notification_logs_attemptId_type_key" ON "notification_logs"("attemptId", "type");

-- Destinos de las claves foráneas compuestas. `[id, tenantId]` en `carts` y
-- `[id, cartId, tenantId]` en `recovery_attempts` impiden que un intento o una
-- notificación queden asociados a un carrito de otro tenant. Son aditivos: la
-- tabla de carritos ya existe y estos índices no cambian filas.
CREATE UNIQUE INDEX "carts_id_tenantId_key" ON "carts"("id", "tenantId");
CREATE UNIQUE INDEX "recovery_attempts_id_cartId_tenantId_key" ON "recovery_attempts"("id", "cartId", "tenantId");

-- AddForeignKey
ALTER TABLE "recovery_attempts" ADD CONSTRAINT "recovery_attempts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_attempts" ADD CONSTRAINT "recovery_attempts_cartId_tenantId_fkey" FOREIGN KEY ("cartId", "tenantId") REFERENCES "carts"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recovery_attempts" ADD CONSTRAINT "recovery_attempts_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_cartId_tenantId_fkey" FOREIGN KEY ("cartId", "tenantId") REFERENCES "carts"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_logs" ADD CONSTRAINT "notification_logs_attemptId_cartId_tenantId_fkey" FOREIGN KEY ("attemptId", "cartId", "tenantId") REFERENCES "recovery_attempts"("id", "cartId", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- D16: un solo recupero activo por carrito. Prisma no expresa índices
-- parciales; el servicio también verifica antes de crear, pero este índice
-- cierra la carrera entre dos operadores. La tabla es nueva, no hay filas que
-- puedan violarlo.
CREATE UNIQUE INDEX "recovery_attempts_one_pending_per_cart" ON "recovery_attempts"("cartId") WHERE "status" = 'PENDING';
