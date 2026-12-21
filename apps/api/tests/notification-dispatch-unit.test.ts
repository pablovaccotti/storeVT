import { describe, expect, it, vi } from 'vitest';
import {
  dispatchRecoveryNotification,
  reconcileRecoveryNotification,
  reconcileWithEmailProvider,
  type NotificationDispatchDeps,
  type NotificationReconciliationInput,
  type RecoveryNotificationTarget,
} from '../src/modules/abandoned/notification-dispatch.js';
import type {
  AuthorizedSendOutcome,
  DispatchTransaction,
  PreparedDispatch,
} from '../src/modules/abandoned/notification-dispatch-repository.js';
import {
  createNotificationDispatchRepository,
  keepsRecoveryLink,
} from '../src/modules/abandoned/notification-dispatch-repository.js';
import type { PrismaClient } from '@prisma/client';
import type { EmailProvider, EmailSendResult } from '../src/modules/notifications/email-port.js';
import type { RecoveryEmailInput } from '../src/modules/notifications/port.js';
import { lockActiveCheckoutSession } from '../src/modules/storefront/checkout-session-lock.js';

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

  it('no invoca al proveedor si el carrito ya no está ABANDONED', async () => {
    const { deps, send } = makeDeps({
      claimWithConsent: vi.fn().mockResolvedValue('NOT_RECOVERABLE'),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'BLOCKED',
      reason: 'CART_NOT_ABANDONED',
    });

    expect(deps.runAuthorizedSend).not.toHaveBeenCalled();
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

  it('un token activo omitido no se presenta como envío ni cambia el resultado a SENT', async () => {
    const { deps } = makeDeps({
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'SKIPPED_ACTIVE_TOKEN',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'ACTIVE_TOKEN',
    });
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
      runAuthorizedSend: vi.fn().mockResolvedValue({
        kind: 'AUTHORIZATION_FAILED',
        stage: 'CLAIM',
      }),
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, EMAIL)).resolves.toEqual({
      status: 'AUTHORIZATION_FAILED',
      stage: 'CLAIM',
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

// ---------------------------------------------------------------------------
// B5.4c-R2.3: rama builder/prepare del despachador real y del repositorio real.
// Estas pruebas ejecutan el código de producción (no un sustituto del camino):
// el builder atraviesa `dispatchRecoveryNotification` y la invalidación del
// enlace atraviesa `createNotificationDispatchRepository`. El cliente Prisma y
// el lock de consentimiento se reemplazan por dobles: no se abre ninguna
// conexión y no se demuestra el rollback de PostgreSQL.
// ---------------------------------------------------------------------------

const TX = { id: 'tx-dispatch' } as unknown as DispatchTransaction;

function makeBuilderHarness(
  options: {
    claim?: 'GRANTED' | 'MISSING' | 'NOT_RECOVERABLE' | 'SKIPPED';
    outcome?: AuthorizedSendOutcome;
    failPrepare?: boolean;
  } = {},
) {
  const order: string[] = [];
  const seen: { tx: DispatchTransaction | null; tokenHash: string | null } = {
    tx: null,
    tokenHash: null,
  };
  const send = vi.fn(async (): Promise<EmailSendResult> => {
    order.push('send');
    return { status: 'SENT_CONFIRMED', provider: 'test', externalId: 'ext-1' };
  });
  const runAuthorizedSend = vi.fn(
    async (
      _target: RecoveryNotificationTarget,
      callback: (signal: AbortSignal) => Promise<EmailSendResult>,
      _options: { timeoutMs: number },
      prepare?: (tx: DispatchTransaction) => Promise<PreparedDispatch | void>,
    ): Promise<AuthorizedSendOutcome> => {
      order.push('authorize');
      if (prepare) {
        try {
          const prepared = await prepare(TX);
          seen.tx = TX;
          seen.tokenHash = prepared?.tokenHash ?? null;
        } catch {
          return { kind: 'AUTHORIZATION_FAILED', stage: 'PREPARATION' };
        }
      }
      await callback(new AbortController().signal);
      return options.outcome ?? { kind: 'SENT', provider: 'test', externalId: 'ext-1' };
    },
  );
  const deps: NotificationDispatchDeps = {
    ...makeDeps().deps,
    claimWithConsent: vi.fn(async () => {
      order.push('claim');
      return options.claim ?? 'GRANTED';
    }),
    runAuthorizedSend,
    send,
  };
  const build = vi.fn(async () => {
    order.push('build');
    if (options.failPrepare) {
      throw new Error('ABANDON_TOKEN_NOT_PERSISTED');
    }
    return { email: EMAIL, tokenHash: 'hash-token-1' };
  });
  return { deps, order, seen, send, build };
}

describe('dispatchRecoveryNotification con builder', () => {
  it('construye el mensaje después del claim y de la autorización, con la transacción del despacho', async () => {
    const { deps, order, seen, send, build } = makeBuilderHarness();

    await expect(dispatchRecoveryNotification(deps, TARGET, build)).resolves.toEqual({
      status: 'SENT',
      provider: 'test',
      externalId: 'ext-1',
    });

    expect(order).toEqual(['claim', 'authorize', 'build', 'send']);
    expect(seen.tx).toBe(TX);
    expect(seen.tokenHash).toBe('hash-token-1');
    expect(send).toHaveBeenCalledWith(TARGET, EMAIL, expect.anything());
  });

  it('un claim rechazado no construye el mensaje ni genera token', async () => {
    const { deps, build, send, seen } = makeBuilderHarness({ claim: 'SKIPPED' });

    await expect(dispatchRecoveryNotification(deps, TARGET, build)).resolves.toEqual({
      status: 'SKIPPED',
      reason: 'ALREADY_CLAIMED',
    });

    expect(build).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(seen.tx).toBeNull();
  });

  it('un carrito no abandonado no construye el mensaje ni genera token', async () => {
    const { deps, build, send, seen } = makeBuilderHarness({ claim: 'NOT_RECOVERABLE' });

    await expect(dispatchRecoveryNotification(deps, TARGET, build)).resolves.toEqual({
      status: 'BLOCKED',
      reason: 'CART_NOT_ABANDONED',
    });

    expect(build).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(seen.tx).toBeNull();
  });

  it('un error de preparación impide el envío y reporta la etapa', async () => {
    const { deps, build, send } = makeBuilderHarness({ failPrepare: true });

    await expect(dispatchRecoveryNotification(deps, TARGET, build)).resolves.toEqual({
      status: 'AUTHORIZATION_FAILED',
      stage: 'PREPARATION',
    });

    expect(build).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('conserva la clasificación ambigua cuando el envío no se puede confirmar', async () => {
    const { deps, build, send } = makeBuilderHarness({
      outcome: { kind: 'AMBIGUOUS', provider: 'test', errorCode: 'TIMEOUT' },
    });

    await expect(dispatchRecoveryNotification(deps, TARGET, build)).resolves.toEqual({
      status: 'AMBIGUOUS',
      errorCode: 'TIMEOUT',
    });

    expect(send).toHaveBeenCalledTimes(1);
  });
});

// El repositorio real abre una transacción interactiva; aquí se reemplaza por un
// doble que sólo ejecuta el callback, y el lock de consentimiento por una sesión
// vigente. Nada de esto toca PostgreSQL.
const consentLock = vi.hoisted(() => ({
  contactJson: {
    name: 'Ana Pérez',
    email: 'ana@mail.com',
    phone: '+5491123456789',
    recoveryOptIn: true,
  },
}));

vi.mock('../src/modules/storefront/checkout-session-lock.js', () => ({
  lockActiveCheckoutSession: vi.fn(async () => ({
    id: 'session-1',
    contactJson: consentLock.contactJson,
  })),
  findActiveCheckoutSession: vi.fn(async () => null),
}));

function makeRepositoryHarness(
  options: {
    leaseValid?: boolean;
    failPersist?: boolean;
    failDiscard?: boolean;
    cartStatus?: string;
    cartStatusSequence?: string[];
  } = {},
) {
  const grantedAt = new Date();
  const leaseExpiresAt = new Date(
    grantedAt.getTime() + (options.leaseValid === false ? -1_000 : 60_000),
  );
  let cartReads = 0;
  const tx = {
    $executeRawUnsafe: vi.fn(async () => undefined),
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) {
        return [];
      }
      if (sql.includes('FROM "carts"')) {
        const status = options.cartStatusSequence?.[cartReads] ?? options.cartStatus ?? 'ABANDONED';
        cartReads += 1;
        return [{ id: 'cart-1', status, storeId: 'store-1' }];
      }
      return [{ status: 'SENDING', claimedAt: grantedAt, leaseExpiresAt }];
    }),
    notificationLog: {
      updateMany: vi.fn(async () => {
        if (options.failPersist) {
          throw new Error('PERSIST_FAILED');
        }
        return { count: 1 };
      }),
    },
    recoveryAttempt: { updateMany: vi.fn(async () => ({ count: 1 })) },
    abandonToken: {
      updateMany: vi.fn(async () => {
        if (options.failDiscard) {
          throw new Error('DISCARD_FAILED');
        }
        return { count: 1 };
      }),
    },
  };
  const db = {
    $transaction: vi.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
  };
  const repo = createNotificationDispatchRepository(db as unknown as PrismaClient);
  return { repo, tx, db };
}

const OUTCOME_CASES: Array<{
  name: string;
  result: EmailSendResult;
  notificationStatus: string;
  discardsLink: boolean;
}> = [
  {
    name: 'SENT_CONFIRMED conserva el enlace emitido',
    result: { status: 'SENT_CONFIRMED', provider: 'test', externalId: 'ext-1' },
    notificationStatus: 'SENT',
    discardsLink: false,
  },
  {
    name: 'OUTCOME_UNKNOWN conserva el enlace: el correo pudo llegar',
    result: {
      status: 'OUTCOME_UNKNOWN',
      provider: 'test',
      error: { code: 'TIMEOUT', message: 'sin respuesta', retryable: true },
    },
    notificationStatus: 'AMBIGUOUS',
    discardsLink: false,
  },
  {
    name: 'REJECTED_CONFIRMED invalida el enlace para no bloquear el reintento',
    result: {
      status: 'REJECTED_CONFIRMED',
      provider: 'test',
      error: { code: 'INVALID_RECIPIENT', message: 'destinatario inválido', retryable: false },
    },
    notificationStatus: 'FAILED',
    discardsLink: true,
  },
  {
    name: 'NOT_CONFIGURED cierra BLOCKED/NO_PROVIDER e invalida el enlace: no hubo llamada externa',
    result: { status: 'NOT_CONFIGURED', provider: 'none' },
    notificationStatus: 'BLOCKED',
    discardsLink: true,
  },
  {
    name: 'SIMULATED invalida el enlace: no salió ningún correo real',
    result: { status: 'SIMULATED', provider: 'mock', externalId: null },
    notificationStatus: 'SIMULATED',
    discardsLink: true,
  },
];

describe('runAuthorizedSend: enlace emitido según el resultado', () => {
  it.each(OUTCOME_CASES)('$name', async ({ result, notificationStatus, discardsLink }) => {
    const { repo, tx } = makeRepositoryHarness();

    const outcome = await repo.runAuthorizedSend(
      TARGET,
      async () => result,
      { timeoutMs: 1_000 },
      async () => ({ tokenHash: 'hash-token-1' }),
    );

    expect(outcome.kind).toBe(toAuthorized(result).kind);
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: notificationStatus }),
      }),
    );
    if (result.status === 'NOT_CONFIGURED') {
      expect(tx.notificationLog.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'BLOCKED',
            errorCode: 'NO_PROVIDER',
            claimedAt: null,
            leaseExpiresAt: null,
          }),
        }),
      );
    }
    if (result.status === 'SIMULATED' || result.status === 'NOT_CONFIGURED') {
      // Una simulación o un proveedor sin configurar no es un envío: el intento
      // no queda PENDING para siempre ni se presenta como SENT.
      expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'FAILED', result: 'FAILED' }),
        }),
      );
    }
    if (discardsLink) {
      expect(tx.abandonToken.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.abandonToken.updateMany).toHaveBeenCalledWith({
        where: { tokenHash: 'hash-token-1', cartId: 'cart-1', tenantId: 'tenant-1', used: false },
        data: { used: true },
      });
    } else {
      expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
    }
  });

  it('si el carrito cambió tras preparar el enlace, bloquea, descarta el token y no envía', async () => {
    const { repo, tx } = makeRepositoryHarness({
      cartStatusSequence: ['ABANDONED', 'ACTIVE'],
    });
    const send = vi.fn(async (): Promise<EmailSendResult> => {
      throw new Error('no debería invocarse');
    });
    const prepare = vi.fn(async () => ({ tokenHash: 'hash-token-1' }));

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, prepare);

    expect(outcome).toEqual({ kind: 'BLOCKED', reason: 'CART_NOT_ABANDONED' });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'SENDING' }),
        data: expect.objectContaining({
          status: 'BLOCKED',
          provider: 'none',
          errorCode: 'CART_NOT_ABANDONED',
          claimedAt: null,
          leaseExpiresAt: null,
        }),
      }),
    );
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'FAILED', result: 'FAILED' },
      }),
    );
    expect(tx.abandonToken.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.abandonToken.updateMany).toHaveBeenCalledWith({
      where: { tokenHash: 'hash-token-1', cartId: 'cart-1', tenantId: 'tenant-1', used: false },
      data: { used: true },
    });
  });

  it('un fallo de preparación libera el claim, no envía y reporta la etapa', async () => {
    const { repo, tx, db } = makeRepositoryHarness();
    const send = vi.fn(async (): Promise<EmailSendResult> => {
      throw new Error('no debería invocarse');
    });

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, async () => {
      throw new Error('ABANDON_TOKEN_NOT_PERSISTED');
    });

    expect(outcome).toEqual({ kind: 'AUTHORIZATION_FAILED', stage: 'PREPARATION' });
    expect(send).not.toHaveBeenCalled();
    expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
    // Fase 2 + liberación del claim.
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.notificationLog.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PENDING', errorCode: 'AUTHORIZATION_FAILED' }),
      }),
    );
  });

  it('un lease vencido no construye el mensaje ni envía', async () => {
    const { repo, tx } = makeRepositoryHarness({ leaseValid: false });
    const send = vi.fn(async (): Promise<EmailSendResult> => {
      throw new Error('no debería invocarse');
    });
    const prepare = vi.fn(async () => ({ tokenHash: 'hash-token-1' }));

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, prepare);

    expect(outcome).toEqual({ kind: 'AUTHORIZATION_FAILED', stage: 'CLAIM' });
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
  });

  it('sin builder mantiene el contrato de tres argumentos y no intenta descartar enlaces', async () => {
    const { repo, tx, db } = makeRepositoryHarness();
    const outcome = await repo.runAuthorizedSend(
      TARGET,
      async () => ({ status: 'SENT_CONFIRMED', provider: 'test', externalId: 'ext-1' }),
      { timeoutMs: 1_000 },
    );

    expect(outcome.kind).toBe('SENT');
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
  });

  it('si falla la persistencia tras un envío confirmado informa CONFIRMED_UNPERSISTED sin reintentar', async () => {
    const { repo, tx, db } = makeRepositoryHarness({ failPersist: true });
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-1',
    }));

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, async () => ({
      tokenHash: 'hash-token-1',
    }));

    expect(outcome).toEqual({
      kind: 'CONFIRMED_UNPERSISTED',
      provider: 'test',
      externalId: 'ext-1',
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
  });

  it('si falla el descarte informa PERSISTENCE_FAILED y no libera el claim a PENDING', async () => {
    const { repo, tx, db } = makeRepositoryHarness({ failDiscard: true });
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'REJECTED_CONFIRMED',
      provider: 'test',
      error: { code: 'INVALID_RECIPIENT', message: 'destinatario inválido', retryable: false },
    }));

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, async () => ({
      tokenHash: 'hash-token-1',
    }));

    expect(outcome).toEqual({ kind: 'PERSISTENCE_FAILED', errorCode: 'INVALID_RECIPIENT' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.notificationLog.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.notificationLog.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PENDING' }) }),
    );
  });

  it('sólo conserva el enlace cuando el correo pudo llegar al cliente', () => {
    expect(keepsRecoveryLink('SENT_CONFIRMED')).toBe(true);
    expect(keepsRecoveryLink('OUTCOME_UNKNOWN')).toBe(true);
    expect(keepsRecoveryLink('REJECTED_CONFIRMED')).toBe(false);
    expect(keepsRecoveryLink('NOT_CONFIGURED')).toBe(false);
    expect(keepsRecoveryLink('SIMULATED')).toBe(false);
  });

  it('la rama BLOCKED por consentimiento revocado limpia claimedAt y lease sin enviar', async () => {
    const { repo, tx } = makeRepositoryHarness();
    vi.mocked(lockActiveCheckoutSession).mockResolvedValueOnce(null);
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-1',
    }));
    const prepare = vi.fn(async () => ({ tokenHash: 'hash-token-1' }));

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, prepare);

    expect(outcome).toEqual({ kind: 'BLOCKED' });
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'BLOCKED',
          claimedAt: null,
          leaseExpiresAt: null,
        }),
      }),
    );
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'BLOCKED', result: 'NO_CONSENT' }),
      }),
    );
  });

  it('la rama BLOCKED por carrito no abandonado no envía ni prepara el enlace', async () => {
    const { repo, tx } = makeRepositoryHarness({ cartStatus: 'ACTIVE' });
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-1',
    }));
    const prepare = vi.fn(async () => ({ tokenHash: 'hash-token-1' }));

    const outcome = await repo.runAuthorizedSend(TARGET, send, { timeoutMs: 1_000 }, prepare);

    expect(outcome).toEqual({ kind: 'BLOCKED', reason: 'CART_NOT_ABANDONED' });
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(tx.notificationLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'BLOCKED',
          errorCode: 'CART_NOT_ABANDONED',
          claimedAt: null,
          leaseExpiresAt: null,
        }),
      }),
    );
    expect(tx.recoveryAttempt.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'FAILED', result: 'FAILED' },
      }),
    );
  });
});

describe('claimWithConsent: idempotencia por carrito (B5.4c-R2.5)', () => {
  interface ActiveDispatch {
    id: string;
    tenantId: string;
    cartId: string;
    lease: Date | null;
  }

  function makeClaimHarness(initial: ActiveDispatch[] = []) {
    const active: ActiveDispatch[] = [...initial];
    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join('');
        if (sql.includes('pg_advisory_xact_lock')) {
          return [];
        }
        return [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
      }),
      notificationLog: {
        count: vi.fn(
          async (args: {
            where: {
              tenantId: string;
              cartId: string;
              NOT: { id: string };
              OR: Array<{ leaseExpiresAt: null | { gt: Date } }>;
            };
          }) => {
            const { tenantId, cartId, NOT, OR } = args.where;
            const gt = OR.find(
              (entry): entry is { leaseExpiresAt: { gt: Date } } =>
                entry.leaseExpiresAt !== null && typeof entry.leaseExpiresAt === 'object',
            )?.leaseExpiresAt.gt;
            if (!gt) {
              throw new Error('la consulta debe acotar el lease vigente');
            }
            return active.filter(
              (row) =>
                row.id !== NOT.id &&
                row.tenantId === tenantId &&
                row.cartId === cartId &&
                (row.lease === null || row.lease > gt),
            ).length;
          },
        ),
        updateMany: vi.fn(
          async (args: {
            where: { id: string; tenantId: string; cartId: string; status: string };
            data: { leaseExpiresAt: Date };
          }) => {
            if (args.where.status !== 'PENDING') {
              return { count: 0 };
            }
            active.push({
              id: args.where.id,
              tenantId: args.where.tenantId,
              cartId: args.where.cartId,
              lease: args.data.leaseExpiresAt,
            });
            return { count: 1 };
          },
        ),
      },
      recoveryAttempt: { updateMany: vi.fn(async () => ({ count: 1 })) },
    };
    const db = {
      $transaction: vi.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const repo = createNotificationDispatchRepository(db as unknown as PrismaClient);
    return { repo, tx, active };
  }

  it('no reclama una segunda notificación del mismo carrito mientras otra sigue SENDING con lease vigente', async () => {
    const { repo, tx } = makeClaimHarness();
    const second: RecoveryNotificationTarget = {
      id: 'notification-2',
      tenantId: 'tenant-1',
      cartId: 'cart-1',
      attemptId: 'attempt-2',
      storeId: 'store-1',
    };
    const now = new Date('2026-12-16T12:00:00.000Z');

    expect(await repo.claimWithConsent(TARGET, now, 60_000)).toBe('GRANTED');
    expect(await repo.claimWithConsent(second, now, 60_000)).toBe('SKIPPED');

    // Sólo la primera notificación pasó a SENDING; la segunda ni se tocó.
    expect(tx.notificationLog.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.notificationLog.count).toHaveBeenLastCalledWith({
      where: {
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        type: 'RECOVERY_EMAIL',
        status: 'SENDING',
        NOT: { id: 'notification-2' },
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { gt: now } }],
      },
    });
    // Un rechazo por carrito ocupado no marca BLOCKED al intento.
    expect(tx.recoveryAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('permite reclamar cuando el lease del otro intento del mismo carrito ya venció', async () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    const { repo, tx } = makeClaimHarness([
      {
        id: 'notification-0',
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        lease: new Date(now.getTime() - 1_000),
      },
    ]);

    expect(await repo.claimWithConsent(TARGET, now, 60_000)).toBe('GRANTED');
    expect(tx.notificationLog.updateMany).toHaveBeenCalledTimes(1);
  });

  it('aísla carritos y tenants: una notificación activa ajena no bloquea el claim', async () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    const { repo } = makeClaimHarness([
      {
        id: 'notification-0',
        tenantId: 'tenant-1',
        cartId: 'cart-2',
        lease: new Date(now.getTime() + 60_000),
      },
      {
        id: 'notification-9',
        tenantId: 'tenant-2',
        cartId: 'cart-1',
        lease: new Date(now.getTime() + 60_000),
      },
    ]);

    expect(await repo.claimWithConsent(TARGET, now, 60_000)).toBe('GRANTED');
  });
});

describe('recoverExpiredSending (B5.4c-R2.4)', () => {
  it('reclasifica a AMBIGUOUS sólo filas SENDING con lease ausente o vencido, sin tocar el intento', async () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    const updateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const attemptUpdate = vi.fn(async () => ({ count: 1 }));
    const tx = {
      notificationLog: { updateMany },
      recoveryAttempt: { updateMany: attemptUpdate },
    };
    const db = {
      $transaction: vi.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const repo = createNotificationDispatchRepository(db as unknown as PrismaClient);

    const changed = await repo.recoverExpiredSending(TARGET, now);

    expect(changed).toBe(true);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.calls[0][0]).toMatchObject({
      where: {
        id: 'notification-1',
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        type: 'RECOVERY_EMAIL',
        status: 'SENDING',
        OR: [{ claimedAt: null }, { leaseExpiresAt: null }],
      },
      data: {
        status: 'AMBIGUOUS',
        errorCode: 'SEND_LEASE_MISSING',
        leaseExpiresAt: null,
      },
    });
    expect(updateMany.mock.calls[1][0]).toMatchObject({
      where: {
        id: 'notification-1',
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        type: 'RECOVERY_EMAIL',
        status: 'SENDING',
        leaseExpiresAt: { lte: now },
      },
      data: {
        status: 'AMBIGUOUS',
        errorCode: 'SEND_LEASE_EXPIRED',
        leaseExpiresAt: null,
      },
    });
    expect(attemptUpdate).not.toHaveBeenCalled();
  });

  it('devuelve false cuando ninguna fila cambió (otra instancia ya la recuperó)', async () => {
    const tx = {
      notificationLog: {
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    };
    const db = {
      $transaction: vi.fn(async (callback: (client: unknown) => Promise<unknown>) => callback(tx)),
    };
    const repo = createNotificationDispatchRepository(db as unknown as PrismaClient);

    expect(await repo.recoverExpiredSending(TARGET, new Date())).toBe(false);
  });
});
