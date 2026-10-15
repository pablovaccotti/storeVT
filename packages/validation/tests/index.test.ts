import { describe, expect, it } from 'vitest';
import {
  cartValidateSchema,
  categoryCreateSchema,
  categoryUpdateSchema,
  csvRowSchema,
  healthResponseSchema,
  loginSchema,
  membershipCreateSchema,
  movementQuerySchema,
  paginationSchema,
  productCreateSchema,
  productUpdateSchema,
  publicProductQuerySchema,
  registerSchema,
  stockAdjustSchema,
  stockInboundSchema,
  stockOutboundSchema,
  storeUpdateSchema,
  tenantCreateSchema,
  variantUpdateSchema,
} from '../src/index.js';

describe('paginationSchema', () => {
  it('aplica valores por defecto', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('rechaza página y tamaños inválidos', () => {
    expect(() => paginationSchema.parse({ page: 0 })).toThrow();
    expect(() => paginationSchema.parse({ pageSize: 101 })).toThrow();
  });
});

describe('healthResponseSchema', () => {
  it('acepta una respuesta de salud válida', () => {
    expect(
      healthResponseSchema.parse({ status: 'ok', version: '0.1.0', uptimeSeconds: 3, db: 'up' }),
    ).toBeDefined();
  });

  it('rechaza estados desconocidos', () => {
    expect(() =>
      healthResponseSchema.parse({
        status: 'fail',
        version: '0.1.0',
        uptimeSeconds: 3,
        db: 'up',
      }),
    ).toThrow();
  });
});

describe('registerSchema', () => {
  it('normaliza el email a minúsculas', () => {
    const parsed = registerSchema.parse({
      email: '  COMERCIO@Tienda.LOCAL ',
      password: 'contraseña-segura-123',
    });
    expect(parsed.email).toBe('comercio@tienda.local');
    expect(parsed.name).toBeUndefined();
  });

  it('rechaza email inválido y contraseña corta', () => {
    expect(() =>
      registerSchema.parse({ email: 'no-es-email', password: 'contraseña-segura-123' }),
    ).toThrow();
    expect(() => registerSchema.parse({ email: 'a@b.local', password: 'corta' })).toThrow();
  });
});

describe('loginSchema', () => {
  it('acepta credenciales con formato válido', () => {
    expect(loginSchema.parse({ email: 'a@b.local', password: 'cualquiera-123' })).toBeDefined();
  });

  it('rechaza contraseña vacía', () => {
    expect(() => loginSchema.parse({ email: 'a@b.local', password: '' })).toThrow();
  });
});

describe('tenantCreateSchema', () => {
  it('acepta nombre y slug válidos', () => {
    expect(tenantCreateSchema.parse({ name: 'Mi negocio', slug: 'mi-negocio' })).toEqual({
      name: 'Mi negocio',
      slug: 'mi-negocio',
    });
  });

  it('rechaza slugs inválidos', () => {
    expect(() => tenantCreateSchema.parse({ name: 'X', slug: 'Con Espacios!' })).toThrow();
    expect(() => tenantCreateSchema.parse({ name: 'X', slug: '-inicial' })).toThrow();
  });
});

describe('storeUpdateSchema', () => {
  it('exige al menos un campo', () => {
    expect(() => storeUpdateSchema.parse({})).toThrow();
    expect(storeUpdateSchema.parse({ status: 'INACTIVE' })).toEqual({ status: 'INACTIVE' });
  });

  it('rechaza estados desconocidos', () => {
    expect(() => storeUpdateSchema.parse({ status: 'ARCHIVED' })).toThrow();
  });
});

describe('membershipCreateSchema', () => {
  it('acepta roles del equipo y rechaza otros', () => {
    expect(membershipCreateSchema.parse({ email: 'a@b.local', role: 'STAFF' })).toBeDefined();
    expect(() =>
      membershipCreateSchema.parse({ email: 'a@b.local', role: 'PLATFORM_ADMIN' }),
    ).toThrow();
  });
});

describe('categoryCreateSchema', () => {
  it('aplica position e isActive por defecto', () => {
    expect(categoryCreateSchema.parse({ name: 'Cocina', slug: 'cocina' })).toEqual({
      name: 'Cocina',
      slug: 'cocina',
      position: 0,
      isActive: true,
    });
  });

  it('rechaza position negativa', () => {
    expect(() =>
      categoryCreateSchema.parse({ name: 'Cocina', slug: 'cocina', position: -1 }),
    ).toThrow();
  });
});

describe('categoryUpdateSchema', () => {
  it('acepta mover a raíz con parentId null', () => {
    expect(categoryUpdateSchema.parse({ parentId: null })).toEqual({ parentId: null });
  });

  it('exige al menos un campo', () => {
    expect(() => categoryUpdateSchema.parse({})).toThrow();
  });
});

const validVariant = {
  name: 'Blanco 110V',
  sku: 'VT-B-001',
  price: '1500.00',
  stock: 10,
};

describe('productCreateSchema', () => {
  it('acepta producto con variantes y normaliza importes', () => {
    const parsed = productCreateSchema.parse({
      name: 'Ventilador',
      slug: 'ventilador',
      variants: [validVariant],
    });
    expect(parsed.variants[0]?.price).toBe('1500.00');
    expect(parsed.status).toBe('DRAFT');
  });

  it('exige al menos una variante y rechaza importes inválidos', () => {
    expect(() => productCreateSchema.parse({ name: 'X', slug: 'x', variants: [] })).toThrow();
    expect(() =>
      productCreateSchema.parse({
        name: 'X',
        slug: 'x',
        variants: [{ ...validVariant, price: '10.001' }],
      }),
    ).toThrow();
    expect(() =>
      productCreateSchema.parse({
        name: 'X',
        slug: 'x',
        variants: [{ ...validVariant, price: '100', compareAtPrice: '50' }],
      }),
    ).toThrow();
  });
});

describe('variantUpdateSchema', () => {
  it('permite limpiar el precio de comparación con null', () => {
    expect(variantUpdateSchema.parse({ compareAtPrice: null })).toEqual({ compareAtPrice: null });
  });

  it('exige al menos un campo', () => {
    expect(() => variantUpdateSchema.parse({})).toThrow();
  });
});

describe('productUpdateSchema', () => {
  it('acepta despublicar y limpiar marca', () => {
    expect(productUpdateSchema.parse({ status: 'ARCHIVED', brand: null })).toEqual({
      status: 'ARCHIVED',
      brand: null,
    });
  });
});

describe('stockInboundSchema', () => {
  it('acepta entrada válida con clave de idempotencia', () => {
    expect(
      stockInboundSchema.parse({ variantId: 'abc', quantity: 5, idempotencyKey: 'clave-1234' }),
    ).toBeDefined();
  });

  it('rechaza cantidad cero o negativa', () => {
    expect(() => stockInboundSchema.parse({ variantId: 'abc', quantity: 0 })).toThrow();
    expect(() => stockInboundSchema.parse({ variantId: 'abc', quantity: -3 })).toThrow();
  });
});

describe('stockOutboundSchema', () => {
  it('exige motivo', () => {
    expect(() => stockOutboundSchema.parse({ variantId: 'abc', quantity: 1 })).toThrow();
    expect(
      stockOutboundSchema.parse({ variantId: 'abc', quantity: 1, reason: 'Merma' }),
    ).toBeDefined();
  });
});

describe('stockAdjustSchema', () => {
  it('exige objetivo no negativo y motivo', () => {
    expect(() =>
      stockAdjustSchema.parse({ variantId: 'abc', targetStock: -1, reason: 'X' }),
    ).toThrow();
    expect(() => stockAdjustSchema.parse({ variantId: 'abc', targetStock: 5 })).toThrow();
  });
});

describe('movementQuerySchema', () => {
  it('aplica paginación por defecto y acepta filtros', () => {
    expect(movementQuerySchema.parse({ type: 'INBOUND' })).toMatchObject({
      page: 1,
      pageSize: 20,
      type: 'INBOUND',
    });
  });
});

const validCsvRow = {
  product_name: 'Ventilador',
  product_slug: 'ventilador',
  description: '',
  brand: '',
  status: 'DRAFT',
  categories: '',
  variant_name: 'Blanca',
  variant_sku: 'VT-001',
  price: '1500.00',
  compare_at_price: '',
  stock: '10',
  low_stock_threshold: '',
  variant_attributes: '',
};

describe('csvRowSchema', () => {
  it('normaliza vacíos y aplica valores coherentes', () => {
    const parsed = csvRowSchema.parse(validCsvRow);
    expect(parsed.description).toBeUndefined();
    expect(parsed.stock).toBe(10);
  });

  it('rechaza fórmulas y saltos de línea', () => {
    expect(() => csvRowSchema.parse({ ...validCsvRow, product_name: '=CMD(x)' })).toThrow();
    expect(() => csvRowSchema.parse({ ...validCsvRow, description: 'línea1\nlínea2' })).toThrow();
  });

  it('rechaza importes con coma decimal', () => {
    expect(() => csvRowSchema.parse({ ...validCsvRow, price: '1.500,00' })).toThrow();
  });
});

describe('publicProductQuerySchema', () => {
  it('aplica valores por defecto sin estado', () => {
    const parsed = publicProductQuerySchema.parse({});
    expect(parsed).toMatchObject({ page: 1, pageSize: 20, search: '', order: 'newest' });
    expect(parsed).not.toHaveProperty('status');
  });
});

describe('cartValidateSchema', () => {
  it('acepta hasta 50 líneas con cantidades 1-99', () => {
    expect(
      cartValidateSchema.parse({ items: [{ variantId: 'v1', quantity: 2 }] }),
    ).toBeDefined();
    expect(() => cartValidateSchema.parse({ items: [] })).toThrow();
    expect(() => cartValidateSchema.parse({ items: [{ variantId: 'v1', quantity: 0 }] })).toThrow();
    expect(() =>
      cartValidateSchema.parse({
        items: Array.from({ length: 51 }, (_, i) => ({ variantId: `v${i}`, quantity: 1 })),
      }),
    ).toThrow();
  });
});
