import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { OWNER_MEMBERSHIP_INDEX } from '../src/lib/membership-invariants.js';
import {
  isUserEmailUniqueViolation,
  USER_EMAIL_UNIQUE_INDEX,
} from '../src/modules/identity/repository.js';
import {
  MEMBER_UNIQUE_INDEX,
  RECOVERY_ATTEMPT_PENDING_INDEX,
  isMembershipDuplicateViolation,
  isOwnerMembershipViolation,
  isRecoveryAttemptPendingViolation,
  isUniqueViolation,
  uniqueViolationTarget,
} from '../src/lib/prisma-errors.js';
import { prismaUniqueViolation } from './helpers.js';

// Tests unitarios (sin PostgreSQL): validan la lectura de errores P2002 que
// usa la capa de servicio y los scripts. La garantía de base se prueba en
// `membership-owner-invariant.test.ts` (requiere Postgres real + migración).
describe('traducción de errores de Prisma', () => {
  it('reconoce un P2002 real de Prisma', () => {
    const err = new Prisma.PrismaClientKnownRequestError('duplicado', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: ['userId', 'tenantId'] },
    });

    expect(isUniqueViolation(err)).toBe(true);
    expect(uniqueViolationTarget(err)).toEqual(['userId', 'tenantId']);
    expect(isMembershipDuplicateViolation(err)).toBe(true);
    expect(isOwnerMembershipViolation(err)).toBe(false);
  });

  it('reconoce la forma duck-typed que usan los dobles de prueba', () => {
    expect(isUniqueViolation(prismaUniqueViolation({ target: ['tenantId'] }))).toBe(true);
    expect(isUniqueViolation(new Error('otro error'))).toBe(false);
    expect(isUniqueViolation({ code: 'P2003' })).toBe(false);
  });

  it('normaliza `meta.target` como array, string o ausente', () => {
    expect(uniqueViolationTarget(prismaUniqueViolation({ target: ['tenantId'] }))).toEqual([
      'tenantId',
    ]);
    expect(uniqueViolationTarget(prismaUniqueViolation({ target: 'tenantId' }))).toEqual([
      'tenantId',
    ]);
    expect(uniqueViolationTarget(prismaUniqueViolation({ target: 'userId, tenantId' }))).toEqual([
      'userId',
      'tenantId',
    ]);
    expect(uniqueViolationTarget(prismaUniqueViolation({ target: ['userId, tenantId'] }))).toEqual([
      'userId',
      'tenantId',
    ]);
    expect(uniqueViolationTarget(prismaUniqueViolation())).toEqual([]);
    expect(uniqueViolationTarget(null)).toEqual([]);
  });

  it('no clasifica tenantId como OWNER sin evidencia inequívoca', () => {
    const err = prismaUniqueViolation({ target: ['tenantId'] });
    expect(isOwnerMembershipViolation(err)).toBe(false);
    expect(isMembershipDuplicateViolation(err)).toBe(false);
  });

  it('detecta la violación por nombre de índice o mensaje de Postgres', () => {
    expect(
      isOwnerMembershipViolation(prismaUniqueViolation({ target: [OWNER_MEMBERSHIP_INDEX] })),
    ).toBe(true);
    expect(
      isOwnerMembershipViolation(prismaUniqueViolation({ target: OWNER_MEMBERSHIP_INDEX })),
    ).toBe(true);
    expect(
      isOwnerMembershipViolation(
        prismaUniqueViolation({
          message: `duplicate key value violates unique constraint "${OWNER_MEMBERSHIP_INDEX}"`,
        }),
      ),
    ).toBe(true);
  });

  it('rechaza como ambiguous cualquier P2002 con target tenantId no reconocido', () => {
    const ambiguous = prismaUniqueViolation({
      target: ['tenantId'],
      message: 'duplicate key value violates a future unique tenant constraint',
    });
    expect(isOwnerMembershipViolation(ambiguous)).toBe(false);
    expect(isMembershipDuplicateViolation(ambiguous)).toBe(false);
  });

  it('no confunde duplicado de miembro con conflicto de OWNER', () => {
    const member = prismaUniqueViolation({ target: ['userId', 'tenantId'] });
    expect(isOwnerMembershipViolation(member)).toBe(false);
    expect(isMembershipDuplicateViolation(member)).toBe(true);

    expect(
      isMembershipDuplicateViolation(prismaUniqueViolation({ target: MEMBER_UNIQUE_INDEX })),
    ).toBe(true);
    expect(
      isMembershipDuplicateViolation(prismaUniqueViolation({ target: 'userId, tenantId' })),
    ).toBe(true);
  });

  it('descarta el conflicto de OWNER si el mensaje nombra la restricción de miembro', () => {
    const ambiguous = prismaUniqueViolation({
      target: ['tenantId'],
      message: `duplicate key value violates unique constraint "${MEMBER_UNIQUE_INDEX}"`,
    });
    expect(isOwnerMembershipViolation(ambiguous)).toBe(false);
  });

  it('ignora errores que no son P2002', () => {
    const foreignKey = Object.assign(new Error('fk'), { name: 'PrismaClientKnownRequestError' });
    expect(isOwnerMembershipViolation(foreignKey)).toBe(false);
    expect(isMembershipDuplicateViolation(foreignKey)).toBe(false);
  });

  it('identifica solo el P2002 del índice de intento PENDING por carrito', () => {
    expect(
      isRecoveryAttemptPendingViolation(
        prismaUniqueViolation({ target: [RECOVERY_ATTEMPT_PENDING_INDEX] }),
      ),
    ).toBe(true);
    expect(
      isRecoveryAttemptPendingViolation(
        prismaUniqueViolation({
          message: `duplicate key value violates unique constraint "${RECOVERY_ATTEMPT_PENDING_INDEX}"`,
        }),
      ),
    ).toBe(true);
  });

  it('no confunde un P2002 ambiguo de cartId con el índice de intento PENDING', () => {
    expect(isRecoveryAttemptPendingViolation(prismaUniqueViolation({ target: ['cartId'] }))).toBe(
      false,
    );
    expect(
      isRecoveryAttemptPendingViolation(
        prismaUniqueViolation({
          target: ['recovery_attempts_id_cartId_tenantId_key'],
          message: 'duplicate key value violates a future unique constraint',
        }),
      ),
    ).toBe(false);
    expect(isRecoveryAttemptPendingViolation({ code: 'P2025' })).toBe(false);
  });

  it('identifica solo el P2002 de email para conservar EMAIL_TAKEN ante carreras', () => {
    expect(isUserEmailUniqueViolation(prismaUniqueViolation({ target: ['email'] }))).toBe(true);
    expect(
      isUserEmailUniqueViolation(prismaUniqueViolation({ target: USER_EMAIL_UNIQUE_INDEX })),
    ).toBe(true);
    expect(
      isUserEmailUniqueViolation(prismaUniqueViolation({ target: ['userId', 'tenantId'] })),
    ).toBe(false);
    expect(isUserEmailUniqueViolation({ code: 'P2025' })).toBe(false);
  });
});
