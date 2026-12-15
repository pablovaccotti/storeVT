import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const consentContact = {
  name: 'Ana Gómez',
  email: 'ana@mail.com',
  phone: '1100000000',
  recoveryOptIn: true,
};

function makeDeps(overrides: Partial<AbandonedScanDeps> = {}): AbandonedScanDeps {
  return {
    listCandidates: vi.fn().mockResolvedValue([cartRow()]),
    markAbandoned: vi.fn().mockResolvedValue(true),
    hasActiveToken: vi.fn().mockResolvedValue(false),
    latestContact: vi.fn().mockResolvedValue(consentContact),
    createRecoveryToken: vi
      .fn()
      .mockResolvedValue({ token: 'a'.repeat(64), expiresAt: new Date(Date.now() + HOUR_MS) }),
    notify: vi.fn().mockResolvedValue({ status: 'SENT', provider: 'log' }),
    audit: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const options = { actorUserId: 'user-1', ipAddress: '127.0.0.1', limit: 50 };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('barrido de carritos abandonados', () => {
  it('marca el carrito, genera un enlace y notifica con consentimiento', async () => {
    const deps = makeDeps();

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary).toEqual({
      scanned: 1,
      abandoned: 1,
      notified: 1,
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
    expect(deps.hasActiveToken).toHaveBeenCalledWith(
      'tenant-1',
      'store-1',
      'cart-1',
      expect.any(Date),
    );
    expect(deps.latestContact).toHaveBeenCalledWith('tenant-1', 'store-1', 'cart-1');
    expect(deps.createRecoveryToken).toHaveBeenCalledWith('cart-1', 'tenant-1');
    expect(deps.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'ana@mail.com',
        cartId: 'cart-1',
        tenantId: 'tenant-1',
      }),
    );
    const notifyArg = vi.mocked(deps.notify).mock.calls[0]?.[0];
    expect(notifyArg?.recoveryUrl).toContain('/recuperar#');
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'cart.recovery_notified' }),
    );
  });

  it('no notifica sin consentimiento explícito', async () => {
    const deps = makeDeps({
      latestContact: vi.fn().mockResolvedValue({ ...consentContact, recoveryOptIn: false }),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.skippedNoConsent).toBe(1);
    expect(summary.notified).toBe(0);
    expect(deps.createRecoveryToken).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'cart.abandoned',
        metadata: { notified: false, reason: 'NO_CONSENT' },
      }),
    );
  });

  it('no duplica el recupero si ya existe un token activo', async () => {
    const deps = makeDeps({ hasActiveToken: vi.fn().mockResolvedValue(true) });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.skippedExistingToken).toBe(1);
    expect(deps.createRecoveryToken).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('no cuenta un carrito que dejó de ser candidato durante el barrido', async () => {
    const deps = makeDeps({ markAbandoned: vi.fn().mockResolvedValue(false) });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary).toMatchObject({ scanned: 1, abandoned: 0, notified: 0 });
    expect(deps.hasActiveToken).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('registra el fallo del proveedor sin abortar el barrido', async () => {
    const deps = makeDeps({
      notify: vi.fn().mockRejectedValue(new Error('proveedor caído')),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.failed).toBe(1);
    expect(summary.notified).toBe(0);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'cart.recovery_notified',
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
      skippedNoProvider: 0,
      skippedNoConsent: 0,
      skippedExistingToken: 0,
      failed: 0,
    });
  });

  it('reporta como omitido el adaptador sin proveedor real', async () => {
    const deps = makeDeps({
      notify: vi
        .fn()
        .mockResolvedValue({ status: 'SKIPPED', provider: 'log', reason: 'NO_PROVIDER' }),
    });

    const summary = await scanAbandonedCarts(deps, store, options);

    expect(summary.notified).toBe(0);
    expect(summary.skippedNoProvider).toBe(1);
    expect(summary.failed).toBe(0);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'cart.recovery_notified',
        metadata: expect.objectContaining({ status: 'SKIPPED', reason: 'NO_PROVIDER' }),
      }),
    );
  });
});
