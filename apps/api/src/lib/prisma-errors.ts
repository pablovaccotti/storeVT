import { Prisma } from '@prisma/client';
import { OWNER_MEMBERSHIP_INDEX } from './membership-invariants.js';

// Traducción centralizada de errores de integridad de PostgreSQL/Prisma.
// No oculta el fallo: permite distinguir qué restricción se violó para
// responder con un código de dominio estable o explicar el conflicto en un
// script. Cualquier otro error debe propagarse sin cambios.

// Restricción de `@@unique([userId, tenantId])` en `memberships`.
export const MEMBER_UNIQUE_INDEX = 'memberships_userId_tenantId_key';

// Índice único parcial de B5.4b-R1: como máximo un intento PENDING por carrito.
export const RECOVERY_ATTEMPT_PENDING_INDEX = 'recovery_attempts_one_pending_per_cart';

function prismaErrorCode(err: unknown): string | null {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return err.code;
  }
  // Los tests y los dobles de prueba construyen errores con la misma forma
  // que expone Prisma; también cubre errores deserializados entre procesos.
  if (typeof err === 'object' && err !== null) {
    const candidate = err as { name?: unknown; code?: unknown };
    if (candidate.name === 'PrismaClientKnownRequestError' && typeof candidate.code === 'string') {
      return candidate.code;
    }
  }
  return null;
}

export function isPrismaErrorCode(err: unknown, code: string): boolean {
  return prismaErrorCode(err) === code;
}

export function isUniqueViolation(err: unknown): boolean {
  return isPrismaErrorCode(err, 'P2002');
}

// `meta.target` es un array de columnas para las restricciones declaradas en el
// schema, pero puede llegar como nombre de índice o vacío para un índice
// parcial declarado en SQL.
export function uniqueViolationTarget(err: unknown): string[] {
  if (typeof err !== 'object' || err === null) {
    return [];
  }
  const target = (err as { meta?: { target?: unknown } }).meta?.target;
  if (Array.isArray(target)) {
    return target
      .filter((value): value is string => typeof value === 'string')
      .flatMap((value) => value.split(',').map((part) => part.trim()))
      .filter(Boolean);
  }
  if (typeof target === 'string') {
    return target
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
  }
  return [];
}

function errorMessage(err: unknown): string {
  if (typeof err !== 'object' || err === null) {
    return '';
  }
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' ? message : '';
}

// P2002 del índice parcial `memberships_one_owner_per_tenant`: el tenant ya
// tiene un OWNER. Solo se reconoce por el nombre real del índice o por un
// mensaje inequívoco que lo nombre. Un target ["tenantId"] no basta: puede
// pertenecer a otra restricción única futura.
export function isOwnerMembershipViolation(err: unknown): boolean {
  if (!isUniqueViolation(err)) {
    return false;
  }
  const target = uniqueViolationTarget(err);
  const message = errorMessage(err);
  if (target.includes(OWNER_MEMBERSHIP_INDEX) || message.includes(OWNER_MEMBERSHIP_INDEX)) {
    return true;
  }
  // Si el mensaje nombra explícitamente la restricción de miembro, nunca es
  // el índice de OWNER, aunque otro campo `target` venga incompleto.
  if (message.includes(MEMBER_UNIQUE_INDEX)) {
    return false;
  }
  return false;
}

// P2002 de `memberships_userId_tenantId_key`: el usuario ya es miembro.
export function isMembershipDuplicateViolation(err: unknown): boolean {
  if (!isUniqueViolation(err)) {
    return false;
  }
  const target = uniqueViolationTarget(err);
  if (target.includes(MEMBER_UNIQUE_INDEX)) {
    return true;
  }
  if (target.includes('userId') && target.includes('tenantId')) {
    return true;
  }
  return errorMessage(err).includes(MEMBER_UNIQUE_INDEX);
}

// P2002 del índice parcial `recovery_attempts_one_pending_per_cart`: ya existe
// un intento PENDING para el carrito. Solo se reconoce por el nombre real del
// índice o por un mensaje inequívoco que lo nombre. Un target `["cartId"]` no
// basta: podría pertenecer a otra restricción única futura.
export function isRecoveryAttemptPendingViolation(err: unknown): boolean {
  if (!isUniqueViolation(err)) {
    return false;
  }
  const target = uniqueViolationTarget(err);
  const message = errorMessage(err);
  return (
    target.includes(RECOVERY_ATTEMPT_PENDING_INDEX) ||
    message.includes(RECOVERY_ATTEMPT_PENDING_INDEX)
  );
}
