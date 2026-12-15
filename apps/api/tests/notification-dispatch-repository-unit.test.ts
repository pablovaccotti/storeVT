import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  NotificationDispatchPersistenceConflict,
  createNotificationDispatchRepository,
} from '../src/modules/abandoned/notification-dispatch-repository.js';
import type { RecoveryNotificationTarget } from '../src/modules/abandoned/notification-dispatch.js';
import type { EmailSendResult } from '../src/modules/notifications/email-port.js';

const TARGET: RecoveryNotificationTarget = {
  id: 'notification-1',
  tenantId: 'tenant-1',
  cartId: 'cart-1',
  attemptId: 'attempt-1',
  storeId: 'store-1',
};

const CONTACT = {
  name: 'Ana',
  email: 'ana@example.com',
  phone: '1100000000',
  recoveryOptIn: true,
};

interface TxMock {
  $executeRawUnsafe: Mock;
  $queryRaw: Mock;
  notificationLog: { updateMany: Mock };
  recoveryAttempt: { updateMany: Mock };
}

interface TxOptions {
  contact?: unknown;
  activeCheckout?: boolean;
  activeCheckoutCopies?: number;
  notificationStatus?: string;
  notificationProvider?: string | null;
  claimedAt?: Date | null;
  leaseExpiresAt?: Date | null;
  cartScopeMatch?: boolean;
}

function makeTx(options: TxOptions = {}): TxMock {
  const queryRaw = vi.fn(async (strings: TemplateStringsArray) => {
    const sql = strings.join('');
    if (sql.includes('FROM "carts"')) {
      return options.cartScopeMatch === false ? [] : [{ id: 'cart-1' }];
    }
    if (sql.includes('"claimedAt"')) {
      return [
        {
          status: options.notificationStatus ?? 'SENDING',
          claimedAt:
            options.claimedAt === undefined ? new Date(Date.now() - 1_000) : options.claimedAt,
          leaseExpiresAt:
            options.leaseExpiresAt === undefined
              ? new Date(Date.now() + 3_600_000)
              : options.leaseExpiresAt,
        },
      ];
    }
    if (sql.includes('"provider"')) {
      return [
        {
          id: 'notification-1',
          status: options.notificationStatus ?? 'SENDING',
          provider: options.notificationProvider ?? 'test',
        },
      ];
    }
    if (options.activeCheckout === false) {
      return [];
    }
    const copy = {
      id: 'checkout-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      cartId: 'cart-1',
      contactJson: options.contact ?? CONTACT,
    };
    return Array.from({ length: options.activeCheckoutCopies ?? 1 }, () => copy);
  });
  return {
    $executeRawUnsafe: vi.fn().mockResolvedValue(1),
    $queryRaw: queryRaw,
    notificationLog: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    recoveryAttempt: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
}

function makeRepository(tx: TxMock) {
  const db = {
    $transaction: vi.fn(async (callback: (client: TxMock) => unknown) => callback(tx)),
  };
  return createNotificationDispatchRepository(db as unknown as PrismaClient);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('claimWithConsent', () => {
  it('bloquea la sesión ACTIVE canónica y reclama PENDING -> SENDING con lease', async () => {
    const tx = makeTx();
    const repo = makeRepository(tx);
    const now = new Date('2026-12-04T12:00:00.000Z');

    await expect(repo.claimWithConsent(TARGET, now, 60_000)).resolves.toBe('GRANTED');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'notification-1',
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        type: 'RECOVERY_EMAIL',
        status: 'PENDING',
      },
      data: {
        status: 'SENDING',
        claimedAt: now,
        leaseExpiresAt: new Date(now.getTime() + 60_000),
        errorCode: null,
      },
    });
    const sql = (tx.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('');
    expect(sql).toContain('"status" = \'ACTIVE\'');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).not.toContain('updatedAt');
  });

  it('sin una sesión ACTIVE falla cerrado y deja BLOCKED/NO_CONSENT', async () => {
    const tx = makeTx({ activeCheckout: false });
    const repo = makeRepository(tx);

    await expect(repo.claimWithConsent(TARGET, new Date(), 60_000)).resolves.toBe('MISSING');

    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: expect.objectContaining({
        status: 'BLOCKED',
        errorCode: 'NO_CONSENT',
      }),
    });
  });

  it('con más de una sesión ACTIVE no autoriza ni escribe un estado inventado', async () => {
    const tx = makeTx({ activeCheckoutCopies: 2 });
    const repo = makeRepository(tx);

    await expect(repo.claimWithConsent(TARGET, new Date(), 60_000)).rejects.toMatchObject({
      status: 409,
      code: 'CHECKOUT_CONSENT_AMBIGUOUS',
    });
    expect(tx.notificationLog.updateMany).not.toHaveBeenCalled();
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('sin consentimiento deja BLOCKED/NO_CONSENT y no reclama', async () => {
    const tx = makeTx({ contact: { ...CONTACT, recoveryOptIn: false } });
    const repo = makeRepository(tx);

    await expect(repo.claimWithConsent(TARGET, new Date(), 60_000)).resolves.toBe('MISSING');

    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: expect.objectContaining({
        status: 'BLOCKED',
        errorCode: 'NO_CONSENT',
        leaseExpiresAt: null,
      }),
    });
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'attempt-1', status: 'PENDING' }),
      data: { status: 'BLOCKED', result: 'NO_CONSENT' },
    });
  });

  it('no reclama si otra conexión ganó la carrera', async () => {
    const tx = makeTx();
    tx.notificationLog.updateMany.mockResolvedValue({ count: 0 });
    const repo = makeRepository(tx);

    await expect(repo.claimWithConsent(TARGET, new Date(), 60_000)).resolves.toBe('SKIPPED');
  });
});

describe('runAuthorizedSend', () => {
  it('revalida consentimiento bajo el mismo lock y persiste SENT con el intento', async () => {
    const tx = makeTx();
    const repo = makeRepository(tx);
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-1',
    }));

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'SENT',
      provider: 'test',
      externalId: 'ext-1',
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'SENDING' }),
      data: expect.objectContaining({
        status: 'SENT',
        provider: 'test',
        externalId: 'ext-1',
        errorCode: null,
      }),
    });
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'attempt-1', status: 'PENDING' }),
      data: { status: 'SENT', result: 'SENT' },
    });
  });

  it('no invoca al proveedor si la revocación ganó el lock de autorización', async () => {
    const tx = makeTx({ contact: { ...CONTACT, recoveryOptIn: false } });
    const repo = makeRepository(tx);
    const send = vi.fn();

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'BLOCKED',
    });

    expect(send).not.toHaveBeenCalled();
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'SENDING' }),
      data: expect.objectContaining({
        status: 'BLOCKED',
        errorCode: 'NO_CONSENT',
      }),
    });
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: { status: 'BLOCKED', result: 'NO_CONSENT' },
    });
  });

  it('no invoca al proveedor si el claim venció o dejó de estar en SENDING', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('notification_logs')) {
        return [{ status: 'AMBIGUOUS', leaseExpiresAt: null }];
      }
      return [{ id: 'checkout-1', contactJson: CONTACT }];
    });
    const repo = makeRepository(tx);
    const send = vi.fn();

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'AUTHORIZATION_FAILED',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('no invoca al proveedor si SENDING no tiene claimedAt', async () => {
    const tx = makeTx({ claimedAt: null });
    const repo = makeRepository(tx);
    const send = vi.fn();

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'AUTHORIZATION_FAILED',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('un timeout se persiste AMBIGUOUS y el intento queda PENDING', async () => {
    const tx = makeTx();
    const repo = makeRepository(tx);
    const send = vi.fn(() => new Promise<EmailSendResult>(() => undefined));

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 5 })).resolves.toEqual({
      kind: 'AMBIGUOUS',
      provider: 'unknown',
      errorCode: 'TIMEOUT',
    });

    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'SENDING' }),
      data: expect.objectContaining({
        status: 'AMBIGUOUS',
        errorCode: 'TIMEOUT',
      }),
    });
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('una desconexión no tipada se persiste AMBIGUOUS con código NETWORK', async () => {
    const tx = makeTx();
    const repo = makeRepository(tx);
    const send = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('reset'), { code: 'ECONNRESET' }));

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'AMBIGUOUS',
      provider: 'unknown',
      errorCode: 'NETWORK',
    });
  });

  it('una confirmación con persistencia fallida no se presenta como SENT', async () => {
    const tx = makeTx();
    tx.recoveryAttempt.updateMany.mockResolvedValue({ count: 0 });
    const repo = makeRepository(tx);
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-1',
    }));

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'CONFIRMED_UNPERSISTED',
      provider: 'test',
      externalId: 'ext-1',
    });
  });

  it('un fallo antes de invocar al proveedor libera el claim a PENDING', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockRejectedValue(new Error('lock timeout'));
    const repo = makeRepository(tx);
    const send = vi.fn();

    await expect(repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'AUTHORIZATION_FAILED',
    });
    expect(send).not.toHaveBeenCalled();
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'SENDING' }),
      data: expect.objectContaining({
        status: 'PENDING',
        errorCode: 'AUTHORIZATION_FAILED',
      }),
    });
  });

  it('expone el conflicto de persistencia como error tipado', () => {
    expect(new NotificationDispatchPersistenceConflict().name).toBe(
      'NotificationDispatchPersistenceConflict',
    );
  });
});

describe('recuperación y reconciliación', () => {
  it('un claim vencido pasa a AMBIGUOUS y no a FAILED', async () => {
    const tx = makeTx();
    tx.notificationLog.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    const repo = makeRepository(tx);
    const now = new Date('2026-12-04T12:00:00.000Z');

    await expect(repo.recoverExpiredSending(TARGET, now)).resolves.toBe(true);

    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        type: 'RECOVERY_EMAIL',
        status: 'SENDING',
        leaseExpiresAt: { lte: now },
      }),
      data: expect.objectContaining({
        status: 'AMBIGUOUS',
        errorCode: 'SEND_LEASE_EXPIRED',
      }),
    });
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('un SENDING con lease o claim nulo se recupera como AMBIGUOUS', async () => {
    const tx = makeTx();
    tx.notificationLog.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const repo = makeRepository(tx);

    await expect(repo.recoverExpiredSending(TARGET, new Date())).resolves.toBe(true);

    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        type: 'RECOVERY_EMAIL',
        status: 'SENDING',
        OR: [{ claimedAt: null }, { leaseExpiresAt: null }],
      }),
      data: expect.objectContaining({
        status: 'AMBIGUOUS',
        errorCode: 'SEND_LEASE_MISSING',
        leaseExpiresAt: null,
      }),
    });
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('lee solo notificaciones AMBIGUOUS del alcance exacto', async () => {
    const findFirst = vi.fn().mockResolvedValue({ provider: 'test', externalId: 'ext-1' });
    const db = { notificationLog: { findFirst } };
    const repo = createNotificationDispatchRepository(db as unknown as PrismaClient);

    await expect(repo.readAmbiguous(TARGET)).resolves.toEqual({
      provider: 'test',
      externalId: 'ext-1',
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: 'notification-1',
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        type: 'RECOVERY_EMAIL',
        status: 'AMBIGUOUS',
      },
      select: { provider: true, externalId: true },
    });
  });

  it('solo resuelve AMBIGUOUS a SENT con confirmación y actualiza el intento', async () => {
    const tx = makeTx({ notificationStatus: 'AMBIGUOUS' });
    const repo = makeRepository(tx);

    await expect(
      repo.resolveAmbiguous(TARGET, {
        kind: 'SENT',
        provider: 'test',
        externalId: 'ext-2',
      }),
    ).resolves.toMatchObject({ status: 'RESOLVED', outcome: 'SENT' });

    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'AMBIGUOUS' }),
      data: expect.objectContaining({
        status: 'SENT',
        externalId: 'ext-2',
        resolutionOutcome: 'SENT',
        resolvedAt: expect.any(Date),
      }),
    });
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: { status: 'SENT', result: 'SENT' },
    });
  });

  it('una segunda resolución detecta que la notificación ya fue resuelta', async () => {
    const tx = makeTx({ notificationStatus: 'SENT' });
    const repo = makeRepository(tx);

    await expect(
      repo.resolveAmbiguous(TARGET, {
        kind: 'REJECTED',
        provider: 'test',
        errorCode: 'INVALID_RECIPIENT',
      }),
    ).resolves.toEqual({ status: 'ALREADY_RESOLVED', currentStatus: 'SENT' });

    expect(tx.notificationLog.updateMany).not.toHaveBeenCalled();
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('la resolución manual solo registra FAILED con actor, motivo y fecha', async () => {
    const tx = makeTx({ notificationStatus: 'AMBIGUOUS', notificationProvider: 'test' });
    const repo = makeRepository(tx);

    await expect(
      repo.resolveAmbiguousManually(
        TARGET,
        {
          actorUserId: 'user-1',
          reason: 'El proveedor confirmó que no aceptó el mensaje',
        },
        async () => {},
      ),
    ).resolves.toMatchObject({ status: 'RESOLVED', outcome: 'FAILED' });

    // Primero revalida el carrito por tenant/tienda y después bloquea la
    // notificación; el orden es carts -> notification_logs.
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    const cartSql = (tx.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('');
    expect(cartSql).toContain('FROM "carts"');
    expect(cartSql).toContain('FOR SHARE');
    expect(tx.$queryRaw.mock.calls[0]?.slice(1)).toEqual(['cart-1', 'tenant-1', 'store-1']);
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'AMBIGUOUS' }),
      data: expect.objectContaining({
        status: 'FAILED',
        errorCode: 'MANUAL_CONFIRMED_NOT_SENT',
        resolutionOutcome: 'FAILED',
        resolutionActorUserId: 'user-1',
        resolutionReason: 'El proveedor confirmó que no aceptó el mensaje',
        resolvedAt: expect.any(Date),
      }),
    });
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ status: 'PENDING' }),
      data: { status: 'FAILED', result: 'FAILED' },
    });
  });

  it('no escribe ni audita si el carrito no pertenece a la tienda dentro de la transacción', async () => {
    const tx = makeTx({ cartScopeMatch: false });
    const repo = makeRepository(tx);
    const audit = vi.fn(async () => {});

    await expect(
      repo.resolveAmbiguousManually(
        TARGET,
        {
          actorUserId: 'user-1',
          reason: 'El proveedor confirmó que no aceptó el mensaje',
        },
        audit,
      ),
    ).resolves.toEqual({ status: 'NOT_FOUND' });

    expect(tx.notificationLog.updateMany).not.toHaveBeenCalled();
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('sin storeId en el target falla cerrado sin consultar ni escribir', async () => {
    const tx = makeTx();
    const repo = makeRepository(tx);
    const audit = vi.fn(async () => {});

    await expect(
      repo.resolveAmbiguousManually(
        { ...TARGET, storeId: undefined },
        {
          actorUserId: 'user-1',
          reason: 'El proveedor confirmó que no aceptó el mensaje',
        },
        audit,
      ),
    ).resolves.toEqual({ status: 'NOT_FOUND' });

    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.notificationLog.updateMany).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
