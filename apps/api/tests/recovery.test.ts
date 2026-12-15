import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartDeps } from '../src/modules/storefront/cart-service.js';
import type { CartRow } from '../src/modules/storefront/cart-repository.js';

const mocks = vi.hoisted(() => {
  const abandonToken = { findUnique: vi.fn(), updateMany: vi.fn() };
  const cart = { updateMany: vi.fn(), findFirst: vi.fn() };
  const transaction = vi.fn();
  return { abandonToken, cart, transaction };
});

vi.mock('../src/lib/prisma.js', () => ({
  requireDb: () => ({
    abandonToken: mocks.abandonToken,
    cart: mocks.cart,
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
  mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
    callback({ abandonToken: mocks.abandonToken, cart: mocks.cart }),
  );
});

describe('recupero de carrito invitado', () => {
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

    const result = await recoverCart(deps, store, TOKEN, null);

    expect(result.result).toBe('USED');
    expect(mocks.cart.updateMany).not.toHaveBeenCalled();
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
    mocks.cart.findFirst.mockResolvedValue(
      cartRow({ ownerUserId: 'user-1', status: 'ACTIVE' }),
    );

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
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ cart: cartRow({ ownerUserId: 'user-1' }) }),
    );
    mocks.abandonToken.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    mocks.cart.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.findFirst.mockResolvedValue(
      cartRow({ ownerUserId: 'user-1', status: 'ACTIVE' }),
    );

    await expect(recoverCart(deps, store, TOKEN, 'user-1')).resolves.toMatchObject({
      result: 'SUCCESS',
    });

    await expect(recoverCart(deps, store, TOKEN, 'user-1')).resolves.toEqual({
      result: 'USED',
    });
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
