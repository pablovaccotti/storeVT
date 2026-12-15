import { describe, expect, it, vi } from 'vitest';
import {
  dispatchRecoveryNotification,
  reconcileRecoveryNotification,
  reconcileWithEmailProvider,
  type NotificationDispatchDeps,
  type NotificationReconciliationInput,
  type RecoveryNotificationTarget,
} from '../src/modules/abandoned/notification-dispatch.js';
import type { AuthorizedSendOutcome } from '../src/modules/abandoned/notification-dispatch-repository.js';
import type { EmailProvider, EmailSendResult } from '../src/modules/notifications/email-port.js';
import type { RecoveryEmailInput } from '../src/modules/notifications/port.js';

const TARGET: RecoveryNotificationTarget = {
  id: 'notification-1',
  tenantId: 'tenant-1',
  cartId: 'cart-1',
  attemptId: 'attempt-1',
  storeId: 'store-1',
};

const EMAIL: RecoveryEmailInput = {
  to: 'comprador@example.com',
  storeName: 'Tienda',
  recoveryUrl: 'https://tienda.example/recuperar#token-secreto-64',
  cartId: 'cart-1',
  tenantId: 'tenant-1',
  expiresAt: new Date('2026-12-02T12:00:00.000Z'),
};

function toAuthorized(result: EmailSendResult): AuthorizedSendOutcome {
  switch (result.status) {
    case 'SENT_CONFIRMED':
      return { kind: 'SENT', provider: result.provider, externalId: result.externalId };
    case 'SIMULATED':
      return { kind: 'SIMULATED', provider: result.provider };
    case 'REJECTED_CONFIRMED':
      return { kind: 'REJECTED', provider: result.provider, errorCode: result.error.code };
    case 'OUTCOME_UNKNOWN':
      return { kind: 'AMBIGUOUS', provider: result.provider, errorCode: result.error.code };
    case 'NOT_CONFIGURED':
      return { kind: 'NOT_CONFIGURED', provider: result.provider };
  }
}

function makeDeps(overrides: Partial<NotificationDispatchDeps> = {}) {
  const send = vi.fn(async (): Promise<EmailSendResult> => ({
    status: 'SENT_CONFIRMED',
    provider: 'test',
    externalId: 'ext-1',
  }));
  const deps: NotificationDispatchDeps = {
    claimWithConsent: vi.fn().mockResolvedValue('GRANTED'),
    runAuthorizedSend: vi.fn(
      async (
        _target: RecoveryNotificationTarget,
        callback: (signal: AbortSignal) => Promise<EmailSendResult>,
      ): Promise<AuthorizedSendOutcome> =>
        toAuthorized(await callback(new AbortController().signal)),
    ),
    send,
    readAmbiguous: vi.fn().mockResolvedValue(null),
    reconcile: vi.fn().mockResolvedValue({ status: 'OUTCOME_UNKNOWN' }),
    resolveAmbiguous: vi
      .fn()
      .mockResolvedValue({ status: 'RESOLVED', outcome: 'SENT', resolvedAt: new Date() }),
    ...overrides,
  };
  return { deps, send };
}

describe('dispatchRecoveryNotification', () => {
  it('no invoca al proveedor si el consentimiento ya estaba revocado antes del claim', async () => {
    const { deps, send } = makeDeps({
      claimWithConsent: vi.fn().mockResolvedValue('MISSING'),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'BLOCKED',
      reason: 'NO_CONSENT',
    });

    expect(deps.runAuthorizedSend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('no invoca al proveedor si la revocación gana el bloqueo entre claim y autorización', async () => {
    const { deps, send } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({ kind: 'BLOCKED' }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'BLOCKED',
      reason: 'NO_CONSENT',
    });

    expect(send).not.toHaveBeenCalled();
  });

  it('no envía si otro despachador ya reclamó la notificación', async () => {
    const { deps, send } = makeDeps({
      claimWithConsent: vi.fn().mockResolvedValue('SKIPPED'),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'ALREADY_CLAIMED',
    });

    expect(deps.runAuthorizedSend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('una confirmación externa con persistencia exitosa devuelve SENT', async () => {
    const { deps, send } = makeDeps();

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'SENT',
      provider: 'test',
      externalId: 'ext-1',
    });

    expect(deps.claimWithConsent).toHaveBeenCalledWith(
      TARGET,
      expect.any(Date),
      expect.any(Number),
    );
    expect(send).toHaveBeenCalledWith(TARGET, EMAIL, expect.any(AbortSignal));
    expect(deps.runAuthorizedSend).toHaveBeenCalledWith(TARGET, expect.any(Function), {
      timeoutMs: expect.any(Number),
    });
  });

  it('no presenta SENT si el proveedor confirmó pero la transacción no persistió', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'CONFIRMED_UNPERSISTED',
        provider: 'test',
        externalId: 'ext-1',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'CONFIRMED_UNPERSISTED',
      provider: 'test',
      externalId: 'ext-1',
    });
  });

  it('un rechazo definitivo se registra como REJECTED sin afirmar envío', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'REJECTED',
        provider: 'test',
        errorCode: 'INVALID_RECIPIENT',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'REJECTED',
      errorCode: 'INVALID_RECIPIENT',
    });
  });

  it('un timeout del proveedor se clasifica AMBIGUOUS y no SENT', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'AMBIGUOUS',
        provider: 'test',
        errorCode: 'TIMEOUT',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'AMBIGUOUS',
      errorCode: 'TIMEOUT',
    });
  });

  it('una desconexión del proveedor se clasifica AMBIGUOUS', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'AMBIGUOUS',
        provider: 'test',
        errorCode: 'NETWORK',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'AMBIGUOUS',
      errorCode: 'NETWORK',
    });
  });

  it('un resultado AMBIGUOUS no se reintenta automáticamente', async () => {
    const claimWithConsent = vi
      .fn()
      .mockResolvedValueOnce('GRANTED')
      .mockResolvedValueOnce('SKIPPED');
    const runAuthorizedSend = vi.fn(
      async (
        _target: RecoveryNotificationTarget,
        callback: (signal: AbortSignal) => Promise<EmailSendResult>,
      ): Promise<AuthorizedSendOutcome> => {
        await callback(new AbortController().signal);
        return { kind: 'AMBIGUOUS', provider: 'test', errorCode: 'TIMEOUT' };
      },
    );
    const { deps, send } = makeDeps({ claimWithConsent, runAuthorizedSend });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'AMBIGUOUS',
      errorCode: 'TIMEOUT',
    });
    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'ALREADY_CLAIMED',
    });

    expect(runAuthorizedSend).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sin proveedor devuelve NOT_CONFIGURED sin falso éxito', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'NOT_CONFIGURED',
        provider: 'none',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'NOT_CONFIGURED',
      provider: 'none',
    });
  });

  it('un fallo de la fase de autorización no se presenta como envío', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({ kind: 'AUTHORIZATION_FAILED' }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'AUTHORIZATION_FAILED',
    });
  });

  it('propaga el alcance tenant/carrito/intento en todas las llamadas', async () => {
    const other: RecoveryNotificationTarget = {
      id: 'notification-9',
      tenantId: 'tenant-9',
      cartId: 'cart-9',
      attemptId: 'attempt-9',
      storeId: 'store-9',
    };
    const { deps, send } = makeDeps();

    await dispatchRecoveryNotification(deps, other, {
      ...EMAIL,
      tenantId: 'tenant-9',
      cartId: 'cart-9',
    });

    expect(deps.claimWithConsent).toHaveBeenCalledWith(other, expect.any(Date), expect.any(Number));
    expect(send).toHaveBeenCalledWith(
      other,
      expect.objectContaining({ tenantId: 'tenant-9', cartId: 'cart-9' }),
      expect.any(AbortSignal),
    );
  });
});

describe('reconcileRecoveryNotification', () => {
  it('no hace nada si la notificación no está AMBIGUOUS', async () => {
    const { deps } = makeDeps();

    await expect(reconcileRecoveryNotification(deps, TARGET)).resolves.toEqual({
      status: 'NOT_AMBIGUOUS',
    });
    expect(deps.reconcile).not.toHaveBeenCalled();
  });

  it('permanece AMBIGUOUS si el proveedor no puede confirmar el resultado', async () => {
    const { deps } = makeDeps({
      readAmbiguous: vi.fn().mockResolvedValue({ provider: 'test', externalId: null }),
      reconcile: vi.fn().mockResolvedValue({ status: 'OUTCOME_UNKNOWN' }),
    });

    await expect(reconcileRecoveryNotification(deps, TARGET)).resolves.toEqual({
      status: 'STILL_AMBIGUOUS',
    });
    expect(deps.resolveAmbiguous).not.toHaveBeenCalled();
  });

  it('resuelve a SENT solo con confirmación explícita del proveedor', async () => {
    const { deps } = makeDeps({
      readAmbiguous: vi.fn().mockResolvedValue({ provider: 'test', externalId: 'ext-1' }),
      reconcile: vi.fn().mockResolvedValue({ status: 'SENT_CONFIRMED', externalId: 'ext-2' }),
    });

    await expect(reconcileRecoveryNotification(deps, TARGET)).resolves.toEqual({
      status: 'SENT',
    });
    expect(deps.resolveAmbiguous).toHaveBeenCalledWith(TARGET, {
      kind: 'SENT',
      provider: 'test',
      externalId: 'ext-2',
    });
  });

  it('resuelve a REJECTED solo con rechazo explícito del proveedor', async () => {
    const { deps } = makeDeps({
      readAmbiguous: vi.fn().mockResolvedValue({ provider: 'test', externalId: null }),
      reconcile: vi.fn().mockResolvedValue({
        status: 'REJECTED_CONFIRMED',
        error: {
          code: 'INVALID_RECIPIENT',
          message: 'El destinatario no es válido',
          retryable: false,
        },
      }),
      resolveAmbiguous: vi
        .fn()
        .mockResolvedValue({ status: 'RESOLVED', outcome: 'FAILED', resolvedAt: new Date() }),
    });

    await expect(reconcileRecoveryNotification(deps, TARGET)).resolves.toEqual({
      status: 'REJECTED',
    });
    expect(deps.resolveAmbiguous).toHaveBeenCalledWith(TARGET, {
      kind: 'REJECTED',
      provider: 'test',
      errorCode: 'INVALID_RECIPIENT',
    });
  });

  it('si otra conexión ya resolvió la misma notificación, no la sobrescribe', async () => {
    const { deps } = makeDeps({
      readAmbiguous: vi.fn().mockResolvedValue({ provider: 'test', externalId: null }),
      reconcile: vi.fn().mockResolvedValue({ status: 'SENT_CONFIRMED', externalId: 'ext-1' }),
      resolveAmbiguous: vi.fn().mockResolvedValue({
        status: 'ALREADY_RESOLVED',
        currentStatus: 'FAILED',
      }),
    });

    await expect(reconcileRecoveryNotification(deps, TARGET)).resolves.toEqual({
      status: 'ALREADY_RESOLVED',
    });
  });

  it('si la consulta de reconciliación falla, conserva AMBIGUOUS', async () => {
    const { deps } = makeDeps({
      readAmbiguous: vi.fn().mockResolvedValue({ provider: 'test', externalId: null }),
      reconcile: vi.fn().mockRejectedValue(new Error('timeout de consulta')),
    });

    await expect(reconcileRecoveryNotification(deps, TARGET)).resolves.toEqual({
      status: 'STILL_AMBIGUOUS',
    });
  });
});

describe('reconcileWithEmailProvider', () => {
  const INPUT: NotificationReconciliationInput = {
    provider: 'test',
    idempotencyKey: 'recovery-email:notification-1',
    externalId: 'ext-1',
  };

  function providerWith(
    capabilities: EmailProvider['capabilities'],
    reconcile?: EmailProvider['reconcile'],
  ): EmailProvider {
    return {
      name: 'test',
      capabilities,
      send: async () => ({ status: 'NOT_CONFIGURED', provider: 'test' }),
      ...(reconcile ? { reconcile } : {}),
    };
  }

  it('sin capacidad declarada no consulta y conserva el resultado desconocido', async () => {
    const reconcile = vi.fn();
    const provider = providerWith(
      { idempotency: false, reconciliation: false, webhooks: false },
      reconcile,
    );

    await expect(reconcileWithEmailProvider(provider, INPUT)).resolves.toEqual({
      status: 'OUTCOME_UNKNOWN',
    });
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('con capacidad declarada pero sin método tampoco consulta', async () => {
    const provider = providerWith({ idempotency: false, reconciliation: true, webhooks: false });

    await expect(reconcileWithEmailProvider(provider, INPUT)).resolves.toEqual({
      status: 'OUTCOME_UNKNOWN',
    });
  });

  it('no consulta a un proveedor distinto al que originó la notificación', async () => {
    const reconcile = vi.fn();
    const provider = providerWith(
      { idempotency: false, reconciliation: true, webhooks: false },
      reconcile,
    );

    await expect(
      reconcileWithEmailProvider(provider, { ...INPUT, provider: 'otro' }),
    ).resolves.toEqual({ status: 'OUTCOME_UNKNOWN' });
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('consulta con la misma clave y externalId y devuelve la confirmación', async () => {
    const reconcile = vi.fn().mockResolvedValue({
      status: 'SENT_CONFIRMED',
      externalId: 'ext-2',
    });
    const provider = providerWith(
      { idempotency: true, reconciliation: true, webhooks: false },
      reconcile,
    );

    await expect(reconcileWithEmailProvider(provider, INPUT)).resolves.toEqual({
      status: 'SENT_CONFIRMED',
      externalId: 'ext-2',
    });
    expect(reconcile).toHaveBeenCalledWith({
      idempotencyKey: 'recovery-email:notification-1',
      externalId: 'ext-1',
    });
  });
});
