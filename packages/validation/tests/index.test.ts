import { describe, expect, it } from 'vitest';
import {
  abandonedCartQuerySchema,
  abandonedScanSchema,
  adminOrderCancelSchema,
  adminOrderFilterSchema,
  adminOrderQuerySchema,
  adminOrderStatusChangeSchema,
  adminOrderTransferRejectSchema,
  auditLogExportQuerySchema,
  auditLogQuerySchema,
  cartRecoverSchema,
  cartValidateSchema,
  categoryCreateSchema,
  categoryUpdateSchema,
  checkoutContactSchema,
  csvRowSchema,
  healthResponseSchema,
  readinessResponseSchema,
  loginSchema,
  membershipCreateSchema,
  membershipOwnershipTransferSchema,
  membershipRoleUpdateSchema,
  movementQuerySchema,
  notificationResolutionSchema,
  operationsReportQuerySchema,
  paginationSchema,
  productCreateSchema,
  productUpdateSchema,
  publicProductQuerySchema,
  registerSchema,
  shippingCoveragePreviewSchema,
  shippingRateRuleInputSchema,
  shippingRateRuleUpdateSchema,
  shippingSettingsSchema,
  storePaymentSettingsInputSchema,
  shippingZoneInputSchema,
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

describe('readinessResponseSchema', () => {
  it('acepta readiness y not_ready con base arriba o abajo', () => {
    expect(readinessResponseSchema.parse({ status: 'ready', version: '0.1.0', db: 'up' })).toEqual({
      status: 'ready',
      version: '0.1.0',
      db: 'up',
    });
    expect(
      readinessResponseSchema.parse({ status: 'not_ready', version: '0.1.0', db: 'down' }),
    ).toEqual({ status: 'not_ready', version: '0.1.0', db: 'down' });
  });

  it('rechaza estados o versiones inválidas', () => {
    expect(() =>
      readinessResponseSchema.parse({ status: 'ok', version: '0.1.0', db: 'up' }),
    ).toThrow();
    expect(() =>
      readinessResponseSchema.parse({ status: 'ready', version: '', db: 'up' }),
    ).toThrow();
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

  it('acepta solo la lista controlada de apariencias', () => {
    expect(storeUpdateSchema.parse({ themePreset: 'storevt' })).toEqual({
      themePreset: 'storevt',
    });
    expect(storeUpdateSchema.parse({ themePreset: 'emerald' }).themePreset).toBe('emerald');
    expect(storeUpdateSchema.parse({ themePreset: 'amber' }).themePreset).toBe('amber');
    expect(() => storeUpdateSchema.parse({ themePreset: 'css-libre' })).toThrow();
  });
});

describe('membershipCreateSchema', () => {
  it('acepta ADMIN y STAFF, pero no crea otro OWNER', () => {
    expect(membershipCreateSchema.parse({ email: 'a@b.local', role: 'STAFF' })).toBeDefined();
    expect(membershipCreateSchema.parse({ email: 'a@b.local', role: 'ADMIN' })).toBeDefined();
    expect(() => membershipCreateSchema.parse({ email: 'a@b.local', role: 'OWNER' })).toThrow();
    expect(() =>
      membershipCreateSchema.parse({ email: 'a@b.local', role: 'PLATFORM_ADMIN' }),
    ).toThrow();
  });
});

describe('membershipRoleUpdateSchema', () => {
  it('admite ADMIN y STAFF, pero no transfiere la propiedad', () => {
    expect(membershipRoleUpdateSchema.parse({ role: 'ADMIN' })).toEqual({ role: 'ADMIN' });
    expect(membershipRoleUpdateSchema.parse({ role: 'STAFF' })).toEqual({ role: 'STAFF' });
    expect(() => membershipRoleUpdateSchema.parse({ role: 'OWNER' })).toThrow();
  });
});

describe('membershipOwnershipTransferSchema', () => {
  it('exige un email válido como confirmación', () => {
    expect(membershipOwnershipTransferSchema.parse({ email: '  NUEVO@B.LOCAL ' })).toEqual({
      email: 'nuevo@b.local',
    });
    expect(() => membershipOwnershipTransferSchema.parse({})).toThrow();
    expect(() => membershipOwnershipTransferSchema.parse({ email: 'no-es-email' })).toThrow();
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

const validShippingZone = {
  name: 'CABA',
  provinceCode: 'C',
  city: 'CABA',
  postalCodePrefix: '',
  isActive: false,
  methods: [],
};

describe('shippingZoneInputSchema', () => {
  it('rechaza una ciudad que se normaliza a vacía', () => {
    expect(() =>
      shippingZoneInputSchema.parse({ ...validShippingZone, city: '!!! ...' }),
    ).toThrow();
    expect(shippingZoneInputSchema.parse({ ...validShippingZone, city: 'Lanús' })).toBeDefined();
    expect(shippingZoneInputSchema.parse({ ...validShippingZone, city: null })).toBeDefined();
  });

  it('solo admite tarifas almacenadas mayores a cero', () => {
    const method = { method: 'local_delivery' as const, price: '0.00', isActive: false };
    expect(() =>
      shippingZoneInputSchema.parse({ ...validShippingZone, methods: [method] }),
    ).toThrow();
    expect(() =>
      shippingZoneInputSchema.parse({
        ...validShippingZone,
        methods: [{ ...method, price: '10.00' }],
      }),
    ).toBeDefined();
    expect(() =>
      shippingZoneInputSchema.parse({
        ...validShippingZone,
        methods: [{ method: 'local_delivery', price: null, isActive: true }],
      }),
    ).toThrow();
  });
});

describe('shippingCoveragePreviewSchema', () => {
  it('acepta la misma dirección mínima que el checkout', () => {
    expect(
      shippingCoveragePreviewSchema.parse({
        province: 'B',
        city: 'Lanús Oeste',
        postalCode: '1824',
      }),
    ).toEqual({ province: 'B', city: 'Lanús Oeste', postalCode: '1824' });
  });

  it('rechaza provincia o ciudad vacías y códigos postales demasiado cortos', () => {
    expect(() =>
      shippingCoveragePreviewSchema.parse({ province: '', city: 'Lanús', postalCode: '1824' }),
    ).toThrow('La provincia es obligatoria');
    expect(() =>
      shippingCoveragePreviewSchema.parse({ province: 'B', city: ' ', postalCode: '1824' }),
    ).toThrow('La ciudad es obligatoria');
    expect(() =>
      shippingCoveragePreviewSchema.parse({ province: 'B', city: 'Lanús', postalCode: '18' }),
    ).toThrow('El código postal no es válido');
  });
});

describe('shippingSettingsSchema', () => {
  it('rechaza habilitar envío gratis aunque tenga un umbral positivo', () => {
    const base = {
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: true,
      freeShippingThreshold: '50000.00',
    };
    expect(() => shippingSettingsSchema.parse(base)).toThrow(
      'El envío gratis no está disponible por política comercial.',
    );
  });

  it('normaliza el envío gratis a deshabilitado y sin umbral', () => {
    const parsed = shippingSettingsSchema.parse({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: '50000.00',
    });
    expect(parsed).toMatchObject({
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    });
  });
});

describe('shippingRateRuleInputSchema y shippingRateRuleUpdateSchema', () => {
  const ruleBase = {
    zoneId: 'zone-1',
    method: 'standard_shipping' as const,
    name: 'Tarifa',
    strategy: 'FLAT' as const,
  };

  it('crea con valores por defecto y convierte omitidos en null', () => {
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        strategy: 'WEIGHT_RANGE',
        basePrice: '10.00',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        strategy: 'WEIGHT_RANGE',
        basePrice: '10.00',
        minWeightGrams: 1000,
        maxWeightGrams: 2000,
      }).success,
    ).toBe(true);

    const own = shippingRateRuleInputSchema.parse({ ...ruleBase, basePrice: '10.00' });
    expect(own).toMatchObject({
      carrierCode: null,
      basePrice: '10.00',
      pricePerKg: null,
      minPrice: null,
      minWeightGrams: null,
      maxWeightGrams: null,
      surcharge: null,
      estimatedDaysMin: null,
      estimatedDaysMax: null,
      priority: 0,
      isActive: true,
    });

    const carrier = shippingRateRuleInputSchema.parse({
      ...ruleBase,
      carrierCode: 'andreani',
    });
    expect(carrier.carrierCode).toBe('andreani');
    expect(carrier.basePrice).toBeNull();
    expect(carrier.estimatedDaysMin).toBeNull();
  });

  it('acepta null explícito y valores informados con validación estricta', () => {
    const parsed = shippingRateRuleInputSchema.parse({
      ...ruleBase,
      carrierCode: '',
      basePrice: '25.50',
      pricePerKg: null,
      minPrice: null,
      minWeightGrams: '100',
      maxWeightGrams: 5000,
      surcharge: '0.00',
      estimatedDaysMin: '1',
      estimatedDaysMax: 3,
      priority: '7',
      isActive: false,
    });
    expect(parsed).toMatchObject({
      carrierCode: null,
      basePrice: '25.50',
      pricePerKg: null,
      minPrice: null,
      minWeightGrams: 100,
      maxWeightGrams: 5000,
      surcharge: '0.00',
      estimatedDaysMin: 1,
      estimatedDaysMax: 3,
      priority: 7,
      isActive: false,
    });
  });

  it('rechaza decimales en enteros, no numéricos y valores fuera de rango', () => {
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        basePrice: '10.00',
        priority: '1.5',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        basePrice: '10.00',
        priority: 'abc',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        basePrice: '10.00',
        estimatedDaysMin: '1.5',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        basePrice: '10.00',
        estimatedDaysMax: 366,
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        basePrice: '10.00',
        minWeightGrams: -1,
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...ruleBase,
        basePrice: '10,00',
      }).success,
    ).toBe(false);
  });

  it('en actualización parcial conserva los campos omitidos como undefined', () => {
    const parsed = shippingRateRuleUpdateSchema.parse(ruleBase);
    expect(parsed.carrierCode).toBeUndefined();
    expect(parsed.basePrice).toBeUndefined();
    expect(parsed.pricePerKg).toBeUndefined();
    expect(parsed.minPrice).toBeUndefined();
    expect(parsed.minWeightGrams).toBeUndefined();
    expect(parsed.maxWeightGrams).toBeUndefined();
    expect(parsed.surcharge).toBeUndefined();
    expect(parsed.estimatedDaysMin).toBeUndefined();
    expect(parsed.estimatedDaysMax).toBeUndefined();
    expect(parsed.priority).toBeUndefined();
    expect(parsed.isActive).toBeUndefined();
  });

  it('en actualización parcial distingue null explícito de valor informado', () => {
    const cleared = shippingRateRuleUpdateSchema.parse({
      ...ruleBase,
      carrierCode: null,
      basePrice: null,
      pricePerKg: null,
      minPrice: null,
      minWeightGrams: null,
      maxWeightGrams: null,
      surcharge: null,
      estimatedDaysMin: null,
      estimatedDaysMax: null,
    });
    expect(cleared).toMatchObject({
      carrierCode: null,
      basePrice: null,
      pricePerKg: null,
      minPrice: null,
      minWeightGrams: null,
      maxWeightGrams: null,
      surcharge: null,
      estimatedDaysMin: null,
      estimatedDaysMax: null,
    });
    expect(cleared.priority).toBeUndefined();
    expect(cleared.isActive).toBeUndefined();

    const updated = shippingRateRuleUpdateSchema.parse({
      ...ruleBase,
      carrierCode: 'correo_argentino',
      basePrice: '20.00',
      pricePerKg: '5.50',
      minPrice: '1.00',
      minWeightGrams: '10',
      maxWeightGrams: '2000',
      surcharge: '3.00',
      estimatedDaysMin: '2',
      estimatedDaysMax: '4',
      priority: '-5',
      isActive: false,
    });
    expect(updated).toMatchObject({
      carrierCode: 'correo_argentino',
      basePrice: '20.00',
      pricePerKg: '5.50',
      minPrice: '1.00',
      minWeightGrams: 10,
      maxWeightGrams: 2000,
      surcharge: '3.00',
      estimatedDaysMin: 2,
      estimatedDaysMax: 4,
      priority: -5,
      isActive: false,
    });
  });

  it('en actualización parcial rechaza valores informados inválidos', () => {
    expect(
      shippingRateRuleUpdateSchema.safeParse({
        ...ruleBase,
        basePrice: '0.00',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleUpdateSchema.safeParse({
        ...ruleBase,
        minWeightGrams: '12.5',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleUpdateSchema.safeParse({
        ...ruleBase,
        priority: 'abc',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleUpdateSchema.safeParse({
        ...ruleBase,
        priority: 1001,
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleUpdateSchema.safeParse({
        ...ruleBase,
        carrierCode: 'desconocido',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleUpdateSchema.safeParse({
        ...ruleBase,
        minWeightGrams: 200,
        maxWeightGrams: 100,
      }).success,
    ).toBe(false);
  });
});

describe('storePaymentSettingsInputSchema', () => {
  it('normaliza textos opcionales y exige al menos un método habilitado', () => {
    const parsed = storePaymentSettingsInputSchema.parse({
      cashEnabled: false,
      transferEnabled: true,
      transferAlias: '  alias.demo  ',
      transferHolder: '   ',
      transferInstructions: null,
    });
    expect(parsed).toEqual({
      cashEnabled: false,
      transferEnabled: true,
      transferAlias: 'alias.demo',
      transferHolder: null,
      transferInstructions: null,
    });
    expect(() =>
      storePaymentSettingsInputSchema.parse({
        cashEnabled: false,
        transferEnabled: false,
        transferAlias: null,
        transferHolder: null,
        transferInstructions: null,
      }),
    ).toThrow('Habilitá al menos un método de pago');
  });

  it('rechaza campos demasiado largos o de tipo inválido', () => {
    expect(() =>
      storePaymentSettingsInputSchema.parse({
        cashEnabled: true,
        transferEnabled: true,
        transferAlias: 'a'.repeat(121),
        transferHolder: null,
        transferInstructions: null,
      }),
    ).toThrow();
    expect(() =>
      storePaymentSettingsInputSchema.parse({
        cashEnabled: 'true',
        transferEnabled: true,
        transferAlias: null,
        transferHolder: null,
        transferInstructions: null,
      }),
    ).toThrow();
  });
});

describe('cartValidateSchema', () => {
  it('acepta hasta 50 líneas con cantidades 1-99', () => {
    expect(cartValidateSchema.parse({ items: [{ variantId: 'v1', quantity: 2 }] })).toBeDefined();
    expect(() => cartValidateSchema.parse({ items: [] })).toThrow();
    expect(() => cartValidateSchema.parse({ items: [{ variantId: 'v1', quantity: 0 }] })).toThrow();
    expect(() =>
      cartValidateSchema.parse({
        items: Array.from({ length: 51 }, (_, i) => ({ variantId: `v${i}`, quantity: 1 })),
      }),
    ).toThrow();
  });
});

describe('cartRecoverSchema', () => {
  it('acepta solo un token hexadecimal de 64 caracteres', () => {
    expect(cartRecoverSchema.parse({ token: 'a'.repeat(64) })).toEqual({ token: 'a'.repeat(64) });
    expect(() => cartRecoverSchema.parse({ token: 'a'.repeat(63) })).toThrow();
    expect(() => cartRecoverSchema.parse({ token: 'Z'.repeat(64) })).toThrow();
    expect(() => cartRecoverSchema.parse({})).toThrow();
  });
});

describe('abandonedScanSchema', () => {
  it('aplica un lote por defecto y acota el máximo', () => {
    expect(abandonedScanSchema.parse(undefined)).toEqual({ limit: 50 });
    expect(abandonedScanSchema.parse({})).toEqual({ limit: 50 });
    expect(abandonedScanSchema.parse({ limit: '10' })).toEqual({ limit: 10 });
    expect(() => abandonedScanSchema.parse({ limit: 0 })).toThrow();
    expect(() => abandonedScanSchema.parse({ limit: 101 })).toThrow();
  });
});

describe('notificationResolutionSchema', () => {
  it('solo acepta FAILED con un motivo suficientemente explícito', () => {
    expect(
      notificationResolutionSchema.parse({
        outcome: 'FAILED',
        reason: 'El proveedor confirmó que no aceptó el mensaje',
      }),
    ).toEqual({
      outcome: 'FAILED',
      reason: 'El proveedor confirmó que no aceptó el mensaje',
    });
    expect(() =>
      notificationResolutionSchema.parse({ outcome: 'SENT', reason: 'x'.repeat(20) }),
    ).toThrow();
    expect(() =>
      notificationResolutionSchema.parse({ outcome: 'FAILED', reason: 'corto' }),
    ).toThrow();
  });
});

describe('abandonedCartQuerySchema', () => {
  it('aplica estado abandonado y paginación por defecto', () => {
    expect(abandonedCartQuerySchema.parse({})).toEqual({
      status: 'ABANDONED',
      page: 1,
      pageSize: 20,
    });
  });

  it('acepta estado y período ISO con offset', () => {
    expect(
      abandonedCartQuerySchema.parse({
        status: 'CONVERTED',
        from: '2026-11-01T00:00:00.000Z',
        to: '2026-11-30T23:59:59.999Z',
        page: '2',
        pageSize: '10',
      }),
    ).toEqual({
      status: 'CONVERTED',
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-11-30T23:59:59.999Z'),
      page: 2,
      pageSize: 10,
    });
  });

  it('rechaza estados desconocidos, rangos invertidos y páginas inválidas', () => {
    expect(() => abandonedCartQuerySchema.parse({ status: 'DELETED' })).toThrow();
    expect(() =>
      abandonedCartQuerySchema.parse({
        from: '2026-12-02T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow();
    expect(() => abandonedCartQuerySchema.parse({ page: 0 })).toThrow();
    expect(() => abandonedCartQuerySchema.parse({ pageSize: 101 })).toThrow();
  });
});

describe('operationsReportQuerySchema', () => {
  it('acepta un período ISO y normaliza la tienda opcional', () => {
    expect(
      operationsReportQuerySchema.parse({
        from: '2026-11-01T00:00:00.000Z',
        to: '2026-11-30T23:59:59.999Z',
        storeId: '  store-1  ',
      }),
    ).toEqual({
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-11-30T23:59:59.999Z'),
      storeId: 'store-1',
    });
  });

  it('exige ambas fechas ISO con offset', () => {
    expect(() => operationsReportQuerySchema.parse({})).toThrow();
    expect(() =>
      operationsReportQuerySchema.parse({
        from: '2026-11-01T00:00:00.000Z',
      }),
    ).toThrow();
    expect(() =>
      operationsReportQuerySchema.parse({
        from: '2026-11-01',
        to: '2026-11-30T23:59:59.999Z',
      }),
    ).toThrow();
  });

  it('rechaza un rango invertido o sin duración', () => {
    expect(() =>
      operationsReportQuerySchema.parse({
        from: '2026-12-02T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow();
    expect(() =>
      operationsReportQuerySchema.parse({
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow();
  });

  it('acepta hasta 90 días y rechaza un día más', () => {
    expect(
      operationsReportQuerySchema.parse({
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-04-01T00:00:00.000Z',
      }),
    ).toMatchObject({
      from: new Date('2026-01-01T00:00:00.000Z'),
      to: new Date('2026-04-01T00:00:00.000Z'),
    });
    expect(() =>
      operationsReportQuerySchema.parse({
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-04-01T00:00:00.001Z',
      }),
    ).toThrow();
  });

  it('rechaza una tienda vacía', () => {
    expect(() =>
      operationsReportQuerySchema.parse({
        from: '2026-11-01T00:00:00.000Z',
        to: '2026-11-30T23:59:59.999Z',
        storeId: '   ',
      }),
    ).toThrow();
  });
});

describe('checkoutContactSchema', () => {
  const base = { name: 'Ana Gómez', email: 'ana@mail.com', phone: '1100000000' };

  it('trata el consentimiento como opcional y estrictamente booleano', () => {
    expect(checkoutContactSchema.parse(base).recoveryOptIn).toBeUndefined();
    expect(checkoutContactSchema.parse({ ...base, recoveryOptIn: true }).recoveryOptIn).toBe(true);
    expect(checkoutContactSchema.parse({ ...base, recoveryOptIn: false }).recoveryOptIn).toBe(
      false,
    );
    expect(() => checkoutContactSchema.parse({ ...base, recoveryOptIn: 'true' })).toThrow();
  });
});

describe('acciones administrativas de pedidos', () => {
  it('exige un motivo de cancelación de al menos 3 caracteres', () => {
    expect(adminOrderCancelSchema.parse({ reason: '  Pago no recibido  ' })).toEqual({
      reason: 'Pago no recibido',
    });
    expect(() => adminOrderCancelSchema.parse({})).toThrow();
    expect(() => adminOrderCancelSchema.parse({ reason: '  si  ' })).toThrow();
    expect(() => adminOrderCancelSchema.parse({ reason: 'x'.repeat(301) })).toThrow();
  });

  it('solo acepta estados objetivo del avance administrativo', () => {
    for (const status of ['CONFIRMED', 'PREPARING', 'SHIPPED', 'DELIVERED'] as const) {
      expect(adminOrderStatusChangeSchema.parse({ status })).toEqual({ status });
    }
    expect(adminOrderStatusChangeSchema.parse({ status: 'SHIPPED', reason: 'Despachado' })).toEqual(
      { status: 'SHIPPED', reason: 'Despachado' },
    );
    for (const status of ['PENDING', 'CANCELLED', 'REFUNDED', 'UNKNOWN']) {
      expect(() => adminOrderStatusChangeSchema.parse({ status })).toThrow();
    }
  });

  it('exige motivo para rechazar una transferencia', () => {
    expect(adminOrderTransferRejectSchema.parse({ reason: 'Comprobante inválido' })).toEqual({
      reason: 'Comprobante inválido',
    });
    expect(() => adminOrderTransferRejectSchema.parse({})).toThrow();
  });
});

describe('filtros administrativos de pedidos', () => {
  it('acepta búsqueda por cliente y un rango de fechas ISO', () => {
    const parsed = adminOrderQuerySchema.parse({
      search: '  Ana  ',
      from: '2026-11-01T03:00:00.000Z',
      to: '2026-11-30T02:59:59.999Z',
    });
    expect(parsed.search).toBe('Ana');
    expect(parsed.from).toBeInstanceOf(Date);
    expect(parsed.from?.toISOString()).toBe('2026-11-01T03:00:00.000Z');
    expect(parsed.to?.toISOString()).toBe('2026-11-30T02:59:59.999Z');
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
  });

  it('rechaza búsquedas demasiado cortas o largas', () => {
    expect(() => adminOrderQuerySchema.parse({ search: 'A' })).toThrow();
    expect(() => adminOrderQuerySchema.parse({ search: 'x'.repeat(101) })).toThrow();
  });

  it('rechaza fechas sin offset o inválidas', () => {
    expect(() => adminOrderQuerySchema.parse({ from: '2026-11-01' })).toThrow();
    expect(() => adminOrderQuerySchema.parse({ to: 'no-es-fecha' })).toThrow();
  });

  it('rechaza un rango invertido', () => {
    expect(() =>
      adminOrderQuerySchema.parse({
        from: '2026-11-30T00:00:00.000Z',
        to: '2026-11-01T00:00:00.000Z',
      }),
    ).toThrow();
  });

  it('reutiliza los filtros acotados para la exportación CSV', () => {
    const parsed = adminOrderFilterSchema.parse({
      status: 'DELIVERED',
      search: 'ana',
      from: '2026-11-01T03:00:00.000Z',
    });
    expect(parsed).toMatchObject({ status: 'DELIVERED', search: 'ana' });
    expect(parsed.from).toBeInstanceOf(Date);
    expect(() =>
      adminOrderFilterSchema.parse({
        from: '2026-11-30T00:00:00.000Z',
        to: '2026-11-01T00:00:00.000Z',
      }),
    ).toThrow();
  });
});

describe('filtros de auditoría', () => {
  it('acepta acción y rango ISO con paginación por defecto', () => {
    const parsed = auditLogQuerySchema.parse({
      action: '  order.exported  ',
      from: '2026-11-01T03:00:00.000Z',
      to: '2026-11-30T02:59:59.999Z',
    });
    expect(parsed.action).toBe('order.exported');
    expect(parsed.from).toBeInstanceOf(Date);
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
  });

  it('la exportación reutiliza los filtros sin paginación', () => {
    const parsed = auditLogExportQuerySchema.parse({
      action: ' order.exported ',
      from: '2026-11-01T03:00:00.000Z',
      to: '2026-11-30T02:59:59.999Z',
    });
    expect(parsed).toEqual({
      action: 'order.exported',
      from: new Date('2026-11-01T03:00:00.000Z'),
      to: new Date('2026-11-30T02:59:59.999Z'),
    });
    expect(() =>
      auditLogExportQuerySchema.parse({
        from: '2026-11-30T00:00:00.000Z',
        to: '2026-11-01T00:00:00.000Z',
      }),
    ).toThrow();
  });

  it('rechaza acciones vacías, fechas sin offset y rangos invertidos', () => {
    expect(() => auditLogQuerySchema.parse({ action: '   ' })).toThrow();
    expect(() => auditLogQuerySchema.parse({ action: 'x'.repeat(101) })).toThrow();
    expect(() => auditLogQuerySchema.parse({ from: '2026-11-01' })).toThrow();
    expect(() =>
      auditLogQuerySchema.parse({
        from: '2026-11-30T00:00:00.000Z',
        to: '2026-11-01T00:00:00.000Z',
      }),
    ).toThrow();
  });
});
