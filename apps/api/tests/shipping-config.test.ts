import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  nodeEnv: 'production' as 'development' | 'test' | 'production',
}));

vi.mock('../src/lib/prisma.js', () => ({
  requireDb: () => ({
    storeShippingConfig: { findUnique: mocks.findUnique },
  }),
}));

vi.mock('../src/config/env.js', () => ({
  getEnv: () => ({ NODE_ENV: mocks.nodeEnv }),
}));

import { AppError } from '../src/lib/errors.js';
import {
  getShippingRates,
  getShippingTotal,
  getStoreShippingConfig,
} from '../src/modules/storefront/shipping-config.service.js';

const CONFIG = {
  pickupTotal: { toString: () => '0.00' },
  localDeliveryTotal: { toString: () => '5000.00' },
  standardShippingTotal: { toString: () => '10000.00' },
};

async function caught(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (err) {
    return err;
  }
  throw new Error('Se esperaba un error');
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.nodeEnv = 'production';
});

describe('configuración de envíos', () => {
  it('lee las tres tarifas de la tienda y resuelve el método', async () => {
    mocks.findUnique.mockResolvedValue(CONFIG);

    await expect(getStoreShippingConfig('store-1')).resolves.toEqual({
      pickupTotal: 0,
      localDeliveryTotal: 5000,
      standardShippingTotal: 10000,
    });
    await expect(getShippingTotal('store-1', 'pickup')).resolves.toBe(0);
    await expect(getShippingTotal('store-1', 'local_delivery')).resolves.toBe(5000);
    await expect(getShippingTotal('store-1', 'standard_shipping')).resolves.toBe(10000);
    expect(mocks.findUnique).toHaveBeenCalledWith({ where: { storeId: 'store-1' } });
  });

  it('conserva importes con dos decimales', async () => {
    mocks.findUnique.mockResolvedValue({
      pickupTotal: { toString: () => '1500.75' },
      localDeliveryTotal: { toString: () => '0.10' },
      standardShippingTotal: { toString: () => '9999.99' },
    });

    await expect(getShippingTotal('store-1', 'pickup')).resolves.toBe(1500.75);
    await expect(getShippingTotal('store-1', 'local_delivery')).resolves.toBe(0.1);
  });

  it('rechaza con 503 en producción si la tienda no tiene configuración', async () => {
    mocks.findUnique.mockResolvedValue(null);

    const error = await caught(() => getShippingTotal('store-1', 'pickup'));

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 503, code: 'SHIPPING_UNAVAILABLE' });
  });

  it('usa valores provisionales solo en desarrollo o pruebas', async () => {
    mocks.findUnique.mockResolvedValue(null);
    mocks.nodeEnv = 'test';

    await expect(getStoreShippingConfig('store-1')).resolves.toEqual({
      pickupTotal: 0,
      localDeliveryTotal: 5000,
      standardShippingTotal: 10000,
    });

    mocks.nodeEnv = 'development';
    await expect(getShippingTotal('store-1', 'standard_shipping')).resolves.toBe(10000);
  });

  it('rechaza un método desconocido con 422', async () => {
    mocks.findUnique.mockResolvedValue(CONFIG);

    const error = await caught(() => getShippingTotal('store-1', 'drone'));

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 422, code: 'SHIPPING_METHOD_INVALID' });
  });

  it('formatea las tarifas con moneda explícita para la UI', async () => {
    mocks.findUnique.mockResolvedValue(CONFIG);

    await expect(getShippingRates('store-1')).resolves.toEqual({
      pickup: expect.stringMatching(/^ARS 0[.,]00$/),
      localDelivery: expect.stringMatching(/^ARS 5[.,]000[.,]00$/),
      standardShipping: expect.stringMatching(/^ARS 10[.,]000[.,]00$/),
    });
  });
});
