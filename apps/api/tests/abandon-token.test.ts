import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartDeps } from '../src/modules/storefront/cart-service.js';
import type { CartRow } from '../src/modules/storefront/cart-repository.js';

const mocks = vi.hoisted(() => {
  const abandonToken = {
    findUnique: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  };
  const cart = {
    findFirst: vi.fn(),
    updateMany: vi.fn(),
  };
  const queryRaw = vi.fn();
  const transaction = vi.fn();
  return { abandonToken, cart, queryRaw, transaction };
});

vi.mock('../src/lib/prisma.js', () => ({
  requireDb: () => ({
    abandonToken: mocks.abandonToken,
    cart: mocks.cart,
    $queryRaw: mocks.queryRaw,
    $transaction: mocks.transaction,
  }),
}));

import {
  ensureAbandonedStatus,
  generateAbandonToken,
  validateAndConsumeAbandonToken,
} from '../src/modules/storefront/cart-service.js';
import { hashAbandonToken, newAbandonToken } from '../src/modules/identity/tokens.js';

const cartRepo = {
  findByIdForTenant: vi.fn(),
  findById: vi.fn(),
  setStatus: vi.fn(),
};
const deps = { cart: cartRepo } as unknown as CartDeps;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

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
    ...overrides,
  };
}

let baseCart: CartRow;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.abandonToken.count.mockResolvedValue(0);
  mocks.queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
    const sql = strings.join('');
    if (sql.includes('pg_advisory_xact_lock')) {
      return [];
    }
    if (sql.includes('FROM "carts"')) {
      return [{ id: 'cart-1', status: 'ABANDONED', storeId: 'store-1' }];
    }
    return [];
  });
  mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
    callback({
      abandonToken: mocks.abandonToken,
      cart: mocks.cart,
      $queryRaw: mocks.queryRaw,
    }),
  );
  baseCart = cartRow();
  cartRepo.findByIdForTenant.mockResolvedValue(baseCart);
  mocks.cart.findFirst.mockResolvedValue(baseCart);
});

describe('generación de tokens de abandono', () => {
  it('genera 256 bits y persiste solo el hash, con vencimiento de 24 h', async () => {
    mocks.abandonToken.create.mockResolvedValue({});
    const before = Date.now();

    const token = await generateAbandonToken(deps, 'cart-1', 'tenant-1');

    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    const lockSql = (mocks.queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('');
    expect(lockSql).toContain('pg_advisory_xact_lock');
    const cartSql = (mocks.queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join('');
    expect(cartSql).toContain('FROM "carts"');
    expect(cartSql).toContain('FOR SHARE');
    expect(mocks.abandonToken.updateMany).toHaveBeenCalledWith({
      where: { cartId: 'cart-1', tenantId: 'tenant-1', used: false },
      data: { used: true },
    });
    expect(mocks.abandonToken.create).toHaveBeenCalledTimes(1);
    const call = mocks.abandonToken.create.mock.calls[0] as
      | [
          {
            data: {
              tokenHash: string;
              cartId: string;
              tenantId: string;
              used: boolean;
              expiresAt: Date;
            };
          },
        ]
      | undefined;
    expect(call).toBeDefined();
    const data = call![0].data;
    expect(data.tokenHash).toBe(hashAbandonToken(token));
    expect(data.tokenHash).not.toBe(token);
    expect(data.cartId).toBe('cart-1');
    expect(data.tenantId).toBe('tenant-1');
    expect(data.used).toBe(false);
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + DAY_MS - 1000);
    expect(data.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + DAY_MS + 1000);
  });

  it('rechaza generar un token para un carrito de otro tenant', async () => {
    cartRepo.findByIdForTenant.mockResolvedValue(null);

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-2')).rejects.toMatchObject({
      status: 404,
      code: 'CART_NOT_FOUND',
    });
    expect(mocks.abandonToken.updateMany).not.toHaveBeenCalled();
    expect(mocks.abandonToken.create).not.toHaveBeenCalled();
  });

  it('traduce la violación de FK si el carrito desaparece durante la generación', async () => {
    mocks.abandonToken.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('FK', {
        code: 'P2003',
        clientVersion: 'test',
      }),
    );

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-1')).rejects.toMatchObject({
      status: 404,
      code: 'CART_NOT_FOUND',
    });
  });

  it('no oculta errores que no sean de clave foránea', async () => {
    const failure = new Error('fallo de conexión');
    mocks.abandonToken.create.mockRejectedValue(failure);

    await expect(generateAbandonToken(deps, 'cart-1', 'tenant-1')).rejects.toBe(failure);
  });

  it('genera hashes determinísticos y tokens aleatorios distintos', () => {
    const first = newAbandonToken();
    const second = newAbandonToken();
    expect(first).not.toBe(second);
    expect(hashAbandonToken(first)).toBe(hashAbandonToken(first));
    expect(hashAbandonToken(first)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('consumo de tokens de abandono', () => {
  it('consume el token y reactiva el carrito con alcance por tenant', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 1 });

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toEqual({ result: 'SUCCESS', cart: baseCart });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    expect((mocks.queryRaw.mock.calls[0]?.[0] as TemplateStringsArray).join('')).toContain(
      'pg_advisory_xact_lock',
    );
    const cartLockSql = (mocks.queryRaw.mock.calls[1]?.[0] as TemplateStringsArray).join('');
    expect(cartLockSql).toContain('FOR UPDATE');
    expect(mocks.abandonToken.updateMany).toHaveBeenCalled();
    expect(mocks.cart.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'cart-1',
        tenantId: 'tenant-1',
        status: { in: ['ACTIVE', 'ABANDONED'] },
      },
      data: { status: 'ACTIVE', lastActivityAt: expect.any(Date) },
    });
  });

  it('rechaza un token de otro tenant sin consumirlo', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow({ tenantId: 'tenant-2' }));

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toMatchObject({ result: 'INVALID' });
    expect(mocks.abandonToken.updateMany).not.toHaveBeenCalled();
    expect(mocks.cart.updateMany).not.toHaveBeenCalled();
  });

  it('rechaza un token de otro carrito sin consumirlo', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow({ cartId: 'cart-2' }));

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toMatchObject({ result: 'INVALID' });
    expect(mocks.abandonToken.updateMany).not.toHaveBeenCalled();
  });

  it('devuelve EXPIRED sin consumir un token vencido', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(
      tokenRow({ expiresAt: new Date(Date.now() - 1000) }),
    );

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toMatchObject({ result: 'EXPIRED' });
    expect(mocks.abandonToken.updateMany).not.toHaveBeenCalled();
  });

  it('devuelve USED sin reactivar cuando el token ya fue consumido', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow({ used: true }));

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toMatchObject({ result: 'USED' });
    expect(mocks.cart.updateMany).not.toHaveBeenCalled();
  });

  it('tolera la carrera de consumo: solo una solicitud reclama el token', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany.mockResolvedValue({ count: 0 });

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toMatchObject({ result: 'INVALID' });
    expect(mocks.cart.updateMany).not.toHaveBeenCalled();
  });

  it('no reactiva un carrito EXPIRED o CONVERTED y revierte el consumo', async () => {
    mocks.abandonToken.findUnique.mockResolvedValue(tokenRow());
    mocks.abandonToken.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    mocks.cart.updateMany.mockResolvedValue({ count: 0 });

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toMatchObject({ result: 'INVALID' });
    expect(mocks.abandonToken.updateMany).toHaveBeenCalledTimes(2);
    expect(mocks.abandonToken.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'token-1' },
      data: { used: false },
    });
    expect(mocks.cart.findFirst).not.toHaveBeenCalled();
  });

  it('no toca la base si el carrito indicado no existe en el tenant', async () => {
    cartRepo.findByIdForTenant.mockResolvedValue(null);

    const result = await validateAndConsumeAbandonToken(deps, 'hash-1', 'cart-1', 'tenant-1');

    expect(result).toEqual({ result: 'INVALID', reason: 'Carrito no encontrado' });
    expect(mocks.abandonToken.findUnique).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe('estado efectivo y persistencia perezosa', () => {
  it('marca ABANDONED tras 24 h sin actividad', async () => {
    const old = cartRow({
      status: 'ACTIVE',
      lastActivityAt: new Date(Date.now() - 25 * HOUR_MS),
    });
    cartRepo.findById.mockResolvedValue(old);
    cartRepo.setStatus.mockResolvedValue({ ...old, status: 'ABANDONED' });

    const status = await ensureAbandonedStatus(deps, 'cart-1');

    expect(status).toBe('ABANDONED');
    expect(cartRepo.setStatus).toHaveBeenCalledWith('cart-1', 'ABANDONED', expect.any(Date));
  });

  it('persiste EXPIRED tras 30 días sin actividad', async () => {
    const old = cartRow({
      status: 'ABANDONED',
      lastActivityAt: new Date(Date.now() - 31 * DAY_MS),
    });
    cartRepo.findById.mockResolvedValue(old);
    cartRepo.setStatus.mockResolvedValue({ ...old, status: 'EXPIRED' });

    const status = await ensureAbandonedStatus(deps, 'cart-1');

    expect(status).toBe('EXPIRED');
    expect(cartRepo.setStatus).toHaveBeenCalledWith('cart-1', 'EXPIRED', expect.any(Date));
  });

  it('devuelve NONE sin inventar un estado si el carrito no existe', async () => {
    cartRepo.findById.mockResolvedValue(null);

    await expect(ensureAbandonedStatus(deps, 'cart-1')).resolves.toBe('NONE');
    expect(cartRepo.setStatus).not.toHaveBeenCalled();
  });
});
