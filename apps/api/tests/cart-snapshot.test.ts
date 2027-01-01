import { describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  buildCanonicalCartSnapshot,
  canonicalJson,
  cartSnapshotFingerprint,
  cartSnapshotMatchesRow,
  lockCartRow,
  type CanonicalCartLine,
  type CanonicalCartSnapshot,
  type CartSnapshotSource,
} from '../src/modules/shipping/cart-snapshot.js';

const CART: CartSnapshotSource = {
  id: 'cart-1',
  tenantId: 'tenant-1',
  storeId: 'store-1',
  currency: 'ARS',
  status: 'ACTIVE',
};

interface FakeVariant {
  id: string;
  productId: string;
  price: string;
  isActive: boolean;
  product: {
    status: string;
    weightGrams: number | null;
    heightMm: number | null;
    widthMm: number | null;
    depthMm: number | null;
    specialHandling: string | null;
  };
}

function line(overrides: Partial<CanonicalCartLine> = {}): CanonicalCartLine {
  return {
    productId: 'product-1',
    variantId: 'variant-1',
    quantity: 1,
    unitPrice: '120000.00',
    productStatus: 'PUBLISHED',
    variantActive: true,
    weightGrams: 1500,
    heightMm: 300,
    widthMm: 200,
    depthMm: 250,
    specialHandling: 'FRAGILE',
    ...overrides,
  };
}

function snapshot(overrides: Partial<CanonicalCartSnapshot> = {}): CanonicalCartSnapshot {
  return {
    version: 1,
    tenantId: 'tenant-1',
    storeId: 'store-1',
    cartId: 'cart-1',
    currency: 'ARS',
    cartStatus: 'ACTIVE',
    lines: [line()],
    ...overrides,
  };
}

function fakeDb(
  items: Array<{ productId: string; variantId: string; quantity: number }>,
  variants: FakeVariant[],
) {
  const calls: Array<{ model: string; args: unknown }> = [];
  const db = {
    cartItem: {
      findMany: async (args: unknown) => {
        calls.push({ model: 'cartItem', args });
        return items;
      },
    },
    productVariant: {
      findMany: async (args: unknown) => {
        calls.push({ model: 'productVariant', args });
        return variants;
      },
    },
  };
  return { db: db as unknown as Parameters<typeof buildCanonicalCartSnapshot>[0], calls };
}

describe('representación canónica del carrito', () => {
  it('canonicaliza claves de objetos recursivamente y conserva el orden de arreglos', () => {
    const a = canonicalJson({
      z: 1,
      a: { d: [3, { y: 2, x: 1 }], b: null },
      m: undefined,
    });
    const b = canonicalJson({
      a: { b: null, d: [3, { x: 1, y: 2 }] },
      m: undefined,
      z: 1,
    });

    expect(a).toBe(b);
    expect(a).toBe('{"a":{"b":null,"d":[3,{"x":1,"y":2}]},"m":null,"z":1}');
    expect(canonicalJson([{ b: 2, a: 1 }])).toBe('[{"a":1,"b":2}]');
    expect(canonicalJson(null)).toBe('null');
  });

  it('fingerprint SHA-256 es estable ante orden de propiedades y cambia con cada dato del carrito', () => {
    const base = cartSnapshotFingerprint(snapshot());
    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(base).toBe(cartSnapshotFingerprint(snapshot({ lines: [line()] })));

    const reordered: CanonicalCartSnapshot = {
      lines: [
        {
          specialHandling: 'FRAGILE',
          depthMm: 250,
          widthMm: 200,
          heightMm: 300,
          weightGrams: 1500,
          variantActive: true,
          productStatus: 'PUBLISHED',
          unitPrice: '120000.00',
          quantity: 1,
          variantId: 'variant-1',
          productId: 'product-1',
        },
      ],
      cartStatus: 'ACTIVE',
      currency: 'ARS',
      cartId: 'cart-1',
      storeId: 'store-1',
      tenantId: 'tenant-1',
      version: 1,
    };
    expect(cartSnapshotFingerprint(reordered)).toBe(base);

    const variants: CanonicalCartSnapshot[] = [
      snapshot({ lines: [line({ quantity: 2 })] }),
      snapshot({ lines: [line({ variantId: 'variant-2' })] }),
      snapshot({ lines: [line({ productId: 'product-2' })] }),
      snapshot({ lines: [line({ unitPrice: '120000.01' })] }),
      snapshot({ lines: [line({ productStatus: 'DRAFT' })] }),
      snapshot({ lines: [line({ variantActive: false })] }),
      snapshot({ lines: [line({ weightGrams: 1501 })] }),
      snapshot({ lines: [line({ heightMm: 301 })] }),
      snapshot({ lines: [line({ widthMm: 201 })] }),
      snapshot({ lines: [line({ depthMm: 251 })] }),
      snapshot({ lines: [line({ specialHandling: 'NONE' })] }),
      snapshot({ currency: 'USD' }),
      snapshot({ cartStatus: 'ABANDONED' }),
      snapshot({ tenantId: 'tenant-2' }),
      snapshot({ storeId: 'store-2' }),
      snapshot({ cartId: 'cart-2' }),
      snapshot({
        lines: [line(), line({ variantId: 'variant-2', productId: 'product-2' })],
      }),
    ];
    for (const changed of variants) {
      expect(cartSnapshotFingerprint(changed)).not.toBe(base);
    }
  });

  it('construye el snapshot desde PostgreSQL con líneas ordenadas, precio normalizado y faltantes explícitos', async () => {
    const { db, calls } = fakeDb(
      [
        { productId: 'product-1', variantId: 'variant-1', quantity: 5 },
        { productId: 'product-2', variantId: 'variant-2', quantity: 2 },
        { productId: 'product-3', variantId: 'variant-missing', quantity: 1 },
      ],
      [
        {
          id: 'variant-1',
          productId: 'product-1',
          price: '120000',
          isActive: true,
          product: {
            status: 'PUBLISHED',
            weightGrams: 1500,
            heightMm: 300,
            widthMm: 200,
            depthMm: 250,
            specialHandling: 'FRAGILE',
          },
        },
        {
          id: 'variant-2',
          productId: 'product-2',
          price: '99.5',
          isActive: false,
          product: {
            status: 'DRAFT',
            weightGrams: null,
            heightMm: null,
            widthMm: null,
            depthMm: null,
            specialHandling: null,
          },
        },
      ],
    );

    const built = await buildCanonicalCartSnapshot(db, CART);

    expect(built).toEqual({
      version: 1,
      tenantId: 'tenant-1',
      storeId: 'store-1',
      cartId: 'cart-1',
      currency: 'ARS',
      cartStatus: 'ACTIVE',
      lines: [
        {
          productId: 'product-1',
          variantId: 'variant-1',
          quantity: 5,
          unitPrice: '120000.00',
          productStatus: 'PUBLISHED',
          variantActive: true,
          weightGrams: 1500,
          heightMm: 300,
          widthMm: 200,
          depthMm: 250,
          specialHandling: 'FRAGILE',
        },
        {
          productId: 'product-2',
          variantId: 'variant-2',
          quantity: 2,
          unitPrice: '99.50',
          productStatus: 'DRAFT',
          variantActive: false,
          weightGrams: null,
          heightMm: null,
          widthMm: null,
          depthMm: null,
          specialHandling: null,
        },
        {
          productId: 'product-3',
          variantId: 'variant-missing',
          quantity: 1,
          unitPrice: null,
          productStatus: 'MISSING',
          variantActive: false,
          weightGrams: null,
          heightMm: null,
          widthMm: null,
          depthMm: null,
          specialHandling: null,
        },
      ],
    });
    expect(calls[0]).toEqual({
      model: 'cartItem',
      args: expect.objectContaining({
        where: { cartId: 'cart-1' },
        orderBy: [{ variantId: 'asc' }, { productId: 'asc' }],
      }),
    });
    expect(calls[1]).toEqual({
      model: 'productVariant',
      args: expect.objectContaining({
        where: { tenantId: 'tenant-1', id: { in: ['variant-1', 'variant-2', 'variant-missing'] } },
      }),
    });
  });

  it('no consulta variantes cuando el carrito está vacío y mantiene un snapshot canónico vacío', async () => {
    const { db, calls } = fakeDb([], []);
    const built = await buildCanonicalCartSnapshot(db, CART);

    expect(built.lines).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(cartSnapshotFingerprint(built)).toBe(cartSnapshotFingerprint(snapshot({ lines: [] })));
  });

  it('valida integridad del snapshot guardado y coincidencia exacta con el carrito actual', () => {
    const stored = snapshot();
    const fingerprint = cartSnapshotFingerprint(stored);
    const row = {
      cartSnapshotJson: stored as unknown as Prisma.JsonValue,
      cartFingerprint: fingerprint,
    };

    expect(cartSnapshotMatchesRow(row, snapshot())).toBe(true);
    expect(cartSnapshotMatchesRow(row, snapshot({ lines: [line({ quantity: 2 })] }))).toBe(false);
    expect(
      cartSnapshotMatchesRow({ cartSnapshotJson: null, cartFingerprint: fingerprint }, stored),
    ).toBe(false);
    expect(
      cartSnapshotMatchesRow(
        { cartSnapshotJson: stored as unknown as Prisma.JsonValue, cartFingerprint: null },
        stored,
      ),
    ).toBe(false);
    expect(
      cartSnapshotMatchesRow(
        {
          cartSnapshotJson: snapshot({
            lines: [line({ quantity: 5 })],
          }) as unknown as Prisma.JsonValue,
          cartFingerprint: fingerprint,
        },
        snapshot(),
      ),
    ).toBe(false);
    expect(
      cartSnapshotMatchesRow(
        {
          cartSnapshotJson: { ...stored, version: 2 } as unknown as Prisma.JsonValue,
          cartFingerprint: fingerprint,
        },
        snapshot(),
      ),
    ).toBe(false);
    expect(
      cartSnapshotMatchesRow(
        {
          cartSnapshotJson: 'no-es-objeto' as unknown as Prisma.JsonValue,
          cartFingerprint: fingerprint,
        },
        snapshot(),
      ),
    ).toBe(false);
  });

  it('bloquea la fila del carrito con FOR UPDATE dentro de la transacción', async () => {
    const calls: unknown[][] = [];
    const tx = {
      $queryRaw: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve([]);
      },
    } as unknown as Prisma.TransactionClient;

    await lockCartRow(tx, 'cart-1');

    expect(calls).toHaveLength(1);
    const template = calls[0]?.[0] as TemplateStringsArray;
    expect(template.join('?')).toContain('FROM "carts"');
    expect(template.join('?')).toContain('FOR UPDATE');
    expect(calls[0]?.[1]).toBe('cart-1');
  });
});
