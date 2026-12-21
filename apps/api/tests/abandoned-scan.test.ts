import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import type { CartRow } from '../src/modules/storefront/cart-repository.js';
import {
  scanAbandonedCarts,
  type AbandonedScanDeps,
  type AbandonedStore,
} from '../src/modules/abandoned/service.js';

const HOUR_MS = 60 * 60 * 1000;
const store: AbandonedStore = {
  id: 'store-1',
  tenantId: 'tenant-1',
  slug: 'tienda',
  name: 'Tienda',
};

function cartRow(overrides: Partial<CartRow> = {}): CartRow {
  return {
    id: 'cart-1',
    tenantId: 'tenant-1',
    storeId: 'store-1',
    ownerUserId: null,
    guestTokenHash: 'guest-hash',
    ownerKey: 'g:guest-hash',
    currency: 'ARS',
    status: 'ACTIVE',
    lastActivityAt: new Date(Date.now() - 25 * HOUR_MS),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeDeps(overrides: Partial<AbandonedScanDeps> = {}): AbandonedScanDeps {
  return {
    listCandidates: vi.fn().mockResolvedValue([cartRow()]),
    listRecoveryGaps: vi.fn().mockResolvedValue([]),
    markAbandoned: vi.fn().mockResolvedValue(true),
    hasActiveToken: vi.fn().mockResolvedValue(false),
    findPendingAttempt: vi.fn().mockResolvedValue(false),
    createAttempt: vi.fn().mockResolvedValue({
      consent: 'GRANTED',
      record: {
        id: 'attempt-1',
        status: 'PENDING',
        origin: 'SCAN',
        result: 'PENDING_PROVIDER',
        createdAt: new Date(),
        updatedAt: new Date(),
        notifications: [
          {
            id: 'notification-1',
            type: 'RECOVERY_EMAIL',
            status: 'PENDING',
            provider: 'none',
            errorCode: 'NO_PROVIDER',
            externalId: null,
          },
        ],
      },
    }),
    audit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const options = { actorUserId: 'user-1', ipAddress: '127.0.0.1', limit: 50 };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('barrido de carritos abandonados', () => {
  it('marca el carrito y registra un trabajo SCAN para el despacho R2', async () => {
    const deps = makeDeps();

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary).toEqual({
      scanned: 1,
      abandoned: 1,
      notified: 0,
      queued: 1,
      recoveredGaps: 0,
      skippedNoProvider: 0,
      skippedNoConsent: 0,
      skippedExistingToken: 0,
      failed: 0,
    });
    expect(deps.markAbandoned).toHaveBeenCalledWith(
      'store-1',
      'tenant-1',
      'cart-1',
      expect.any(Date),
      expect.any(Date),
    );
    expect(deps.createAttempt).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      cartId: 'cart-1',
      actorUserId: 'user-1',
      origin: 'SCAN',
    });
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'cart.recovery_attempted' }),
    );
  });

  it('mantiene el consentimiento en el repositorio y registra el bloqueo', async () => {
    const deps = makeDeps({
      createAttempt: vi.fn().mockResolvedValue({
        consent: 'MISSING',
        record: {
          id: 'attempt-blocked',
          status: 'BLOCKED',
          origin: 'SCAN',
          result: 'NO_CONSENT',
          createdAt: new Date(),
          updatedAt: new Date(),
          notifications: [],
        },
      }),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.skippedNoConsent).toBe(1);
    expect(summary.notified).toBe(0);
    expect(summary.queued).toBe(0);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'cart.recovery_attempted',
        metadata: expect.objectContaining({ status: 'BLOCKED', result: 'NO_CONSENT' }),
      }),
    );
  });

  it('no duplica el recupero si ya existe un token activo', async () => {
    const deps = makeDeps({ hasActiveToken: vi.fn().mockResolvedValue(true) });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.skippedExistingToken).toBe(1);
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('no duplica si ya existe un intento PENDING', async () => {
    const deps = makeDeps({ findPendingAttempt: vi.fn().mockResolvedValue(true) });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.skippedExistingToken).toBe(1);
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('recupera un carrito ABANDONED sin ningún intento', async () => {
    const gap = cartRow({ status: 'ABANDONED' });
    const deps = makeDeps({
      listCandidates: vi.fn().mockResolvedValue([]),
      listRecoveryGaps: vi.fn().mockResolvedValue([gap]),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.recoveredGaps).toBe(1);
    expect(summary.queued).toBe(1);
    expect(deps.markAbandoned).not.toHaveBeenCalled();
    expect(deps.createAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ cartId: 'cart-1', origin: 'SCAN' }),
    );
  });

  it('no reprocesa huecos que ya tienen cualquier intento', async () => {
    const deps = makeDeps({
      listCandidates: vi.fn().mockResolvedValue([]),
      listRecoveryGaps: vi.fn().mockResolvedValue([]),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.recoveredGaps).toBe(0);
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('un bloqueo SCAN sin consentimiento no duplica ante concurrencia', async () => {
    const gap = cartRow({ status: 'ABANDONED' });
    const deps = makeDeps({
      listCandidates: vi.fn().mockResolvedValue([]),
      listRecoveryGaps: vi.fn().mockResolvedValue([gap]),
      createAttempt: vi
        .fn()
        .mockRejectedValue(
          new AppError(
            409,
            'RECOVERY_ATTEMPT_EXISTS',
            'El carrito ya tiene un intento de recuperación registrado',
          ),
        ),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.recoveredGaps).toBe(0);
    expect(summary.skippedExistingToken).toBe(1);
    expect(summary.failed).toBe(0);
  });

  it('dos barridos concurrentes no crean dos trabajos para el mismo carrito', async () => {
    const gap = cartRow({ status: 'ABANDONED' });
    let attemptCalls = 0;
    const deps = makeDeps({
      listCandidates: vi.fn().mockResolvedValue([]),
      listRecoveryGaps: vi.fn().mockResolvedValue([gap]),
      createAttempt: vi.fn(async () => {
        attemptCalls += 1;
        if (attemptCalls > 1) {
          throw new AppError(
            409,
            'RECOVERY_ATTEMPT_EXISTS',
            'El carrito ya tiene un intento de recuperación registrado',
          );
        }
        return {
          consent: 'MISSING' as const,
          record: {
            id: 'attempt-blocked',
            status: 'BLOCKED' as const,
            origin: 'SCAN' as const,
            result: 'NO_CONSENT' as const,
            createdAt: new Date(),
            updatedAt: new Date(),
            notifications: [],
          },
        };
      }),
    });

    const [first, second] = await Promise.all([
      scanAbandonedCarts(deps, store, options),
      scanAbandonedCarts(deps, store, options),
    ]);

    expect(attemptCalls).toBe(2);
    expect(first.recoveredGaps + second.recoveredGaps).toBe(1);
  });

  it('no cuenta un carrito que dejó de ser candidato durante el barrido', async () => {
    const deps = makeDeps({ markAbandoned: vi.fn().mockResolvedValue(false) });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary).toMatchObject({ scanned: 1, abandoned: 0, notified: 0 });
    expect(deps.hasActiveToken).not.toHaveBeenCalled();
    expect(deps.createAttempt).not.toHaveBeenCalled();
  });

  it('no crea trabajo si el carrito fue reactivado antes de registrar el intento', async () => {
    const deps = makeDeps({
      createAttempt: vi
        .fn()
        .mockRejectedValue(
          new AppError(
            409,
            'CART_NOT_RECOVERABLE',
            'Solo se puede registrar un intento sobre un carrito abandonado',
          ),
        ),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.queued).toBe(0);
    expect(summary.failed).toBe(0);
    expect(summary.skippedExistingToken).toBe(1);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { notified: false, reason: 'CART_REACTIVATED' },
      }),
    );
  });

  it('aísla un fallo de persistencia sin llamar al proveedor', async () => {
    const deps = makeDeps({
      createAttempt: vi.fn().mockRejectedValue(new Error('fallo de persistencia')),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.failed).toBe(1);
    expect(summary.notified).toBe(0);
    expect(summary.queued).toBe(0);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'cart.recovery_attempted',
        metadata: { status: 'FAILED', provider: 'unknown' },
      }),
    );
  });

  it('devuelve un resumen vacío sin candidatos', async () => {
    const deps = makeDeps({ listCandidates: vi.fn().mockResolvedValue([]) });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary).toEqual({
      scanned: 0,
      abandoned: 0,
      notified: 0,
      queued: 0,
      recoveredGaps: 0,
      skippedNoProvider: 0,
      skippedNoConsent: 0,
      skippedExistingToken: 0,
      failed: 0,
    });
  });

  it('no declara envío ni proveedor cuando sólo queda trabajo PENDING', async () => {
    const deps = makeDeps();

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.notified).toBe(0);
    expect(summary.queued).toBe(1);
    expect(summary.skippedNoProvider).toBe(0);
    expect(summary.failed).toBe(0);
  });
});
