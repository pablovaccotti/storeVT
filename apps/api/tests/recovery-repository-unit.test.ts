import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { createRecoveryRepository } from '../src/modules/abandoned/recovery-repository.js';
import type { CreateRecoveryAttemptRecordInput } from '../src/modules/abandoned/recovery.js';

// Tests unitarios (sin PostgreSQL) de la transacción que resuelve el
// consentimiento y crea intento + notificación. La garantía de integridad
// compuesta y el rollback real se verifican con la migración aplicada en un
// entorno autorizado; acá se comprueba que el repositorio usa una única
// transacción y que un fallo de la notificación no se oculta.

const NOW = new Date('2026-12-02T12:00:00.000Z');

const CONSENT_CONTACT = {
  name: 'Ana Gómez',
  email: 'ana@example.test',
  phone: '1100000000',
  recoveryOptIn: true,
};

const INPUT: CreateRecoveryAttemptRecordInput = {
  tenantId: 'tenant-1',
  storeId: 'store-1',
  cartId: 'cart-1',
  actorUserId: 'user-1',
  origin: 'MANUAL',
};

function attemptRecord() {
  return {
    id: 'attempt-1',
    status: 'PENDING' as const,
    origin: 'MANUAL' as const,
    result: 'PENDING_PROVIDER' as const,
    createdAt: NOW,
    updatedAt: NOW,
    notifications: [
      {
        id: 'notification-1',
        type: 'RECOVERY_EMAIL' as const,
        status: 'PENDING' as const,
        provider: 'none',
        errorCode: 'NO_PROVIDER',
        externalId: null,
        resolutionOutcome: null,
        resolutionReason: null,
        resolutionActorUserId: null,
        resolvedAt: null,
        createdAt: NOW,
      },
    ],
  };
}

interface Tx {
  $queryRaw: Mock;
  cart: { findFirst: Mock };
  recoveryAttempt: { count: Mock; create: Mock; findUniqueOrThrow: Mock };
  notificationLog: { create: Mock };
}

type ResolutionFailurePoint = 'notification' | 'attempt' | 'audit';

interface ResolutionState {
  notificationStatus: string;
  attemptStatus: string;
  notificationUpdates: number;
  attemptUpdates: number;
  auditEvents: unknown[];
}

interface ResolutionTx {
  $queryRaw: Mock;
  notificationLog: { updateMany: Mock };
  recoveryAttempt: { updateMany: Mock };
  auditLog: { create: Mock };
}

let tx: Tx;
let db: { $transaction: Mock; checkoutSession: { findMany: Mock } };
let cartLockRows: Array<{ id: string; status: string; storeId: string }>;
let checkoutRows: unknown[];

beforeEach(() => {
  cartLockRows = [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
  checkoutRows = [
    {
      id: 'checkout-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      cartId: 'cart-1',
      contactJson: CONSENT_CONTACT,
    },
  ];
  tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) {
        return [];
      }
      if (sql.includes('FROM "carts"')) {
        return cartLockRows;
      }
      return checkoutRows;
    }),
    cart: { findFirst: vi.fn().mockResolvedValue({ id: 'cart-1' }) },
    recoveryAttempt: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    notificationLog: { create: vi.fn() },
  };
  db = {
    $transaction: vi.fn(async (callback: (client: Tx) => unknown) => callback(tx)),
    checkoutSession: { findMany: vi.fn() },
  };
  tx.recoveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });
  tx.recoveryAttempt.findUniqueOrThrow.mockResolvedValue(attemptRecord());
  tx.notificationLog.create.mockResolvedValue({});
});

function repository() {
  return createRecoveryRepository(db as unknown as PrismaClient);
}

function manualResolutionHarness(failAt?: ResolutionFailurePoint) {
  let state: ResolutionState = {
    notificationStatus: 'AMBIGUOUS',
    attemptStatus: 'PENDING',
    notificationUpdates: 0,
    attemptUpdates: 0,
    auditEvents: [],
  };
  const transactionClients: ResolutionTx[] = [];
  let transactionTail = Promise.resolve();
  const testDb = {
    cart: {
      findFirst: vi.fn().mockResolvedValue({ id: 'cart-1', status: 'ABANDONED' }),
    },
    $transaction: vi.fn(async (callback: (client: ResolutionTx) => Promise<unknown>) => {
      const previous = transactionTail;
      let release!: () => void;
      transactionTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;

      const draft: ResolutionState = { ...state, auditEvents: [...state.auditEvents] };
      const client: ResolutionTx = {
        $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
          const sql = strings.join('');
          if (sql.includes('FROM "carts"')) {
            return [{ id: 'cart-1' }];
          }
          return [
            {
              id: 'notification-1',
              status: draft.notificationStatus,
              provider: 'test',
            },
          ];
        }),
        notificationLog: {
          updateMany: vi.fn(async () => {
            if (failAt === 'notification') {
              throw new Error('notification update failed');
            }
            draft.notificationStatus = 'FAILED';
            draft.notificationUpdates += 1;
            return { count: 1 };
          }),
        },
        recoveryAttempt: {
          updateMany: vi.fn(async () => {
            if (failAt === 'attempt') {
              throw new Error('attempt update failed');
            }
            draft.attemptStatus = 'FAILED';
            draft.attemptUpdates += 1;
            return { count: 1 };
          }),
        },
        auditLog: {
          create: vi.fn(async ({ data }: { data: unknown }) => {
            if (failAt === 'audit') {
              throw new Error('audit insert failed');
            }
            draft.auditEvents.push(data);
          }),
        },
      };
      transactionClients.push(client);

      try {
        const result = await callback(client);
        state = draft;
        return result;
      } finally {
        release();
      }
    }),
  };

  return {
    repo: createRecoveryRepository(testDb as unknown as PrismaClient),
    getState: () => state,
    transactionClients,
    transaction: testDb.$transaction,
  };
}

describe('createAttempt de recuperación', () => {
  it('SCAN no duplica cuando ya existe cualquier intento', async () => {
    tx.recoveryAttempt.count.mockResolvedValue(1);

    await expect(repository().createAttempt({ ...INPUT, origin: 'SCAN' })).rejects.toMatchObject({
      status: 409,
      code: 'RECOVERY_ATTEMPT_EXISTS',
    });

    expect(tx.recoveryAttempt.create).not.toHaveBeenCalled();
    expect(tx.notificationLog.create).not.toHaveBeenCalled();
  });

  it('SCAN revalida que el carrito siga ABANDONED antes de crear trabajo', async () => {
    cartLockRows = [];

    await expect(repository().createAttempt({ ...INPUT, origin: 'SCAN' })).rejects.toMatchObject({
      status: 409,
      code: 'CART_NOT_RECOVERABLE',
    });

    expect(tx.recoveryAttempt.create).not.toHaveBeenCalled();
    expect(tx.notificationLog.create).not.toHaveBeenCalled();
  });

  it('SCAN crea intento + notificación PENDING solo cuando el carrito sigue ABANDONED', async () => {
    tx.recoveryAttempt.findUniqueOrThrow.mockResolvedValue({
      ...attemptRecord(),
      origin: 'SCAN',
    });

    await expect(repository().createAttempt({ ...INPUT, origin: 'SCAN' })).resolves.toMatchObject({
      consent: 'GRANTED',
      record: { status: 'PENDING', origin: 'SCAN' },
    });

    expect(tx.recoveryAttempt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ origin: 'SCAN', status: 'PENDING' }),
      }),
    );
  });

  it('lee el consentimiento de la sesión ACTIVE dentro de la transacción y crea intento + notificación PENDING', async () => {
    const result = await repository().createAttempt(INPUT);

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
    const advisorySql = (tx.$queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('');
    const cartSql = (tx.$queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join('');
    const sql = (tx.$queryRaw.mock.calls[2]?.[0] as TemplateStringsArray).join('');
    expect(advisorySql).toContain('pg_advisory_xact_lock');
    expect(cartSql).toContain('FROM "carts"');
    expect(cartSql).toContain('FOR SHARE');
    expect(sql).toContain('"status" = \'ACTIVE\'');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).not.toContain('updatedAt');
    expect(tx.recoveryAttempt.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        actorUserId: 'user-1',
        status: 'PENDING',
        origin: 'MANUAL',
        result: 'PENDING_PROVIDER',
      },
      select: { id: true },
    });
    expect(tx.notificationLog.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        type: 'RECOVERY_EMAIL',
        status: 'PENDING',
        provider: 'none',
        errorCode: 'NO_PROVIDER',
        externalId: null,
      },
    });
    expect(result).toEqual({ consent: 'GRANTED', record: attemptRecord() });
  });

  it('sin consentimiento crea un intento BLOCKED y no crea notificación', async () => {
    checkoutRows = [
      {
        id: 'checkout-1',
        tenantId: 'tenant-1',
        storeId: 'store-1',
        cartId: 'cart-1',
        contactJson: { ...CONSENT_CONTACT, recoveryOptIn: false },
      },
    ];
    tx.recoveryAttempt.findUniqueOrThrow.mockResolvedValue({
      ...attemptRecord(),
      status: 'BLOCKED',
      result: 'NO_CONSENT',
      notifications: [],
    });

    const result = await repository().createAttempt(INPUT);

    expect(tx.recoveryAttempt.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-1',
        cartId: 'cart-1',
        actorUserId: 'user-1',
        status: 'BLOCKED',
        origin: 'MANUAL',
        result: 'NO_CONSENT',
      },
      select: { id: true },
    });
    expect(tx.notificationLog.create).not.toHaveBeenCalled();
    expect(result.consent).toBe('MISSING');
    expect(result.record.status).toBe('BLOCKED');
  });

  it('falla cerrado sin ACTIVE, con contacto ausente, inválido o ambiguo', async () => {
    const cases: Array<unknown[]> = [
      [],
      [{ contactJson: null }],
      [{ contactJson: { email: 'incompleto' } }],
      [{ contactJson: { ...CONSENT_CONTACT, recoveryOptIn: 'true' } }],
    ];

    for (const rows of cases) {
      vi.clearAllMocks();
      tx.recoveryAttempt.create.mockResolvedValue({ id: 'attempt-1' });
      tx.recoveryAttempt.findUniqueOrThrow.mockResolvedValue({
        ...attemptRecord(),
        status: 'BLOCKED',
        result: 'NO_CONSENT',
        notifications: [],
      });
      checkoutRows = rows;

      const result = await repository().createAttempt(INPUT);

      expect(result.consent).toBe('MISSING');
      expect(tx.recoveryAttempt.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'BLOCKED', result: 'NO_CONSENT' }),
        }),
      );
      expect(tx.notificationLog.create).not.toHaveBeenCalled();
    }
  });

  it('propaga el fallo de la notificación dentro de la misma transacción', async () => {
    const failure = new Error('falló el INSERT de la notificación');
    tx.notificationLog.create.mockRejectedValue(failure);

    await expect(repository().createAttempt(INPUT)).rejects.toBe(failure);
    expect(tx.recoveryAttempt.create).toHaveBeenCalledTimes(1);
    expect(tx.recoveryAttempt.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('latestContact de recuperación', () => {
  it('lee solo la sesión ACTIVE del alcance y nunca una histórica por updatedAt', async () => {
    db.checkoutSession.findMany.mockResolvedValue([
      {
        id: 'checkout-1',
        tenantId: 'tenant-1',
        storeId: 'store-1',
        cartId: 'cart-1',
        contactJson: CONSENT_CONTACT,
      },
    ]);

    await expect(repository().latestContact('tenant-1', 'store-1', 'cart-1')).resolves.toEqual(
      CONSENT_CONTACT,
    );
    expect(db.checkoutSession.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        storeId: 'store-1',
        cartId: 'cart-1',
        status: 'ACTIVE',
      },
      select: {
        id: true,
        tenantId: true,
        storeId: true,
        cartId: true,
        contactJson: true,
      },
      take: 2,
    });
  });
});

describe('resolución manual transaccional', () => {
  const input = {
    tenantId: 'tenant-1',
    storeId: 'store-1',
    cartId: 'cart-1',
    attemptId: 'attempt-1',
    notificationId: 'notification-1',
    actorUserId: 'user-1',
    reason: 'El proveedor confirmó que no aceptó el mensaje',
    ipAddress: '127.0.0.1',
  };

  it('confirma NotificationLog, RecoveryAttempt y AuditLog en el mismo cliente transaccional', async () => {
    const harness = manualResolutionHarness();

    await expect(harness.repo.resolveAmbiguousNotification(input)).resolves.toEqual({
      status: 'RESOLVED',
      resolvedAt: expect.any(Date),
    });

    const [client] = harness.transactionClients;
    expect(harness.transaction).toHaveBeenCalledTimes(1);
    expect(client).toBeDefined();
    expect(client?.notificationLog.updateMany).toHaveBeenCalledTimes(1);
    expect(client?.recoveryAttempt.updateMany).toHaveBeenCalledTimes(1);
    expect(client?.auditLog.create).toHaveBeenCalledWith({
      data: {
        action: 'cart.recovery_notification_resolved',
        actorUserId: 'user-1',
        tenantId: 'tenant-1',
        entity: 'NotificationLog',
        entityId: 'notification-1',
        metadata: {
          attemptId: 'attempt-1',
          cartId: 'cart-1',
          outcome: 'FAILED',
          reason: input.reason,
          resolvedAt: expect.any(String),
        },
        ipAddress: '127.0.0.1',
      },
    });
    expect(harness.getState()).toMatchObject({
      notificationStatus: 'FAILED',
      attemptStatus: 'FAILED',
      notificationUpdates: 1,
      attemptUpdates: 1,
      auditEvents: [expect.any(Object)],
    });
  });

  it.each([
    ['notification', 'notification update failed'],
    ['attempt', 'attempt update failed'],
    ['audit', 'audit insert failed'],
  ] as const)('revierte las tres escrituras cuando falla %s', async (failAt, message) => {
    const harness = manualResolutionHarness(failAt);

    await expect(harness.repo.resolveAmbiguousNotification(input)).rejects.toThrow(message);
    expect(harness.getState()).toEqual({
      notificationStatus: 'AMBIGUOUS',
      attemptStatus: 'PENDING',
      notificationUpdates: 0,
      attemptUpdates: 0,
      auditEvents: [],
    });
  });

  it('no vuelve a escribir ni auditar una resolución confirmada', async () => {
    const harness = manualResolutionHarness();

    await harness.repo.resolveAmbiguousNotification(input);
    const firstClient = harness.transactionClients[0];
    await expect(harness.repo.resolveAmbiguousNotification(input)).resolves.toMatchObject({
      status: 'ALREADY_RESOLVED',
      currentStatus: 'FAILED',
    });

    expect(harness.transactionClients).toHaveLength(2);
    expect(firstClient?.auditLog.create).toHaveBeenCalledTimes(1);
    expect(harness.transactionClients[1]?.notificationLog.updateMany).not.toHaveBeenCalled();
    expect(harness.transactionClients[1]?.recoveryAttempt.updateMany).not.toHaveBeenCalled();
    expect(harness.transactionClients[1]?.auditLog.create).not.toHaveBeenCalled();
    expect(harness.getState().auditEvents).toHaveLength(1);
  });

  it('serializa resoluciones concurrentes y solo audita la ganadora', async () => {
    const harness = manualResolutionHarness();

    const outcomes = await Promise.all([
      harness.repo.resolveAmbiguousNotification(input),
      harness.repo.resolveAmbiguousNotification(input),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      'ALREADY_RESOLVED',
      'RESOLVED',
    ]);
    expect(harness.getState()).toMatchObject({
      notificationStatus: 'FAILED',
      attemptStatus: 'FAILED',
      notificationUpdates: 1,
      attemptUpdates: 1,
      auditEvents: [expect.any(Object)],
    });
  });
});

describe('latestContact de recuperación sin sesión activa', () => {
  it('sin ACTIVE devuelve null para que el llamador falle cerrado', async () => {
    db.checkoutSession.findMany.mockResolvedValue([]);

    await expect(repository().latestContact('tenant-1', 'store-1', 'cart-1')).resolves.toBeNull();
  });
});
