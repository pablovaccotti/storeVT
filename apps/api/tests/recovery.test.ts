import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartDeps } from '../src/modules/storefront/cart-service.js';
import type { CartRow } from '../src/modules/storefront/cart-repository.js';

const mocks = vi.hoisted(() => {
  const abandonToken = { findUnique: vi.fn(), updateMany: vi.fn() };
  const cart = { updateMany: vi.fn(), findFirst: vi.fn() };
  const transaction = vi.fn();
  const queryRaw = vi.fn();
  return { abandonToken, cart, transaction, queryRaw };
});

vi.mock('../src/lib/prisma.js', () => ({
  requireDb: () => ({
    abandonToken: mocks.abandonToken,
    cart: mocks.cart,
    $queryRaw: mocks.queryRaw,
    $transaction: mocks.transaction,
  }),
}));

import { hashAbandonToken } from '../src/modules/identity/tokens.js';
import { recoverCart } from '../src/modules/storefront/recovery-service.js';

const HOUR_MS = 60 * 60 * 1000;
const store = { id: 'store-1', tenantId: 'tenant-1' };
const TOKEN = 'a'.repeat(64);

const cartRepo = { setStatus: vi.fn() };
const deps = { cart: cartRepo } as unknown as CartDeps;

function cartRow(overrides: Partial<CartRow> = {}): CartRow {
  return {
    id: 'cart-1',
    tenantId: 'tenant-1',
    storeId: 'store-1',
    ownerUserId: null,
    guestTokenHash: 'guest-hash',
    ownerKey: 'g:guest-hash',
    currency: 'ARS',
    status: 'ABANDONED',
    lastActivityAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'token-1',
    cartId: 'cart-1',
    tenantId: 'tenant-1',
    used: false,
    expiresAt: new Date(Date.now() + HOUR_MS),
    cart: cartRow(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
    const sql = strings.join('');
    if (sql.includes('pg_advisory_xact_lock')) {
      return [];
    }
    if (sql.includes('FROM "abandon_tokens"')) {
      return [{ used: false, expiresAt: new Date(Date.now() + HOUR_MS) }];
    }
    return [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
  });
  mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
    callback({
      $queryRaw: mocks.queryRaw,
      abandonToken: mocks.abandonToken,
      cart: mocks.cart,
    }),
  );
});

describe('recupero de carrito invitado', () => {
  it('revalida el estado del carrito bajo lock antes de consumir el token', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) {
        return [];
      }
      return [{ id: 'cart-1', status: 'CONVERTED', storeId: 'store-1' }];
    });

    await expect(recoverCart(deps, store, TOKEN, null)).resolves.toEqual({
      result: 'UNAVAILABLE',
    });

    expect(mocks.abandonToken.updateMany).not.toHaveBeenCalled();
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
  });

  it('consume el token y rota la identidad anónima en una sola transacción', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.findFirst.mockResolvedValue(cartRow({ status: 'ACTIVE' }));

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('SUCCESS');
    if (result.result !== 'SUCCESS') {
      return;
    }
    expect(result.guestToken).toMatch(/^[0-9a-f]{64}$/);
    expect(mocks.abandonToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: hashAbandonToken(TOKEN) } }),
    );
    expect(mocks.abandonToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'token-1', used: false, expiresAt: { gt: expect.any(Date) } },
      data: { used: true },
    });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    expect((mocks.queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('')).toContain(
      'pg_advisory_xact_lock',
    );
    expect((mocks.queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join('')).toContain(
      'FOR UPDATE',
    );
    expect(mocks.cart.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'cart-1',
        tenantId: 'tenant-1',
        storeId: 'store-1',
        status: { in: ['ACTIVE', 'ABANDONED'] },
      },
      data: {
        status: 'ACTIVE',
        lastActivityAt: expect.any(Date),
        ownerUserId: null,
        guestTokenHash: hashAbandonToken(result.guestToken),
        ownerKey: `g:${hashAbandonToken(result.guestToken)}`,
      },
    });
  });

  it('tolera la carrera de consumo: si otro reclamo el token, devuelve USED', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 0 });
    mocks.queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) {
        return [];
      }
      if (sql.includes('FROM "abandon_tokens"')) {
        return [{ used: true, expiresAt: new Date(Date.now() + HOUR_MS) }];
      }
      return [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
    });

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('USED');
    expect(mocks.cart.updateMany).not.toHaveBeenCalled();
  });

  it('devuelve EXPIRED si el token vence mientras se adquiere el lock del carrito', async () => {
    vi.useFakeTimers();
    const initialTime = new Date('2026-12-17T12:00:00.000Z');
    const expiresAt = new Date(initialTime.getTime() + 1_000);
    const expiredAt = new Date(initialTime.getTime() + 2_000);
    vi.setSystemTime(initialTime);
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow({ expiresAt }));
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 0 });
    mocks.queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      const sql = strings.join('');
      if (sql.includes('pg_advisory_xact_lock')) {
        return [];
      }
      if (sql.includes('FROM "carts"')) {
        vi.setSystemTime(expiredAt);
        return [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
      }
      if (sql.includes('FROM "abandon_tokens"')) {
        return [{ used: false, expiresAt }];
      }
      return [];
    });

    try {
      const result = await recoverCart(deps, store, TOKEN, null, initialTime);

      expect(result.result).toBe('EXPIRED');
      expect(mocks.abandonToken.updateMany).toHaveBeenCalledTimes(1);
      expect(mocks.cart.updateMany).not.toHaveBeenCalled();
      const tokenLockSql = mocks.queryRaw.mock.calls
        .map(([strings]) => (strings as TemplateStringsArray).join(''))
        .find((sql) => sql.includes('FROM "abandon_tokens"'));
      expect(tokenLockSql).toContain('FOR UPDATE');
    } finally {
      vi.useRealTimers();
    }
  });

  it('revierte el consumo si el carrito dejo de ser recuperable', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 0 });

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('UNAVAILABLE');
    expect(mocks.cart.findFirst).not.toHaveBeenCalled();
  });
});

describe('carrito invitado con sesión iniciada', () => {
  it('asigna el carrito al usuario si no tiene otro vigente', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        cartRow({ ownerUserId: 'user-1', ownerKey: 'u:user-1', status: 'ACTIVE' }),
      );

    const result = await recoverCart(deps, store, TOKEN, 'user-1');

    expect(result.result).toBe('SUCCESS');
    if (result.result !== 'SUCCESS') {
      return;
    }
    expect(result.guestToken).toBe('');
    expect(mocks.cart.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'cart-1',
        tenantId: 'tenant-1',
        storeId: 'store-1',
        status: { in: ['ACTIVE', 'ABANDONED'] },
      },
      data: expect.objectContaining({
        ownerUserId: 'user-1',
        ownerKey: 'u:user-1',
        guestTokenHash: null,
      }),
    });
  });

  it('no consume el token ni pisa el carrito vigente del usuario', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.cart.findFirst.mockResolvedValue({ id: 'cart-user' });

    const result = await recoverCart(deps, store, TOKEN, 'user-1');

    expect(result.result).toBe('UNAVAILABLE');
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.abandonToken.updateMany).not.toHaveBeenCalled();
  });
});

describe('rechazos de recupero', () => {
  it('rechaza un token de otra tienda sin consumirlo', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ storeId: 'store-2' }) }),
    );

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('INVALID');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('rechaza un token de otro tenant sin consumirlo', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ tenantId: 'tenant-2' }) }),
    );

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('INVALID');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('rechaza un token cuyo tenant almacenado no coincide aunque el carrito sí coincida', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ tenantId: 'tenant-2', cart: cartRow({ tenantId: 'tenant-1' }) }),
    );

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('INVALID');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('devuelve USED sin volver a consumir un token ya usado', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow({ used: true }));

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('USED');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('devuelve EXPIRED sin consumir un token vencido', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ expiresAt: new Date(Date.now() - 1000) }),
    );

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('EXPIRED');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('no recupera un carrito EXPIRED ni CONVERTED', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ status: 'EXPIRED' }) }),
    );

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('UNAVAILABLE');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe('carritos de usuario', () => {
  it('no entrega datos sin sesión y no consume el token', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ ownerUserId: 'user-1' }) }),
    );

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('AUTH_REQUIRED');
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(cartRepo.setStatus).not.toHaveBeenCalled();
  });

  it('reactiva el carrito cuando la sesión coincide con el dueño', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ ownerUserId: 'user-1' }) }),
    );
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.findFirst.mockResolvedValue(cartRow({ ownerUserId: 'user-1', status: 'ACTIVE' }));

    const result = await recoverCart(deps, store, TOKEN, 'user-1');

    expect(result.result).toBe('SUCCESS');
    expect(mocks.abandonToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'token-1', used: false, expiresAt: { gt: expect.any(Date) } },
      data: { used: true },
    });
    expect(mocks.cart.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'cart-1',
        tenantId: 'tenant-1',
        storeId: 'store-1',
        ownerUserId: 'user-1',
        status: { in: ['ACTIVE', 'ABANDONED'] },
      },
      data: { status: 'ACTIVE', lastActivityAt: expect.any(Date) },
    });
  });

  it('no permite reutilizar un token consumido por un carrito de usuario', async () => {
    mocks.abandonToken.findUnique
      .mockResolvedValueOnce(tokenRow({ cart: cartRow({ ownerUserId: 'user-1' }) }))
      .mockResolvedValueOnce(tokenRow({ used: true, cart: cartRow({ ownerUserId: 'user-1' }) }));
    mocks.abandonToken.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.findFirst.mockResolvedValue(cartRow({ ownerUserId: 'user-1', status: 'ACTIVE' }));

    await expect(recoverCart(deps, store, TOKEN, 'user-1')).resolves.toMatchObject({
      result: 'SUCCESS',
    });

    await expect(recoverCart(deps, store, TOKEN, 'user-1')).resolves.toEqual({
      result: 'USED',
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it('no revive el carrito si el usuario ya tiene otro ACTIVE', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ ownerUserId: 'user-1' }) }),
    );
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.updateMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const result = await recoverCart(deps, store, TOKEN, 'user-1');

    expect(result.result).toBe('UNAVAILABLE');
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it('no reactiva el carrito de otro usuario', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ ownerUserId: 'user-1' }) }),
    );

    const result = await recoverCart(deps, store, TOKEN, 'user-2');

    expect(result.result).toBe('AUTH_REQUIRED');
    expect(cartRepo.setStatus).not.toHaveBeenCalled();
  });
});
