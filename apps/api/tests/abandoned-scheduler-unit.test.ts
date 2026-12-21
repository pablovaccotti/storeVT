import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { envSchema } from '../src/config/env.js';
import { AppError } from '../src/lib/errors.js';
import { hashAbandonToken } from '../src/modules/identity/tokens.js';
import type { RecoveryEmailInput } from '../src/modules/notifications/port.js';
import {
  ABANDON_TOKEN_TTL_MS,
  ActiveAbandonTokenError,
  generateAbandonToken,
  type CartDeps,
} from '../src/modules/storefront/cart-service.js';
import {
  createNotificationScheduler,
  schedulerConfigFromEnv,
  type NotificationSchedulerConfig,
  type NotificationSchedulerDeps,
  type PendingRecoveryContext,
  type PendingRecoveryRow,
  type SchedulerLogger,
} from '../src/modules/abandoned/notification-scheduler.js';
import {
  dispatchRecoveryNotification,
  type DispatchTransaction,
  type NotificationDispatchDeps,
  type NotificationDispatchOutcome,
  type RecoveryEmailBuilder,
  type RecoveryNotificationTarget,
} from '../src/modules/abandoned/notification-dispatch.js';

// Pruebas DB-free del planificador (B5.4c-R2.3): no abren conexión, no usan
// Postgres y no dependen de un proveedor real de email. Se comprueba el
// contrato observable del scheduler y del despacho, no el detalle interno.
//
// Lo que estas pruebas NO pueden demostrar: el rollback efectivo de la rotación
// del token ni la exclusión entre procesos, que dependen de PostgreSQL y de la
// transacción real del repositorio. Aquí sólo se verifica que la emisión recibe
// la transacción del despacho, que no se invoca al proveedor cuando la
// preparación falla y que los resultados se clasifican como corresponde.

const ROW: PendingRecoveryRow = {
  notificationId: 'notif-1',
  tenantId: 'tenant-1',
  cartId: 'cart-1',
  attemptId: 'attempt-1',
};

const CONTEXT: PendingRecoveryContext = {
  storeId: 'store-1',
  storeName: 'Tienda',
  to: 'ana@mail.com',
};

const EMAIL: RecoveryEmailInput = {
  to: 'ana@mail.com',
  storeName: 'Tienda',
  recoveryUrl: 'https://tienda.test/recuperar#tok-123',
  cartId: 'cart-1',
  tenantId: 'tenant-1',
  expiresAt: new Date('2026-12-20T12:00:00.000Z'),
};

const SENT: NotificationDispatchOutcome = { status: 'SENT', provider: 'mock', externalId: 'ext-1' };

const TARGET: RecoveryNotificationTarget = {
  id: 'notif-1',
  tenantId: 'tenant-1',
  cartId: 'cart-1',
  attemptId: 'attempt-1',
  storeId: 'store-1',
};

// Transacción simulada: los dobles no abren Postgres. Sirve para comprobar que
// el mensaje se construye con la MISMA transacción que autoriza el despacho.
const FAKE_TX = { id: 'tx-dispatch' } as unknown as DispatchTransaction;

interface LoggerMock {
  info: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
}

function makeLogger(): SchedulerLogger & LoggerMock {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

// El doble de despacho imita el contrato real: pide el mensaje ya autorizado,
// de modo que una prueba puede detectar si el email se construye antes del
// claim.
function makeDeps(overrides: Partial<NotificationSchedulerDeps> = {}) {
  const mocks = {
    providerName: vi.fn(() => 'mock'),
    recoverExpiredSending: vi.fn(async (_limit: number, _now: Date) => 0),
    listPending: vi.fn(async (_limit: number) => [ROW]),
    loadContext: vi.fn(
      async (_row: PendingRecoveryRow) => CONTEXT as PendingRecoveryContext | null,
    ),
    hasActiveRecoveryLink: vi.fn(async (_row: PendingRecoveryRow) => false),
    buildEmail: vi.fn(
      async (
        _row: PendingRecoveryRow,
        _context: PendingRecoveryContext,
        _tx: DispatchTransaction,
      ) => ({ email: EMAIL, tokenHash: 'hash-token-1' }),
    ),
    dispatch: vi.fn(
      async (_target: RecoveryNotificationTarget, buildEmail: RecoveryEmailBuilder) => {
        await buildEmail(FAKE_TX);
        return SENT;
      },
    ),
  };
  const deps: NotificationSchedulerDeps = { ...mocks, ...overrides };
  return { deps, mocks };
}

function makeScheduler(
  deps: NotificationSchedulerDeps,
  config: Partial<NotificationSchedulerConfig> = {},
  logger: SchedulerLogger = makeLogger(),
) {
  return createNotificationScheduler({
    config: { enabled: true, intervalMs: 60_000, batchSize: 20, ...config },
    deps,
    logger,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('configuración del planificador', () => {
  it('queda deshabilitado por defecto con intervalo y lote acotados', () => {
    const shape = envSchema.shape;
    expect(shape.ABANDONED_SCHEDULER_ENABLED.parse(undefined)).toBe('false');
    expect(shape.ABANDONED_SCHEDULER_INTERVAL_MINUTES.parse(undefined)).toBe(15);
    expect(shape.ABANDONED_SCHEDULER_BATCH_SIZE.parse(undefined)).toBe(20);

    expect(
      schedulerConfigFromEnv({
        ABANDONED_SCHEDULER_ENABLED: 'false',
        ABANDONED_SCHEDULER_INTERVAL_MINUTES: 15,
        ABANDONED_SCHEDULER_BATCH_SIZE: 20,
      }),
    ).toEqual({ enabled: false, intervalMs: 900_000, batchSize: 20 });
  });

  it('sólo acepta valores explícitos y dentro de rango', () => {
    const shape = envSchema.shape;
    expect(shape.ABANDONED_SCHEDULER_ENABLED.parse('true')).toBe('true');
    expect(() => shape.ABANDONED_SCHEDULER_ENABLED.parse('TRUE')).toThrow();
    expect(() => shape.ABANDONED_SCHEDULER_ENABLED.parse('yes')).toThrow();
    expect(shape.ABANDONED_SCHEDULER_INTERVAL_MINUTES.parse('5')).toBe(5);
    expect(() => shape.ABANDONED_SCHEDULER_INTERVAL_MINUTES.parse('0')).toThrow();
    expect(() => shape.ABANDONED_SCHEDULER_INTERVAL_MINUTES.parse('1441')).toThrow();
    expect(() => shape.ABANDONED_SCHEDULER_INTERVAL_MINUTES.parse('1.5')).toThrow();
    expect(() => shape.ABANDONED_SCHEDULER_BATCH_SIZE.parse('0')).toThrow();
    expect(() => shape.ABANDONED_SCHEDULER_BATCH_SIZE.parse('101')).toThrow();
  });

  it('rechaza un intervalo o un lote que no permiten acotar la vuelta', () => {
    const { deps } = makeDeps();
    const logger = makeLogger();
    expect(() =>
      createNotificationScheduler({
        config: { enabled: true, intervalMs: 0, batchSize: 10 },
        deps,
        logger,
      }),
    ).toThrow(RangeError);
    expect(() =>
      createNotificationScheduler({
        config: { enabled: true, intervalMs: 1.5, batchSize: 10 },
        deps,
        logger,
      }),
    ).toThrow(RangeError);
    expect(() =>
      createNotificationScheduler({
        config: { enabled: true, intervalMs: 60_000, batchSize: 0 },
        deps,
        logger,
      }),
    ).toThrow(RangeError);
  });
});

describe('vuelta de despacho', () => {
  it('despacha el objetivo y construye el mensaje dentro del despacho', async () => {
    const { deps, mocks } = makeDeps();
    const summary = await makeScheduler(deps).runCycle();

    expect(summary).toEqual({
      skipped: null,
      recovered: 0,
      listed: 1,
      attempted: 1,
      sent: 1,
      failed: 0,
    });
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);

    const [target] = mocks.dispatch.mock.calls[0] as [
      RecoveryNotificationTarget,
      RecoveryEmailBuilder,
    ];
    expect(target).toEqual(TARGET);

    // El mensaje existe recién cuando el despacho lo pide: emitirlo antes
    // invalidaría el enlace vigente de un envío que puede no ocurrir.
    expect(mocks.buildEmail).toHaveBeenCalledTimes(1);
    expect(mocks.buildEmail).toHaveBeenCalledWith(ROW, CONTEXT, FAKE_TX);
    expect(mocks.dispatch.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.buildEmail.mock.invocationCallOrder[0],
    );
  });

  it('no despacha una fila sin contexto vigente', async () => {
    const { deps, mocks } = makeDeps({ loadContext: vi.fn(async () => null) });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary).toEqual({
      skipped: null,
      recovered: 0,
      listed: 1,
      attempted: 0,
      sent: 0,
      failed: 0,
    });
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.buildEmail).not.toHaveBeenCalled();
  });

  it('despacha sin destinatario para cerrar la fila como BLOCKED/NO_CONSENT', async () => {
    const hasActiveRecoveryLink = vi.fn(async () => true);
    const dispatch = vi.fn(async (): Promise<NotificationDispatchOutcome> => ({
      status: 'BLOCKED',
      reason: 'NO_CONSENT',
    }));
    const { deps, mocks } = makeDeps({
      loadContext: vi.fn(async () => ({
        storeId: 'store-1',
        storeName: 'Tienda',
        to: null,
      })),
      hasActiveRecoveryLink,
      dispatch,
    });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary).toEqual({
      skipped: null,
      recovered: 0,
      listed: 1,
      attempted: 1,
      sent: 0,
      failed: 0,
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    // Sin consentimiento no hay enlace que preservar: no se consulta ni se rota.
    expect(hasActiveRecoveryLink).not.toHaveBeenCalled();
    expect(mocks.buildEmail).not.toHaveBeenCalled();
  });

  it('falla cerrado si el consentimiento aparece entre la precarga y el claim', async () => {
    const dispatch = vi.fn(
      async (_target: RecoveryNotificationTarget, buildEmail: RecoveryEmailBuilder) => {
        await buildEmail(FAKE_TX);
        return SENT;
      },
    );
    const { deps, mocks } = makeDeps({
      loadContext: vi.fn(async () => ({
        storeId: 'store-1',
        storeName: 'Tienda',
        to: null,
      })),
      dispatch,
    });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary).toMatchObject({ attempted: 0, sent: 0, failed: 1 });
    expect(dispatch).toHaveBeenCalledTimes(1);
    // El builder real no se invoca sin destinatario y no se emite ningún enlace.
    expect(mocks.buildEmail).not.toHaveBeenCalled();
  });

  it('no rota el enlace si el carrito ya tiene uno vigente', async () => {
    const { deps, mocks } = makeDeps({ hasActiveRecoveryLink: vi.fn(async () => true) });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary.attempted).toBe(0);
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.buildEmail).not.toHaveBeenCalled();
  });

  it('omite la vuelta completa sin proveedor configurado', async () => {
    const { deps, mocks } = makeDeps({ providerName: vi.fn(() => 'none') });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary).toEqual({
      skipped: 'PROVIDER_NOT_CONFIGURED',
      recovered: 0,
      listed: 0,
      attempted: 0,
      sent: 0,
      failed: 0,
    });
    expect(mocks.recoverExpiredSending).not.toHaveBeenCalled();
    expect(mocks.listPending).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('aísla el error de un elemento sin bloquear el resto del lote', async () => {
    const second = { ...ROW, notificationId: 'notif-2', attemptId: 'attempt-2' };
    const logger = makeLogger();
    const { deps } = makeDeps({
      listPending: vi.fn(async () => [ROW, second]),
      loadContext: vi.fn(async (row: PendingRecoveryRow) => {
        if (row.notificationId === 'notif-1') {
          throw new Error('fallo con dato sensible ana@mail.com');
        }
        return CONTEXT;
      }),
    });

    const summary = await makeScheduler(deps, {}, logger).runCycle();
    expect(summary).toEqual({
      skipped: null,
      recovered: 0,
      listed: 2,
      attempted: 1,
      sent: 1,
      failed: 1,
    });

    // El log no arrastra el mensaje de la excepción.
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls[0])).not.toContain('ana@mail.com');
    expect(JSON.stringify(logger.error.mock.calls[0])).not.toContain('sensible');
  });

  it('mantiene aislado el alcance de cada tenant del lote', async () => {
    const other: PendingRecoveryRow = {
      notificationId: 'notif-2',
      tenantId: 'tenant-2',
      cartId: 'cart-2',
      attemptId: 'attempt-2',
    };
    const buildEmail = vi.fn(async (row: PendingRecoveryRow) => ({
      email: {
        ...EMAIL,
        cartId: row.cartId,
        tenantId: row.tenantId,
      },
      tokenHash: `hash-${row.cartId}`,
    }));
    const { deps, mocks } = makeDeps({
      listPending: vi.fn(async () => [ROW, other]),
      loadContext: vi.fn(async (row: PendingRecoveryRow) => ({
        storeId: `store-${row.tenantId}`,
        storeName: 'Tienda',
        to: 'ana@mail.com',
      })),
      buildEmail,
    });

    const summary = await makeScheduler(deps).runCycle();
    expect(summary).toEqual({
      skipped: null,
      recovered: 0,
      listed: 2,
      attempted: 2,
      sent: 2,
      failed: 0,
    });

    const targets = mocks.dispatch.mock.calls.map(
      (call) => (call as unknown as [RecoveryNotificationTarget, RecoveryEmailBuilder])[0],
    );
    // Cada despacho arrastra el tenant y el carrito de su propia fila.
    expect(targets.map((target) => [target.tenantId, target.cartId, target.storeId])).toEqual([
      ['tenant-1', 'cart-1', 'store-tenant-1'],
      ['tenant-2', 'cart-2', 'store-tenant-2'],
    ]);
    const emailedRows = buildEmail.mock.calls.map(
      (call) => (call as unknown as [PendingRecoveryRow])[0],
    );
    expect(emailedRows.map((row) => [row.tenantId, row.cartId])).toEqual([
      ['tenant-1', 'cart-1'],
      ['tenant-2', 'cart-2'],
    ]);
  });

  it('registra un fallo de lectura sin rechazar la vuelta', async () => {
    const logger = makeLogger();
    const { deps } = makeDeps({
      listPending: vi.fn(async () => {
        throw new Error('lectura fallida');
      }),
    });

    const summary = await makeScheduler(deps, {}, logger).runCycle();
    expect(summary).toEqual({
      skipped: null,
      recovered: 0,
      listed: 0,
      attempted: 0,
      sent: 0,
      failed: 1,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('no solapa dos vueltas del mismo proceso', async () => {
    let release: (rows: PendingRecoveryRow[]) => void = () => undefined;
    const pending = new Promise<PendingRecoveryRow[]>((resolve) => {
      release = resolve;
    });
    const { deps } = makeDeps({ listPending: vi.fn(() => pending) });
    const scheduler = makeScheduler(deps);

    const first = scheduler.runCycle();
    const second = await scheduler.runCycle();
    expect(second.skipped).toBe('ALREADY_RUNNING');
    expect(scheduler.isRunning()).toBe(true);

    release([ROW]);
    const finished = await first;
    expect(finished.attempted).toBe(1);
    expect(scheduler.isRunning()).toBe(false);
  });

  it('no inicia trabajo nuevo después de stop', async () => {
    const { deps, mocks } = makeDeps();
    const scheduler = makeScheduler(deps);
    await scheduler.stop();

    const summary = await scheduler.runCycle();
    expect(summary.skipped).toBe('STOPPED');
    expect(mocks.listPending).not.toHaveBeenCalled();
  });

  it.each([
    ['BLOCKED', { status: 'BLOCKED', reason: 'NO_CONSENT' }],
    ['REJECTED', { status: 'REJECTED', errorCode: 'TIMEOUT' }],
    ['SKIPPED', { status: 'SKIPPED', reason: 'ALREADY_CLAIMED' }],
    ['SIMULATED', { status: 'SIMULATED', provider: 'mock' }],
    ['NOT_CONFIGURED', { status: 'NOT_CONFIGURED', provider: 'none' }],
    ['AMBIGUOUS', { status: 'AMBIGUOUS', errorCode: 'TIMEOUT' }],
    [
      'CONFIRMED_UNPERSISTED',
      { status: 'CONFIRMED_UNPERSISTED', provider: 'mock', externalId: 'ext-1' },
    ],
    ['PERSISTENCE_FAILED', { status: 'PERSISTENCE_FAILED', errorCode: null }],
    ['AUTHORIZATION_FAILED', { status: 'AUTHORIZATION_FAILED', stage: 'CLAIM' }],
  ] as const)('no cuenta como enviado el resultado %s', async (_name, outcome) => {
    const { deps } = makeDeps({
      dispatch: vi.fn(async () => outcome as NotificationDispatchOutcome),
    });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary.attempted).toBe(1);
    expect(summary.sent).toBe(0);
    expect(summary.failed).toBe(0);
  });
});

describe('recuperación de leases vencidos (B5.4c-R2.4)', () => {
  it('recupera antes del despacho, cuenta las filas y no altera el envío', async () => {
    const recoverExpiredSending = vi.fn(async () => 2);
    const { deps, mocks } = makeDeps({ recoverExpiredSending });
    const summary = await makeScheduler(deps).runCycle();

    expect(summary.recovered).toBe(2);
    expect(summary.listed).toBe(1);
    expect(summary.sent).toBe(1);
    expect(recoverExpiredSending).toHaveBeenCalledTimes(1);
    expect(recoverExpiredSending).toHaveBeenCalledWith(20, expect.any(Date));
    expect(recoverExpiredSending.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.listPending.mock.invocationCallOrder[0],
    );
  });

  it('un fallo de recuperación se registra sin bloquear el despacho ni la vuelta siguiente', async () => {
    const logger = makeLogger();
    const recoverExpiredSending = vi
      .fn()
      .mockRejectedValueOnce(new Error('fallo con dato sensible ana@mail.com'))
      .mockResolvedValueOnce(1);
    const { deps, mocks } = makeDeps({ recoverExpiredSending });
    const scheduler = makeScheduler(deps, {}, logger);

    const first = await scheduler.runCycle();
    expect(first.recovered).toBe(0);
    expect(first.failed).toBe(1);
    expect(first.sent).toBe(1);
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls[0])).not.toContain('ana@mail.com');
    expect(JSON.stringify(logger.error.mock.calls[0])).not.toContain('sensible');

    const second = await scheduler.runCycle();
    expect(second.recovered).toBe(1);
    expect(second.failed).toBe(0);
    expect(recoverExpiredSending).toHaveBeenCalledTimes(2);
  });

  it('corre al iniciar y en cada intervalo sin solaparse con una recuperación en curso', async () => {
    vi.useFakeTimers();
    let release: (count: number) => void = () => undefined;
    const pending = new Promise<number>((resolve) => {
      release = resolve;
    });
    const recoverExpiredSending = vi
      .fn()
      .mockImplementationOnce(() => pending)
      .mockResolvedValue(0);
    const { deps, mocks } = makeDeps({ recoverExpiredSending });
    const scheduler = makeScheduler(deps);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(recoverExpiredSending).toHaveBeenCalledTimes(1);
    expect(scheduler.isRunning()).toBe(true);

    // Mientras la recuperación sigue en curso no se inicia otra vuelta.
    await vi.advanceTimersByTimeAsync(60_000 * 3);
    expect(recoverExpiredSending).toHaveBeenCalledTimes(1);
    expect(mocks.listPending).not.toHaveBeenCalled();

    release(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.listPending).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(recoverExpiredSending).toHaveBeenCalledTimes(2);
    expect(mocks.listPending).toHaveBeenCalledTimes(2);
    await scheduler.stop();
  });

  it('stop espera la recuperación en curso y no inicia el despacho del lote', async () => {
    vi.useFakeTimers();
    let release: (count: number) => void = () => undefined;
    const pending = new Promise<number>((resolve) => {
      release = resolve;
    });
    const recoverExpiredSending = vi.fn(() => pending);
    const { deps, mocks } = makeDeps({ recoverExpiredSending });
    const scheduler = makeScheduler(deps);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(recoverExpiredSending).toHaveBeenCalledTimes(1);

    let finished = false;
    const stopping = scheduler.stop().then(() => {
      finished = true;
    });
    await Promise.resolve();
    expect(finished).toBe(false);

    release(0);
    await stopping;
    expect(finished).toBe(true);
    expect(mocks.listPending).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tolera inicio y detención repetidos sin duplicar timers ni trabajo', async () => {
    vi.useFakeTimers();
    const { deps, mocks } = makeDeps();
    const scheduler = makeScheduler(deps);

    scheduler.start();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.recoverExpiredSending).toHaveBeenCalledTimes(1);
    expect(mocks.listPending).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await scheduler.stop();
    await scheduler.stop();
    expect(vi.getTimerCount()).toBe(0);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(60_000 * 3);
    expect(mocks.recoverExpiredSending).toHaveBeenCalledTimes(1);
    expect(mocks.listPending).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('arranque y apagado', () => {
  it('no programa ninguna vuelta si está deshabilitado', async () => {
    vi.useFakeTimers();
    const { deps, mocks } = makeDeps();
    const scheduler = makeScheduler(deps, { enabled: false });

    scheduler.start();
    await vi.advanceTimersByTimeAsync(60_000 * 3);

    expect(mocks.listPending).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ejecuta una vuelta inmediata y después por intervalo', async () => {
    vi.useFakeTimers();
    const { deps, mocks } = makeDeps();
    const scheduler = makeScheduler(deps);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.listPending).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.listPending).toHaveBeenCalledTimes(2);

    await scheduler.stop();
  });

  it('no arranca otra vuelta mientras hay una en curso', async () => {
    vi.useFakeTimers();
    const pending = new Promise<PendingRecoveryRow[]>(() => undefined);
    const listPending = vi.fn(() => pending);
    const { deps } = makeDeps({ listPending });
    const scheduler = makeScheduler(deps);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(60_000 * 3);

    expect(listPending).toHaveBeenCalledTimes(1);
    expect(scheduler.isRunning()).toBe(true);
  });

  it('stop cancela el timer programado y no vuelve a ejecutar', async () => {
    vi.useFakeTimers();
    const { deps, mocks } = makeDeps();
    const scheduler = makeScheduler(deps);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.listPending).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await scheduler.stop();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000 * 3);
    expect(mocks.listPending).toHaveBeenCalledTimes(1);
  });

  it('stop espera la vuelta en curso y no empieza otro elemento', async () => {
    vi.useFakeTimers();
    let releaseRow: () => void = () => undefined;
    const second = { ...ROW, notificationId: 'notif-2', attemptId: 'attempt-2' };
    const { deps, mocks } = makeDeps({
      listPending: vi.fn(async () => [ROW, second]),
      loadContext: vi.fn(async (row: PendingRecoveryRow) => {
        if (row.notificationId === 'notif-1') {
          await new Promise<void>((resolve) => {
            releaseRow = resolve;
          });
        }
        return CONTEXT;
      }),
    });
    const scheduler = makeScheduler(deps);

    scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.dispatch).not.toHaveBeenCalled();

    const stopped = scheduler.stop();
    releaseRow();
    await stopped;

    // Sólo termina el elemento que ya estaba en curso.
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    expect(
      (
        mocks.dispatch.mock.calls[0] as unknown as [
          RecoveryNotificationTarget,
          RecoveryEmailBuilder,
        ]
      )[0].id,
    ).toBe('notif-1');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('emisión del enlace dentro del despacho', () => {
  function makeDispatchDeps(options: {
    claim: 'GRANTED' | 'MISSING' | 'SKIPPED';
    order?: string[];
    send?: ReturnType<typeof vi.fn>;
  }) {
    const order = options.order ?? [];
    const claimWithConsent = vi.fn(async () => {
      order.push('claim');
      return options.claim;
    });
    const runAuthorizedSend = vi.fn(async (_target, callback, _options, prepare) => {
      order.push('authorize');
      try {
        // Igual que el repositorio: la preparación corre dentro de la
        // transacción y, si falla, la transacción revierte, el claim vuelve a
        // PENDING y el proveedor no se invoca.
        if (prepare) {
          await prepare(FAKE_TX);
        }
      } catch {
        return { kind: 'AUTHORIZATION_FAILED' as const, stage: 'PREPARATION' as const };
      }
      order.push('send');
      await callback(new AbortController().signal);
      return { kind: 'SENT' as const, provider: 'mock', externalId: 'ext-1' };
    });
    const send =
      options.send ??
      vi.fn(async () => ({
        status: 'SENT_CONFIRMED' as const,
        provider: 'mock',
        externalId: 'ext-1',
      }));
    const deps = {
      claimWithConsent,
      runAuthorizedSend,
      send,
      readAmbiguous: vi.fn(),
      reconcile: vi.fn(),
      resolveAmbiguous: vi.fn(),
    } as unknown as NotificationDispatchDeps;
    return { deps, mocks: { claimWithConsent, runAuthorizedSend, send } };
  }

  it('no construye ni emite el enlace si el claim se rechaza o bloquea', async () => {
    for (const claim of ['SKIPPED', 'MISSING'] as const) {
      const order: string[] = [];
      const buildEmail = vi.fn(async () => ({ email: EMAIL, tokenHash: 'hash-token-1' }));
      const { deps, mocks } = makeDispatchDeps({ claim, order });

      const outcome = await dispatchRecoveryNotification(deps, TARGET, buildEmail);

      expect(outcome.status).toBe(claim === 'SKIPPED' ? 'SKIPPED' : 'BLOCKED');
      expect(buildEmail).not.toHaveBeenCalled();
      expect(mocks.runAuthorizedSend).not.toHaveBeenCalled();
      expect(mocks.send).not.toHaveBeenCalled();
      expect(order).toEqual(['claim']);
    }
  });

  it('construye el mensaje entre la autorización y el envío', async () => {
    const order: string[] = [];
    const buildEmail = vi.fn(async () => {
      order.push('build');
      return { email: EMAIL, tokenHash: 'hash-token-1' };
    });
    const { deps, mocks } = makeDispatchDeps({ claim: 'GRANTED', order });

    const outcome = await dispatchRecoveryNotification(deps, TARGET, buildEmail);

    expect(outcome).toEqual({ status: 'SENT', provider: 'mock', externalId: 'ext-1' });
    expect(order).toEqual(['claim', 'authorize', 'build', 'send']);
    expect(buildEmail).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect((mocks.send.mock.calls[0] as unknown[])[1]).toEqual(EMAIL);
  });

  it('mantiene el camino de un mensaje ya preparado', async () => {
    const { deps, mocks } = makeDispatchDeps({ claim: 'GRANTED' });

    const outcome = await dispatchRecoveryNotification(deps, TARGET, EMAIL);

    expect(outcome.status).toBe('SENT');
    expect((mocks.send.mock.calls[0] as unknown[])[1]).toEqual(EMAIL);
  });

  it('entrega al generador del enlace la misma transacción que autoriza el envío', async () => {
    const order: string[] = [];
    const seen: DispatchTransaction[] = [];
    const buildEmail = vi.fn(async (tx: DispatchTransaction) => {
      seen.push(tx);
      order.push('build');
      return { email: EMAIL, tokenHash: 'hash-token-1' };
    });
    const { deps, mocks } = makeDispatchDeps({ claim: 'GRANTED', order });

    await dispatchRecoveryNotification(deps, TARGET, buildEmail);

    // La invalidación y la creación del token participan de la transacción del
    // despacho: sin la misma transacción no podrían confirmarse ni revertirse
    // junto con el claim.
    expect(seen).toEqual([FAKE_TX]);
    const prepare = (mocks.runAuthorizedSend.mock.calls[0] as unknown[])[3];
    expect(prepare).toBeTypeOf('function');
    expect(order).toEqual(['claim', 'authorize', 'build', 'send']);
  });

  it('no envía si la preparación del enlace falla antes del envío', async () => {
    const order: string[] = [];
    const buildEmail = vi.fn(async () => {
      order.push('build');
      throw new Error('ABANDON_TOKEN_NOT_PERSISTED');
    });
    const { deps, mocks } = makeDispatchDeps({ claim: 'GRANTED', order });

    const outcome = await dispatchRecoveryNotification(deps, TARGET, buildEmail);

    // El repositorio devuelve la fila a PENDING tras revertir la transacción y
    // el proveedor nunca se invoca: no puede quedar un correo con un enlace
    // cuya rotación no se confirmó. El rollback efectivo de la rotación se
    // verifica con PostgreSQL real (ver nota del archivo).
    expect(outcome).toEqual({ status: 'AUTHORIZATION_FAILED', stage: 'PREPARATION' });
    expect(order).toEqual(['claim', 'authorize', 'build']);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// B5.4c-R2.3: contrato de transacción de `generateAbandonToken`. Se ejecuta la
// función real con un cliente falso: verifica el orden, el alcance por tenant y
// que no se abra una transacción propia cuando se recibe `tx`. No demuestra el
// rollback de PostgreSQL ni la atomicidad real.
// ---------------------------------------------------------------------------

const prismaCalls = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('../src/lib/prisma.js', () => ({
  getPrisma: () => prismaCalls.db,
  requireDb: () => prismaCalls.db,
  checkDatabase: async () => false,
}));

function makeTokenTx(options: { cart?: boolean; active?: boolean } = {}) {
  const order: string[] = [];
  const created: { data?: Record<string, unknown> } = {};
  const tx = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) {
        order.push('advisory');
        return [] as unknown[];
      }
      order.push('cartLock');
      return options.cart === false
        ? []
        : [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
    }),
    cart: {
      findFirst: vi.fn(async () => {
        order.push('findFirst');
        return options.cart === false ? null : { id: 'cart-1' };
      }),
    },
    abandonToken: {
      count: vi.fn(async () => {
        order.push('count');
        return options.active ? 1 : 0;
      }),
      updateMany: vi.fn(async () => {
        order.push('updateMany');
        return { count: 2 };
      }),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        order.push('create');
        created.data = args.data;
        return { id: 'token-1' };
      }),
    },
  };
  return { tx: tx as unknown as DispatchTransaction, order, created };
}

function makeCartDeps(options: { cart?: boolean } = {}) {
  const findByIdForTenant = vi.fn(async (_tenantId: string, _cartId: string) =>
    options.cart === false ? null : { id: 'cart-1' },
  );
  const deps = { cart: { findByIdForTenant } } as unknown as CartDeps;
  return { deps, findByIdForTenant };
}

afterEach(() => {
  prismaCalls.db = null;
});

describe('generateAbandonToken', () => {
  it('con tx valida el carrito y rota el enlace dentro de la transacción recibida', async () => {
    const { tx, order, created } = makeTokenTx();
    const { deps, findByIdForTenant } = makeCartDeps();

    const token = await generateAbandonToken(deps, 'cart-1', 'tenant-1', tx);

    expect(tx.abandonToken.updateMany).toHaveBeenCalledWith({
      where: { cartId: 'cart-1', tenantId: 'tenant-1', used: false },
      data: { used: true },
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(order).toEqual(['advisory', 'cartLock', 'count', 'updateMany', 'create']);
    expect(created.data).toMatchObject({
      tokenHash: hashAbandonToken(token),
      cartId: 'cart-1',
      tenantId: 'tenant-1',
      used: false,
    });
    const expiresAt = created.data?.['expiresAt'] as Date;
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(ABANDON_TOKEN_TTL_MS - 60_000);
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(ABANDON_TOKEN_TTL_MS);
    // No abrió una transacción propia ni consultó el camino autónomo.
    expect(findByIdForTenant).not.toHaveBeenCalled();
    expect(prismaCalls.db).toBeNull();
  });

  it('con tx no invalida ni crea nada si el carrito no pertenece al tenant', async () => {
    const { tx, order } = makeTokenTx({ cart: false });
    const { deps } = makeCartDeps();

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-2', tx)).rejects.toBeInstanceOf(
      AppError,
    );
    expect(order).toEqual(['advisory', 'cartLock']);
    expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
    expect(tx.abandonToken.create).not.toHaveBeenCalled();
  });

  it('con tx omite la rotación si existe un enlace activo bajo el advisory lock', async () => {
    const { tx, order } = makeTokenTx({ active: true });
    const { deps } = makeCartDeps();

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-1', tx)).rejects.toBeInstanceOf(
      ActiveAbandonTokenError,
    );

    expect(order).toEqual(['advisory', 'cartLock', 'count']);
    expect(tx.abandonToken.updateMany).not.toHaveBeenCalled();
    expect(tx.abandonToken.create).not.toHaveBeenCalled();
  });

  it('sin tx conserva su propia transacción y el mismo orden de rotación', async () => {
    const { tx, order, created } = makeTokenTx();
    const db = { $transaction: vi.fn(async (run: (client: unknown) => Promise<void>) => run(tx)) };
    prismaCalls.db = db;
    const { deps, findByIdForTenant } = makeCartDeps();

    const token = await generateAbandonToken(deps, 'cart-1', 'tenant-1');

    expect(findByIdForTenant).toHaveBeenCalledWith('tenant-1', 'cart-1');
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['advisory', 'cartLock', 'count', 'updateMany', 'create']);
    expect(created.data?.['tokenHash']).toBe(hashAbandonToken(token));
  });

  it('sin tx traduce la violación de clave foránea a carrito inexistente', async () => {
    const db = {
      $transaction: vi.fn(async () => {
        throw new Prisma.PrismaClientKnownRequestError('fk', {
          code: 'P2003',
          clientVersion: 'test',
        });
      }),
    };
    prismaCalls.db = db;
    const { deps } = makeCartDeps();

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-1')).rejects.toBeInstanceOf(AppError);
  });

  it('sin tx no abre transacción si el carrito no existe', async () => {
    const db = { $transaction: vi.fn() };
    prismaCalls.db = db;
    const { deps } = makeCartDeps({ cart: false });

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-1')).rejects.toBeInstanceOf(AppError);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
