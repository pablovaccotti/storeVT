import type { CartStatus } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { requireRole } from '../src/modules/identity/auth.js';
import { AppError } from '../src/lib/errors.js';
import {
  getAbandonedSummary,
  listAbandonedCarts,
  recoveryViewOf,
  serializeAbandonedCart,
  type AbandonedCartListDeps,
  type AbandonedCartRow,
  type AbandonedOrderRow,
  type AbandonedSummaryDeps,
  type AbandonedTokenRow,
} from '../src/modules/abandoned/listing.js';
import { abandonedCartWhere } from '../src/modules/abandoned/repository.js';
import { ABANDONED_READ_ROLES } from '../src/modules/abandoned/routes.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

function cartRow(overrides: Partial<AbandonedCartRow> = {}): AbandonedCartRow {
  return {
    id: 'cart-1',
    status: 'ABANDONED' as CartStatus,
    lastActivityAt: new Date('2026-12-01T10:00:00.000Z'),
    ...overrides,
  };
}

function tokenRow(overrides: Partial<AbandonedTokenRow> = {}): AbandonedTokenRow {
  return {
    cartId: 'cart-1',
    used: false,
    expiresAt: new Date(NOW.getTime() + HOUR_MS),
    createdAt: new Date(NOW.getTime() - HOUR_MS),
    ...overrides,
  };
}

function orderRow(overrides: Partial<AbandonedOrderRow> = {}): AbandonedOrderRow {
  return {
    cartId: 'cart-1',
    id: 'order-1',
    status: 'PENDING',
    createdAt: new Date('2026-12-01T12:00:00.000Z'),
    ...overrides,
  };
}

function listDeps(overrides: Partial<AbandonedCartListDeps> = {}): AbandonedCartListDeps {
  return {
    count: vi.fn().mockResolvedValue(1),
    list: vi.fn().mockResolvedValue([cartRow()]),
    itemQuantities: vi.fn().mockResolvedValue([{ cartId: 'cart-1', quantity: 3 }]),
    tokens: vi.fn().mockResolvedValue([]),
    orders: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function summaryDeps(overrides: Partial<AbandonedSummaryDeps> = {}): AbandonedSummaryDeps {
  return {
    statusCounts: vi.fn().mockResolvedValue([
      { status: 'ACTIVE', count: 4 },
      { status: 'ABANDONED', count: 3 },
      { status: 'CONVERTED', count: 2 },
      { status: 'EXPIRED', count: 1 },
    ]),
    tokenCounts: vi.fn().mockResolvedValue({ active: 2, used: 3, expired: 1 }),
    cartsWithOrders: vi.fn().mockResolvedValue(5),
    ...overrides,
  };
}

describe('abandonedCartWhere', () => {
  it('aplica tenant, tienda, estado y período de última actividad', () => {
    const from = new Date('2026-11-01T00:00:00.000Z');
    const to = new Date('2026-11-30T23:59:59.999Z');
    expect(
      abandonedCartWhere({
        tenantId: 'tenant-1',
        storeId: 'store-1',
        status: 'ABANDONED',
        from,
        to,
      }),
    ).toEqual({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      status: 'ABANDONED',
      lastActivityAt: { gte: from, lte: to },
    });
  });

  it('no inventa un rango si no se envía período', () => {
    expect(
      abandonedCartWhere({
        tenantId: 'tenant-1',
        storeId: 'store-1',
        status: 'CONVERTED',
      }),
    ).toEqual({ tenantId: 'tenant-1', storeId: 'store-1', status: 'CONVERTED' });
  });
});

describe('listAbandonedCarts', () => {
  it('pagina y ordena por última actividad según el contrato', async () => {
    const deps = listDeps({ count: vi.fn().mockResolvedValue(25) });

    const result = await listAbandonedCarts(
      deps,
      'tenant-1',
      'store-1',
      { page: 2, pageSize: 10, status: 'ABANDONED' },
      NOW,
    );

    expect(deps.count).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      status: 'ABANDONED',
    });
    expect(deps.list).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      status: 'ABANDONED',
      skip: 10,
      take: 10,
    });
    expect(result).toMatchObject({ total: 25, page: 2, pageSize: 10 });
  });

  it('traslada el filtro de período como instantes ISO resueltos', async () => {
    const deps = listDeps();
    const from = new Date('2026-11-01T00:00:00.000Z');
    const to = new Date('2026-11-30T23:59:59.999Z');

    await listAbandonedCarts(
      deps,
      'tenant-1',
      'store-1',
      { page: 1, pageSize: 20, status: 'EXPIRED', from, to },
      NOW,
    );

    expect(deps.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'EXPIRED', from, to }),
    );
  });

  it('aísla por tenant y tienda aunque el carrito exista en otro comercio', async () => {
    const deps = listDeps();

    await listAbandonedCarts(
      deps,
      'tenant-a',
      'store-a',
      { page: 1, pageSize: 20, status: 'ABANDONED' },
      NOW,
    );

    expect(deps.count).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', storeId: 'store-a' }),
    );
    expect(deps.list).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', storeId: 'store-a' }),
    );
  });

  it('suma cantidades, elige el token vigente y adjunta el pedido más reciente', async () => {
    const deps = listDeps({
      itemQuantities: vi.fn().mockResolvedValue([
        { cartId: 'cart-1', quantity: 2 },
        { cartId: 'cart-1', quantity: 5 },
      ]),
      tokens: vi.fn().mockResolvedValue([
        tokenRow({
          used: true,
          createdAt: new Date(NOW.getTime() - 2 * HOUR_MS),
          expiresAt: new Date(NOW.getTime() - HOUR_MS),
        }),
        tokenRow({ createdAt: new Date(NOW.getTime() - HOUR_MS) }),
      ]),
      orders: vi
        .fn()
        .mockResolvedValue([
          orderRow({ id: 'order-old', createdAt: new Date('2026-11-01T00:00:00.000Z') }),
          orderRow({ id: 'order-new', createdAt: new Date('2026-12-01T00:00:00.000Z') }),
        ]),
    });

    const result = await listAbandonedCarts(
      deps,
      'tenant-1',
      'store-1',
      { page: 1, pageSize: 20, status: 'ABANDONED' },
      NOW,
    );

    expect(result.items[0]).toMatchObject({
      id: 'cart-1',
      itemCount: 7,
      recovery: { state: 'ACTIVE', expiresAt: new Date(NOW.getTime() + HOUR_MS).toISOString() },
      order: { id: 'order-new', status: 'PENDING' },
    });
  });

  it('no expone contacto, token ni hash en la respuesta', async () => {
    const row = {
      ...cartRow(),
      contactJson: { email: 'ana@example.test', phone: '1100000000' },
      guestTokenHash: 'hash-secreto',
    } as AbandonedCartRow;
    const deps = listDeps({ list: vi.fn().mockResolvedValue([row]) });

    const result = await listAbandonedCarts(
      deps,
      'tenant-1',
      'store-1',
      { page: 1, pageSize: 20, status: 'ABANDONED' },
      NOW,
    );

    expect(Object.keys(result.items[0] ?? {}).sort()).toEqual(
      ['id', 'itemCount', 'lastActivityAt', 'order', 'recovery', 'status'].sort(),
    );
    expect(JSON.stringify(result)).not.toContain('ana@example.test');
    expect(JSON.stringify(result)).not.toContain('1100000000');
    expect(JSON.stringify(result)).not.toContain('hash-secreto');
  });

  it('propaga el error del repositorio sin inventar una lista vacía', async () => {
    const deps = listDeps({ count: vi.fn().mockRejectedValue(new Error('db caída')) });

    await expect(
      listAbandonedCarts(
        deps,
        'tenant-1',
        'store-1',
        { page: 1, pageSize: 20, status: 'ABANDONED' },
        NOW,
      ),
    ).rejects.toThrow('db caída');
  });
});

describe('recoveryViewOf', () => {
  it('prioriza el token vigente', () => {
    expect(
      recoveryViewOf(
        [tokenRow({ used: true }), tokenRow({ createdAt: new Date(NOW.getTime() - 10_000) })],
        NOW,
      ),
    ).toEqual({ state: 'ACTIVE', expiresAt: new Date(NOW.getTime() + HOUR_MS).toISOString() });
  });

  it('informa utilizado si no hay vigente', () => {
    expect(
      recoveryViewOf([tokenRow({ used: true, expiresAt: new Date(NOW.getTime() - HOUR_MS) })], NOW),
    ).toEqual({
      state: 'USED',
      expiresAt: new Date(NOW.getTime() - HOUR_MS).toISOString(),
    });
  });

  it('informa vencido para un token no usado con vencimiento pasado', () => {
    expect(
      recoveryViewOf([tokenRow({ expiresAt: new Date(NOW.getTime() - HOUR_MS) })], NOW),
    ).toEqual({
      state: 'EXPIRED',
      expiresAt: new Date(NOW.getTime() - HOUR_MS).toISOString(),
    });
  });

  it('devuelve NONE sin tokens', () => {
    expect(recoveryViewOf([], NOW)).toEqual({ state: 'NONE', expiresAt: null });
  });
});

describe('serializeAbandonedCart', () => {
  it('serializa fechas ISO y un pedido ausente como null', () => {
    const result = serializeAbandonedCart(cartRow(), 0, [], null, NOW);
    expect(result).toEqual({
      id: 'cart-1',
      status: 'ABANDONED',
      lastActivityAt: '2026-12-01T10:00:00.000Z',
      itemCount: 0,
      recovery: { state: 'NONE', expiresAt: null },
      order: null,
    });
  });
});

describe('getAbandonedSummary', () => {
  it('cuenta por estado, tokens y carritos con pedidos en el mismo alcance', async () => {
    const deps = summaryDeps();

    const result = await getAbandonedSummary(deps, 'tenant-1', 'store-1', NOW);

    expect(result).toEqual({
      totalAbandoned: 3,
      byStatus: { ACTIVE: 4, ABANDONED: 3, CONVERTED: 2, EXPIRED: 1 },
      tokens: { active: 2, used: 3, expired: 1 },
      cartsWithOrders: 5,
    });
    expect(deps.statusCounts).toHaveBeenCalledWith('tenant-1', 'store-1');
    expect(deps.tokenCounts).toHaveBeenCalledWith('tenant-1', 'store-1', NOW);
    expect(deps.cartsWithOrders).toHaveBeenCalledWith('tenant-1', 'store-1');
  });

  it('devuelve ceros estables cuando no hay carritos', async () => {
    const deps = summaryDeps({
      statusCounts: vi.fn().mockResolvedValue([]),
      tokenCounts: vi.fn().mockResolvedValue({ active: 0, used: 0, expired: 0 }),
      cartsWithOrders: vi.fn().mockResolvedValue(0),
    });

    await expect(getAbandonedSummary(deps, 'tenant-1', 'store-1', NOW)).resolves.toEqual({
      totalAbandoned: 0,
      byStatus: { ACTIVE: 0, ABANDONED: 0, CONVERTED: 0, EXPIRED: 0 },
      tokens: { active: 0, used: 0, expired: 0 },
      cartsWithOrders: 0,
    });
  });

  it('propaga el error de agregación', async () => {
    const deps = summaryDeps({
      statusCounts: vi.fn().mockRejectedValue(new Error('agregación falló')),
    });

    await expect(getAbandonedSummary(deps, 'tenant-1', 'store-1', NOW)).rejects.toThrow(
      'agregación falló',
    );
  });
});

describe('autorización del panel de abandonados', () => {
  function runRole(role: string) {
    const next = vi.fn();
    requireRole(...ABANDONED_READ_ROLES)(
      { tenant: { tenantId: 'tenant-1', role, tenantStatus: 'ACTIVE' } } as never,
      {} as never,
      next,
    );
    return next;
  }

  it('permite OWNER y ADMIN', () => {
    expect(runRole('OWNER')).toHaveBeenCalledWith();
    expect(runRole('ADMIN')).toHaveBeenCalledWith();
  });

  it('rechaza STAFF con 403 FORBIDDEN', () => {
    const next = runRole('STAFF');
    const error = next.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
});
