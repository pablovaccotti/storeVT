import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = {
  storeShippingConfig: { findUnique: vi.fn() },
  shippingZone: { findMany: vi.fn() },
  shippingRateRule: { findMany: vi.fn() },
};

const quoteDb = db as never;

import { AppError } from '../src/lib/errors.js';
import {
  getShippingQuote,
  isShippingQuoteExpired,
  requireShippingMethod,
  shippingTotalOf,
  type ShippingQuote,
} from '../src/modules/storefront/shipping-config.service.js';

const ADDRESS = {
  street: 'Av. Siempre Viva',
  number: '742',
  city: 'Lanús Oeste',
  province: 'Buenos Aires',
  postalCode: '1824',
};

function zone(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'zone-1',
    provinceCode: 'B',
    cityKey: 'LANUS OESTE',
    postalCodePrefix: '1824',
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    methods: [
      { method: 'local_delivery', price: { toString: () => '5000.00' } },
      { method: 'standard_shipping', price: { toString: () => '10000.00' } },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  db.storeShippingConfig.findUnique.mockResolvedValue(null);
  db.shippingZone.findMany.mockResolvedValue([]);
  db.shippingRateRule.findMany.mockResolvedValue([]);
});

describe('cotización de envíos', () => {
  it('ofrece retiro gratuito sin dirección ni consultar zonas', async () => {
    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'pickup',
      address: null,
    });

    expect(quote.coverage).toBe('COVERED');
    expect(quote.methods).toEqual([
      expect.objectContaining({ method: 'pickup', total: '0.00', zoneId: null }),
    ]);
    expect(quote.pickup.address).toBe('Molinedo 2502, Lanús Oeste');
    expect(db.shippingZone.findMany).not.toHaveBeenCalled();
  });

  it('cotiza la zona sin aplicar envío gratis aunque la configuración vieja lo habilite', async () => {
    db.storeShippingConfig.findUnique.mockResolvedValue({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: true,
      freeShippingThreshold: { toString: () => '80000.00' },
    });
    db.shippingZone.findMany.mockResolvedValue([zone()]);

    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '89000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(quote.coverage).toBe('COVERED');
    expect(quote.freeShipping).toEqual({
      enabled: false,
      threshold: null,
      applied: false,
    });
    expect(quote.methods.map((method) => method.total)).toEqual(['5000.00', '10000.00']);
    expect(quote.methods.map((method) => method.baseTotal)).toEqual(['5000.00', '10000.00']);
    expect(quote.methods.every((method) => method.freeShippingApplied === false)).toBe(true);
  });

  it('prioriza la zona más específica sobre la genérica de la provincia', async () => {
    db.shippingZone.findMany.mockResolvedValue([
      zone({
        id: 'generic',
        cityKey: '',
        postalCodePrefix: '',
        createdAt: new Date('2026-09-01T00:00:00.000Z'),
        methods: [{ method: 'standard_shipping', price: { toString: () => '15000.00' } }],
      }),
      zone({
        id: 'specific',
        methods: [{ method: 'standard_shipping', price: { toString: () => '10000.00' } }],
      }),
    ]);

    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(quote.coverage).toBe('COVERED');
    expect(quote.methods[0]).toMatchObject({ zoneId: 'specific', total: '10000.00' });
  });

  it('informa NOT_COVERED si ninguna zona coincide', async () => {
    db.shippingZone.findMany.mockResolvedValue([zone({ cityKey: 'AVELLANEDA' })]);

    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(quote.coverage).toBe('NOT_COVERED');
    expect(quote.methods).toEqual([]);
  });

  it('pide dirección para cotizar una entrega', async () => {
    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: null,
    });

    expect(quote.coverage).toBe('ADDRESS_REQUIRED');
  });

  it('no inventa tarifas si la tienda no tiene zonas activas', async () => {
    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(quote.coverage).toBe('RATES_UNAVAILABLE');
  });

  it('descarta tarifas cero o negativas aunque la fila exista', async () => {
    db.shippingZone.findMany.mockResolvedValue([
      zone({
        methods: [
          { method: 'local_delivery', price: { toString: () => '0.00' } },
          { method: 'standard_shipping', price: { toString: () => '-1.00' } },
        ],
      }),
    ]);

    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(db.shippingZone.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          methods: expect.objectContaining({
            where: { isActive: true, price: { gt: 0 } },
          }),
        }),
      }),
    );
    expect(quote.coverage).toBe('RATES_UNAVAILABLE');
    expect(quote.methods).toEqual([]);
  });

  it('no habilita envío gratis con un umbral cero', async () => {
    db.storeShippingConfig.findUnique.mockResolvedValue({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: true,
      freeShippingThreshold: { toString: () => '0.00' },
    });
    db.shippingZone.findMany.mockResolvedValue([zone()]);

    const quote = await getShippingQuote(quoteDb, {
      storeId: 'store-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(quote.freeShipping).toEqual({ enabled: false, threshold: null, applied: false });
    expect(quote.methods.map((method) => method.total)).toEqual(['5000.00', '10000.00']);
  });

  it('carga la logística del carrito solo si pertenece a la tienda y devuelve vacío genuino', async () => {
    const store = 'store-1';
    db.shippingZone.findMany.mockResolvedValue([zone()]);
    const cartFindFirst = vi.fn().mockResolvedValue({ id: 'cart-1' });
    const cartItemFindMany = vi.fn().mockResolvedValue([]);
    const cartDb = {
      ...db,
      cart: { findFirst: cartFindFirst },
      cartItem: { findMany: cartItemFindMany },
    } as never;

    const quote = await getShippingQuote(cartDb, {
      storeId: store,
      cartId: 'cart-1',
      subtotal: '1000.00',
      fulfillment: 'delivery',
      address: ADDRESS,
    });

    expect(quote.coverage).toBe('COVERED');
    expect(cartFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'cart-1', storeId: store } }),
    );
    expect(cartItemFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { cartId: 'cart-1' } }),
    );
  });

  it('no cotiza si el carrito no pertenece a la tienda o falta la logística', async () => {
    const cartItemFindMany = vi.fn();
    const foreignDb = {
      ...db,
      cart: { findFirst: vi.fn().mockResolvedValue(null) },
      cartItem: { findMany: cartItemFindMany },
    } as never;
    await expect(
      getShippingQuote(foreignDb, {
        storeId: 'store-1',
        cartId: 'cart-ajeno',
        subtotal: '1000.00',
        fulfillment: 'delivery',
        address: ADDRESS,
      }),
    ).rejects.toMatchObject({ status: 422, code: 'CART_INVALID' });
    expect(cartItemFindMany).not.toHaveBeenCalled();

    const missingDelegateDb = {
      storeShippingConfig: db.storeShippingConfig,
      shippingZone: db.shippingZone,
    } as never;
    await expect(
      getShippingQuote(missingDelegateDb, {
        storeId: 'store-1',
        cartId: 'cart-1',
        subtotal: '1000.00',
        fulfillment: 'delivery',
        address: ADDRESS,
      }),
    ).rejects.toMatchObject({ status: 503, code: 'SHIPPING_UNAVAILABLE' });

    db.shippingZone.findMany.mockResolvedValue([zone()]);
    const missingRulesDb = {
      storeShippingConfig: db.storeShippingConfig,
      shippingZone: db.shippingZone,
    } as never;
    await expect(
      getShippingQuote(missingRulesDb, {
        storeId: 'store-1',
        subtotal: '1000.00',
        fulfillment: 'delivery',
        address: ADDRESS,
      }),
    ).rejects.toMatchObject({ status: 503, code: 'SHIPPING_UNAVAILABLE' });
  });
});

describe('validación del método elegido', () => {
  const quote: ShippingQuote = {
    fulfillment: 'delivery',
    coverage: 'NOT_COVERED',
    methods: [],
    pickup: { address: 'x', hours: 'y', coordinationNote: 'z' },
    freeShipping: { enabled: false, threshold: null, applied: false },
  };

  it('rechaza un método fuera de cobertura con 422', () => {
    let error: unknown;
    try {
      requireShippingMethod(quote, 'pickup');
    } catch (err) {
      error = err;
    }

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 422, code: 'SHIPPING_NOT_COVERED' });
  });

  it('devuelve el total cotizado del método', () => {
    expect(
      shippingTotalOf(
        {
          ...quote,
          coverage: 'COVERED',
          methods: [
            {
              method: 'pickup',
              label: 'Retiro',
              total: '0.00',
              baseTotal: '0.00',
              freeShippingApplied: false,
              zoneId: null,
            },
          ],
        },
        'pickup',
      ),
    ).toBe('0.00');
  });
});

describe('vigencia de la cotización de envío', () => {
  it('considera expirada una cotización sin marca de tiempo (sesión previa a B7)', () => {
    const now = Date.UTC(2026, 11, 23, 12, 0, 0);
    expect(isShippingQuoteExpired(null, 15, now)).toBe(true);
    expect(isShippingQuoteExpired(undefined, 15, now)).toBe(true);
    expect(isShippingQuoteExpired(new Date('fecha-invalida'), 15, now)).toBe(true);
  });

  it('vence en el borde exacto del TTL y acepta cotizaciones vigentes', () => {
    const now = Date.UTC(2026, 11, 23, 12, 0, 0);
    expect(isShippingQuoteExpired(new Date(now - 15 * 60 * 1000), 15, now)).toBe(true);
    expect(isShippingQuoteExpired(new Date(now - 15 * 60 * 1000 + 1), 15, now)).toBe(false);
    // Un TTL inválido en la fila cae al default seguro de 15 minutos.
    expect(isShippingQuoteExpired(new Date(now - 14 * 60 * 1000), 0, now)).toBe(false);
    expect(isShippingQuoteExpired(new Date(now - 15 * 60 * 1000), 0, now)).toBe(true);
  });
});
