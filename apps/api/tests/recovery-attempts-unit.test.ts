import type { CartStatus, Role } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { RECOVERY_ATTEMPT_PENDING_INDEX } from '../src/lib/prisma-errors.js';
import { requireRole } from '../src/modules/identity/auth.js';
import { ABANDONED_READ_ROLES } from '../src/modules/abandoned/routes.js';
import {
  createManualRecoveryAttempt,
  getRecoveryHistory,
  recoveryConsentOf,
  resolveAmbiguousNotificationManually,
  serializeRecoveryAttempt,
  type CreatedRecoveryAttempt,
  type RecoveryAttemptDeps,
  type RecoveryAttemptRecord,
  type RecoveryNotificationRecord,
} from '../src/modules/abandoned/recovery.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');

const CONSENT_CONTACT = {
  name: 'Ana Gómez',
  email: 'ana@example.test',
  phone: '1100000000',
  recoveryOptIn: true,
};

function notificationRecord(
  overrides: Partial<RecoveryNotificationRecord> = {},
): RecoveryNotificationRecord {
  return {
    id: 'notification-1',
    type: 'RECOVERY_EMAIL',
    status: 'PENDING',
    provider: 'none',
    errorCode: 'NO_PROVIDER',
    externalId: null,
    resolutionOutcome: null,
    resolutionReason: null,
    resolutionActorUserId: null,
    resolvedAt: null,
    createdAt: NOW,
    ...overrides,
  };
}

function attemptRecord(overrides: Partial<RecoveryAttemptRecord> = {}): RecoveryAttemptRecord {
  return {
    id: 'attempt-1',
    status: 'PENDING',
    origin: 'MANUAL',
    result: 'PENDING_PROVIDER',
    createdAt: NOW,
    updatedAt: NOW,
    notifications: [notificationRecord()],
    ...overrides,
  };
}

function createdAttempt(
  consent: CreatedRecoveryAttempt['consent'] = 'GRANTED',
  record: RecoveryAttemptRecord = attemptRecord(),
): CreatedRecoveryAttempt {
  return { consent, record };
}

function makeDeps(overrides: Partial<RecoveryAttemptDeps> = {}): RecoveryAttemptDeps {
  return {
    findCart: vi.fn().mockResolvedValue({ id: 'cart-1', status: 'ABANDONED' as CartStatus }),
    latestContact: vi.fn().mockResolvedValue(CONSENT_CONTACT),
    findPendingAttempt: vi.fn().mockResolvedValue(false),
    createAttempt: vi.fn().mockResolvedValue(createdAttempt()),
    countAttempts: vi.fn().mockResolvedValue(0),
    listAttempts: vi.fn().mockResolvedValue([]),
    resolveAmbiguousNotification: vi.fn().mockResolvedValue({
      status: 'RESOLVED',
      resolvedAt: NOW,
    }),
    audit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const OPTIONS = { actorUserId: 'user-1', ipAddress: '127.0.0.1' };

describe('recoveryConsentOf', () => {
  it('solo acepta consentimiento explícito y un contacto válido', () => {
    expect(recoveryConsentOf(CONSENT_CONTACT)).toBe('GRANTED');
    expect(recoveryConsentOf({ ...CONSENT_CONTACT, recoveryOptIn: false })).toBe('MISSING');
    expect(recoveryConsentOf({ ...CONSENT_CONTACT, recoveryOptIn: undefined })).toBe('MISSING');
    expect(recoveryConsentOf({ ...CONSENT_CONTACT, recoveryOptIn: 'true' })).toBe('MISSING');
    expect(recoveryConsentOf({ ...CONSENT_CONTACT, recoveryOptIn: 1 })).toBe('MISSING');
    expect(recoveryConsentOf({ email: 'incompleto' })).toBe('MISSING');
    expect(recoveryConsentOf([])).toBe('MISSING');
    expect(recoveryConsentOf(null)).toBe('MISSING');
  });
});

describe('createManualRecoveryAttempt', () => {
  it('registra un intento pendiente y una notificación PENDING sin afirmar envío', async () => {
    const deps = makeDeps();

    const result = await createManualRecoveryAttempt(
      deps,
      'tenant-1',
      'store-1',
      'cart-1',
      OPTIONS,
    );

    expect(deps.findCart).toHaveBeenCalledWith('tenant-1', 'store-1', 'cart-1');
    expect(deps.createAttempt).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      cartId: 'cart-1',
      actorUserId: 'user-1',
      origin: 'MANUAL',
    });
    // El consentimiento no se lee fuera de la transacción.
    expect(deps.latestContact).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      cartId: 'cart-1',
      cartStatus: 'ABANDONED',
      consent: 'GRANTED',
      attempt: {
        status: 'PENDING',
        result: 'PENDING_PROVIDER',
        notifications: [
          {
            type: 'RECOVERY_EMAIL',
            status: 'PENDING',
            provider: 'none',
            errorCode: 'NO_PROVIDER',
          },
        ],
      },
    });
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'cart.recovery_attempted',
        tenantId: 'tenant-1',
        entityId: 'cart-1',
        metadata: expect.objectContaining({
          status: 'PENDING',
          result: 'PENDING_PROVIDER',
          consent: 'GRANTED',
        }),
      }),
    );
  });

  it('registra un intento bloqueado y no crea notificación sin consentimiento', async () => {
    const deps = makeDeps({
      createAttempt: vi
        .fn()
        .mockResolvedValue(
          createdAttempt(
            'MISSING',
            attemptRecord({ status: 'BLOCKED', result: 'NO_CONSENT', notifications: [] }),
          ),
        ),
    });

    const result = await createManualRecoveryAttempt(
      deps,
      'tenant-1',
      'store-1',
      'cart-1',
      OPTIONS,
    );

    expect(deps.createAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        storeId: 'store-1',
        cartId: 'cart-1',
        origin: 'MANUAL',
      }),
    );
    expect(result).toMatchObject({
      consent: 'MISSING',
      attempt: { status: 'BLOCKED', result: 'NO_CONSENT', notifications: [] },
    });
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          status: 'BLOCKED',
          result: 'NO_CONSENT',
          consent: 'MISSING',
          notificationStatus: null,
        }),
      }),
    );
  });

  it('rechaza un segundo intento pendiente para el mismo carrito', async () => {
    const deps = makeDeps({ findPendingAttempt: vi.fn().mockResolvedValue(true) });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-1', OPTIONS),
    ).rejects.toMatchObject({ status: 409, code: 'RECOVERY_ATTEMPT_EXISTS' });
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('responde 404 si el carrito no pertenece al tenant o la tienda', async () => {
    const deps = makeDeps({ findCart: vi.fn().mockResolvedValue(null) });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-ajeno', OPTIONS),
    ).rejects.toMatchObject({ status: 404, code: 'CART_NOT_FOUND' });
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('rechaza carritos que no están abandonados', async () => {
    const deps = makeDeps({
      findCart: vi.fn().mockResolvedValue({ id: 'cart-1', status: 'CONVERTED' as CartStatus }),
    });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-1', OPTIONS),
    ).rejects.toMatchObject({ status: 409, code: 'CART_NOT_RECOVERABLE' });
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('traduce solo la carrera del índice parcial a un conflicto de dominio', async () => {
    const deps = makeDeps({
      createAttempt: vi.fn().mockRejectedValue({
        name: 'PrismaClientKnownRequestError',
        code: 'P2002',
        meta: { target: [RECOVERY_ATTEMPT_PENDING_INDEX] },
      }),
    });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-1', OPTIONS),
    ).rejects.toMatchObject({ status: 409, code: 'RECOVERY_ATTEMPT_EXISTS' });
  });

  it('propaga un P2002 ambiguo de cartId sin inventar RECOVERY_ATTEMPT_EXISTS', async () => {
    const error = {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      meta: { target: ['cartId'] },
    };
    const deps = makeDeps({ createAttempt: vi.fn().mockRejectedValue(error) });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-1', OPTIONS),
    ).rejects.toBe(error);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('propaga un P2002 de otra restricción sin traducirlo', async () => {
    const error = {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
      meta: { target: ['recovery_attempts_id_cartId_tenantId_key'] },
    };
    const deps = makeDeps({ createAttempt: vi.fn().mockRejectedValue(error) });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-1', OPTIONS),
    ).rejects.toBe(error);
  });

  it('propaga un fallo de persistencia sin inventar un intento', async () => {
    const deps = makeDeps({
      createAttempt: vi.fn().mockRejectedValue(new Error('db caída')),
    });

    await expect(
      createManualRecoveryAttempt(deps, 'tenant-1', 'store-1', 'cart-1', OPTIONS),
    ).rejects.toThrow('db caída');
    expect(deps.audit).not.toHaveBeenCalled();
  });
});

describe('getRecoveryHistory', () => {
  it('devuelve un historial vacío con el consentimiento actual', async () => {
    const deps = makeDeps({ listAttempts: vi.fn().mockResolvedValue([]) });

    await expect(getRecoveryHistory(deps, 'tenant-1', 'store-1', 'cart-1')).resolves.toEqual({
      cartId: 'cart-1',
      cartStatus: 'ABANDONED',
      consent: 'GRANTED',
      total: 0,
      items: [],
    });
    expect(deps.listAttempts).toHaveBeenCalledWith('tenant-1', 'cart-1');
  });

  it('serializa intentos y notificaciones sin datos sensibles', async () => {
    const unsafeRecord = {
      ...attemptRecord(),
      tokenHash: 'hash-secreto',
      contactJson: { email: 'ana@example.test', phone: '1100000000' },
    } as RecoveryAttemptRecord;
    const deps = makeDeps({
      countAttempts: vi.fn().mockResolvedValue(1),
      listAttempts: vi.fn().mockResolvedValue([unsafeRecord]),
    });

    const result = await getRecoveryHistory(deps, 'tenant-1', 'store-1', 'cart-1');

    expect(result.total).toBe(1);
    expect(result.items[0]).toEqual({
      id: 'attempt-1',
      status: 'PENDING',
      origin: 'MANUAL',
      result: 'PENDING_PROVIDER',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      notifications: [
        {
          id: 'notification-1',
          type: 'RECOVERY_EMAIL',
          status: 'PENDING',
          provider: 'none',
          errorCode: 'NO_PROVIDER',
          externalId: null,
          resolutionOutcome: null,
          resolutionReason: null,
          resolutionActorUserId: null,
          resolvedAt: null,
          createdAt: NOW.toISOString(),
        },
      ],
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('hash-secreto');
    expect(serialized).not.toContain('ana@example.test');
    expect(serialized).not.toContain('1100000000');
  });

  it('devuelve 404 para un carrito ajeno sin consultar su historial', async () => {
    const deps = makeDeps({ findCart: vi.fn().mockResolvedValue(null) });

    await expect(getRecoveryHistory(deps, 'tenant-a', 'store-a', 'cart-b')).rejects.toMatchObject({
      status: 404,
      code: 'CART_NOT_FOUND',
    });
    expect(deps.listAttempts).not.toHaveBeenCalled();
  });

  it('aplica tenant y tienda en todas las consultas', async () => {
    const deps = makeDeps();

    await getRecoveryHistory(deps, 'tenant-a', 'store-a', 'cart-a');

    expect(deps.findCart).toHaveBeenCalledWith('tenant-a', 'store-a', 'cart-a');
    expect(deps.latestContact).toHaveBeenCalledWith('tenant-a', 'store-a', 'cart-a');
    expect(deps.countAttempts).toHaveBeenCalledWith('tenant-a', 'cart-a');
    expect(deps.listAttempts).toHaveBeenCalledWith('tenant-a', 'cart-a');
  });
});

describe('resolveAmbiguousNotificationManually', () => {
  const OPTIONS = {
    actorUserId: 'user-1',
    reason: 'El proveedor confirmó que no aceptó el mensaje',
    ipAddress: '127.0.0.1',
  };

  it('registra FAILED con actor, motivo y fecha, y audita la resolución', async () => {
    const deps = makeDeps();

    await expect(
      resolveAmbiguousNotificationManually(
        deps,
        'tenant-1',
        'store-1',
        'cart-1',
        'attempt-1',
        'notification-1',
        OPTIONS,
      ),
    ).resolves.toEqual({
      notificationId: 'notification-1',
      attemptId: 'attempt-1',
      cartId: 'cart-1',
      cartStatus: 'ABANDONED',
      status: 'FAILED',
      resolvedAt: NOW.toISOString(),
      reason: OPTIONS.reason,
    });

    expect(deps.resolveAmbiguousNotification).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      cartId: 'cart-1',
      attemptId: 'attempt-1',
      notificationId: 'notification-1',
      actorUserId: 'user-1',
      reason: OPTIONS.reason,
      ipAddress: OPTIONS.ipAddress,
    });
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('detecta una notificación ya resuelta sin sobrescribirla', async () => {
    const deps = makeDeps({
      resolveAmbiguousNotification: vi.fn().mockResolvedValue({
        status: 'ALREADY_RESOLVED',
        currentStatus: 'SENT',
      }),
    });

    await expect(
      resolveAmbiguousNotificationManually(
        deps,
        'tenant-1',
        'store-1',
        'cart-1',
        'attempt-1',
        'notification-1',
        OPTIONS,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'NOTIFICATION_ALREADY_RESOLVED' });
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it('responde 404 si la notificación no pertenece al alcance', async () => {
    const deps = makeDeps({
      resolveAmbiguousNotification: vi.fn().mockResolvedValue({ status: 'NOT_FOUND' }),
    });

    await expect(
      resolveAmbiguousNotificationManually(
        deps,
        'tenant-1',
        'store-1',
        'cart-1',
        'attempt-1',
        'notification-1',
        OPTIONS,
      ),
    ).rejects.toMatchObject({ status: 404, code: 'NOTIFICATION_NOT_FOUND' });
  });

  it('responde 409 si el intento cambió durante la resolución', async () => {
    const deps = makeDeps({
      resolveAmbiguousNotification: vi.fn().mockResolvedValue({ status: 'CONFLICT' }),
    });

    await expect(
      resolveAmbiguousNotificationManually(
        deps,
        'tenant-1',
        'store-1',
        'cart-1',
        'attempt-1',
        'notification-1',
        OPTIONS,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'RECOVERY_RESOLUTION_CONFLICT' });
  });

  it('no resuelve si el carrito no pertenece al tenant o la tienda', async () => {
    const deps = makeDeps({ findCart: vi.fn().mockResolvedValue(null) });

    await expect(
      resolveAmbiguousNotificationManually(
        deps,
        'tenant-1',
        'store-1',
        'cart-ajeno',
        'attempt-1',
        'notification-1',
        OPTIONS,
      ),
    ).rejects.toMatchObject({ status: 404, code: 'CART_NOT_FOUND' });
    expect(deps.resolveAmbiguousNotification).not.toHaveBeenCalled();
  });
});

describe('serializeRecoveryAttempt', () => {
  it('convierte fechas a ISO y conserva solo trazabilidad operativa', () => {
    expect(serializeRecoveryAttempt(attemptRecord())).toEqual({
      id: 'attempt-1',
      status: 'PENDING',
      origin: 'MANUAL',
      result: 'PENDING_PROVIDER',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      notifications: [
        {
          id: 'notification-1',
          type: 'RECOVERY_EMAIL',
          status: 'PENDING',
          provider: 'none',
          errorCode: 'NO_PROVIDER',
          externalId: null,
          resolutionOutcome: null,
          resolutionReason: null,
          resolutionActorUserId: null,
          resolvedAt: null,
          createdAt: NOW.toISOString(),
        },
      ],
    });
  });
});

describe('autorización de recuperación', () => {
  function runRole(roles: readonly Role[], role: string) {
    const next = vi.fn();
    requireRole(...roles)(
      { tenant: { tenantId: 'tenant-1', role, tenantStatus: 'ACTIVE' } } as never,
      {} as never,
      next,
    );
    return next;
  }

  it('permite lectura a OWNER y ADMIN', () => {
    expect(runRole(ABANDONED_READ_ROLES, 'OWNER')).toHaveBeenCalledWith();
    expect(runRole(ABANDONED_READ_ROLES, 'ADMIN')).toHaveBeenCalledWith();
  });

  it('permite el intento manual solo a OWNER y ADMIN', () => {
    expect(runRole(['OWNER', 'ADMIN'], 'OWNER')).toHaveBeenCalledWith();
    expect(runRole(['OWNER', 'ADMIN'], 'ADMIN')).toHaveBeenCalledWith();
  });

  it('rechaza STAFF con 403 FORBIDDEN', () => {
    const write = vi.fn();
    const next = vi.fn((error?: unknown) => {
      if (!error) {
        write();
      }
    });
    requireRole('OWNER', 'ADMIN')(
      { tenant: { tenantId: 'tenant-1', role: 'STAFF', tenantStatus: 'ACTIVE' } } as never,
      {} as never,
      next,
    );
    const error = next.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(write).not.toHaveBeenCalled();
  });
});
