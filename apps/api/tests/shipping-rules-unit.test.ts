import { createCipheriv, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  carrierConfigInputSchema,
  shipmentEventInputSchema,
  shipmentUpdateSchema,
  shippingRateRuleInputSchema,
  shippingSettingsSchema,
} from '@tienda-saas/validation';
import {
  CARRIER_CREDENTIALS_ENV,
  decryptCarrierCredentials,
  encryptCarrierCredentials,
  isCarrierEncryptionConfigured,
  readCarrierKey,
} from '../src/modules/shipping/carriers/credentials.js';
import { createPendingCarrierAdapter } from '../src/modules/shipping/carriers/pending-adapter.js';
import {
  centsOfText,
  evaluateRateRule,
  moneyOfCents,
  selectRateRule,
  summarizeLogistics,
  type LogisticsLine,
  type RateContext,
  type RateRuleShape,
} from '../src/modules/shipping/rate-engine.js';
import {
  SHIPMENT_STATUSES,
  allowedNextShipmentStatuses,
  canTransitionShipment,
} from '../src/modules/shipping/shipment-status.js';

const FULL_LINE: LogisticsLine = {
  quantity: 1,
  weightGrams: 150,
  heightMm: 100,
  widthMm: 100,
  depthMm: 100,
  specialHandling: null,
};

function rule(overrides: Partial<RateRuleShape> = {}): RateRuleShape {
  return {
    id: 'rule-a',
    name: 'Tarifa base',
    method: 'standard_shipping',
    strategy: 'FLAT',
    carrierCode: null,
    basePrice: '50.00',
    pricePerKg: null,
    minPrice: null,
    minWeightGrams: null,
    maxWeightGrams: null,
    surcharge: null,
    estimatedDaysMin: null,
    estimatedDaysMax: null,
    priority: 0,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function context(lines: LogisticsLine[], specialHandlingSurchargeCents = 0): RateContext {
  return {
    logistics: summarizeLogistics(lines, 5000),
    specialHandlingSurchargeCents,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('motor tarifario B7', () => {
  it('resume weight, dimensiones, volumétrico y billable en centavos', () => {
    const summary = summarizeLogistics([{ ...FULL_LINE, quantity: 2 }], 5000);
    expect(summary).toEqual({
      totalUnits: 2,
      totalWeightGrams: 300,
      volumetricWeightGrams: 400,
      billableWeightGrams: 400,
      missingWeight: false,
      missingDimensions: false,
      hasSpecialHandling: false,
      dimensions: { heightMm: 100, widthMm: 100, depthMm: 100 },
    });
    expect(centsOfText('12.34')).toBe(1234);
    expect(centsOfText('12.346')).toBe(1235);
    expect(centsOfText('-1')).toBeNull();
    expect(centsOfText('abc')).toBeNull();
    expect(moneyOfCents(1234)).toBe('12.34');
  });

  it('marca datos logísticos faltantes sin inventar peso ni dimensiones', () => {
    const summary = summarizeLogistics(
      [
        {
          quantity: 1,
          weightGrams: null,
          heightMm: 100,
          widthMm: 100,
          depthMm: null,
          specialHandling: 'FRAGILE',
        },
      ],
      5000,
    );
    expect(summary.totalWeightGrams).toBeNull();
    expect(summary.volumetricWeightGrams).toBeNull();
    expect(summary.billableWeightGrams).toBeNull();
    expect(summary.missingWeight).toBe(true);
    expect(summary.missingDimensions).toBe(true);
    expect(summary.hasSpecialHandling).toBe(true);
    expect(summary.dimensions).toBeNull();
  });

  it('nunca acepta una tarifa que lleve el envío a cero por configuración inválida', () => {
    const ctx = context([FULL_LINE]);
    expect(evaluateRateRule(rule({ basePrice: '0.00' }), ctx)).toEqual({
      kind: 'not_applicable',
      reason: 'RATE_CONFIG_INCOMPLETE',
    });
    expect(evaluateRateRule(rule({ basePrice: null }), ctx)).toEqual({
      kind: 'not_applicable',
      reason: 'RATE_CONFIG_INCOMPLETE',
    });
    expect(
      evaluateRateRule(
        rule({ strategy: 'PER_WEIGHT', basePrice: '0.00', pricePerKg: '10.00' }),
        ctx,
      ),
    ).toEqual({ kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' });
    expect(evaluateRateRule(rule({ strategy: 'PER_WEIGHT', pricePerKg: '0.00' }), ctx)).toEqual({
      kind: 'not_applicable',
      reason: 'RATE_CONFIG_INCOMPLETE',
    });
    expect(
      evaluateRateRule(
        rule({ strategy: 'VOLUMETRIC', basePrice: '10.00', pricePerKg: '0.00' }),
        ctx,
      ),
    ).toEqual({ kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' });
  });

  it('calcula FLAT, PER_WEIGHT, WEIGHT_RANGE y VOLUMETRIC con recargos y mínimo', () => {
    const ctx = context([FULL_LINE]);
    const flat = evaluateRateRule(rule({ basePrice: '50.00' }), ctx);
    expect(flat).toMatchObject({
      kind: 'ok',
      totalCents: 5000,
      baseTotalCents: 5000,
      surchargeCents: 0,
      strategy: 'FLAT',
    });

    const perWeight = evaluateRateRule(
      rule({
        strategy: 'PER_WEIGHT',
        basePrice: '10.00',
        pricePerKg: '20.00',
        surcharge: '1.50',
        minPrice: '30.00',
      }),
      context([{ ...FULL_LINE, weightGrams: 1500 }]),
    );
    expect(perWeight).toMatchObject({
      kind: 'ok',
      totalCents: 4150, // 1000 + 3000; el mínimo de 3000 no supera el cálculo; + 150 de recargo
      surchargeCents: 150,
    });
    const withMin = evaluateRateRule(
      rule({ strategy: 'FLAT', basePrice: '5.00', minPrice: '8.00', surcharge: '0.50' }),
      ctx,
    );
    expect(withMin).toMatchObject({
      kind: 'ok',
      totalCents: 850,
      baseTotalCents: 800,
      surchargeCents: 50,
    });

    const range = evaluateRateRule(
      rule({
        strategy: 'WEIGHT_RANGE',
        basePrice: '70.00',
        minWeightGrams: 1000,
        maxWeightGrams: 2000,
      }),
      context([{ ...FULL_LINE, weightGrams: 1500 }]),
    );
    expect(range).toMatchObject({ kind: 'ok', totalCents: 7000 });
    const outOfRange = evaluateRateRule(
      rule({
        strategy: 'WEIGHT_RANGE',
        basePrice: '70.00',
        minWeightGrams: 1000,
        maxWeightGrams: 2000,
      }),
      context([{ ...FULL_LINE, weightGrams: 2500 }]),
    );
    expect(outOfRange).toEqual({ kind: 'not_applicable', reason: 'WEIGHT_OUT_OF_RANGE' });

    const volumetric = evaluateRateRule(
      rule({ strategy: 'VOLUMETRIC', basePrice: '10.00', pricePerKg: '10.00' }),
      ctx,
    );
    // Volumétrico 200 g > peso real 150 g; 1000 + (200 * 1000 / 1000) = 1200
    expect(volumetric).toMatchObject({ kind: 'ok', totalCents: 1200 });
  });

  it('suma el recargo por manipulación especial de la tienda', () => {
    const ctx = context([{ ...FULL_LINE, specialHandling: 'FRAGILE_BULKY' }], 1000);
    const result = evaluateRateRule(rule({ basePrice: '50.00' }), ctx);
    expect(result).toMatchObject({ kind: 'ok', totalCents: 6000, surchargeCents: 1000 });
  });

  it('rechaza transportistas pendientes y falta de datos, y prioriza reglas válidas', () => {
    const ctx = context([{ ...FULL_LINE, weightGrams: null }]);
    expect(evaluateRateRule(rule({ carrierCode: 'andreani' }), ctx)).toEqual({
      kind: 'carrier_pending',
      carrierCode: 'andreani',
    });
    expect(
      selectRateRule([rule({ id: 'a', strategy: 'PER_WEIGHT', pricePerKg: '10.00' })], ctx),
    ).toEqual({ evaluation: null, reason: 'MISSING_LOGISTICS_DATA' });
    expect(selectRateRule([rule({ carrierCode: 'correo_argentino' })], ctx)).toEqual({
      evaluation: null,
      reason: 'CARRIER_NOT_CONFIGURED',
    });

    const good = context([FULL_LINE]);
    const selected = selectRateRule(
      [
        rule({ id: 'low', priority: 1, basePrice: '10.00' }),
        rule({ id: 'high', priority: 10, basePrice: '20.00' }),
        rule({ id: 'off', priority: 20, isActive: false, basePrice: '30.00' }),
      ],
      good,
    );
    expect(selected.evaluation).toMatchObject({ ruleId: 'high', totalCents: 2000 });
  });

  it('desempata reglas de igual prioridad por antigüedad y no por id', () => {
    const good = context([FULL_LINE]);
    const selected = selectRateRule(
      [
        rule({
          id: 'a-nueva',
          priority: 5,
          basePrice: '80.00',
          createdAt: new Date('2026-02-01T00:00:00.000Z'),
        }),
        rule({
          id: 'z-vieja',
          priority: 5,
          basePrice: '20.00',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
      ],
      good,
    );
    expect(selected.evaluation).toMatchObject({ ruleId: 'z-vieja', totalCents: 2000 });
  });
});

describe('transiciones de envío B7', () => {
  it('define un grafo controlado con estados terminales sin salida', () => {
    expect(SHIPMENT_STATUSES).toContain('PENDING_PREPARATION');
    expect(allowedNextShipmentStatuses('PENDING_PREPARATION')).toEqual([
      'PREPARING',
      'READY_TO_DISPATCH',
      'CANCELLED',
    ]);
    expect(canTransitionShipment('DISPATCHED', 'DELIVERED')).toBe(false);
    expect(canTransitionShipment('IN_TRANSIT', 'DELIVERED')).toBe(true);
    expect(canTransitionShipment('DELIVERED', 'CANCELLED')).toBe(false);
    expect(canTransitionShipment('CANCELLED', 'PREPARING')).toBe(false);
    expect(allowedNextShipmentStatuses('RETURNED')).toEqual([]);
    expect(allowedNextShipmentStatuses('DESCONOCIDO')).toEqual([]);
  });
});

describe('validación B7', () => {
  const rateBase = {
    zoneId: 'zone-1',
    method: 'standard_shipping',
    name: 'Tarifa',
    strategy: 'FLAT',
  };

  it('exige importes positivos según estrategia y permite tarifas de transportista sin precio', () => {
    expect(shippingRateRuleInputSchema.safeParse({ ...rateBase, basePrice: '10.00' }).success).toBe(
      true,
    );
    expect(shippingRateRuleInputSchema.safeParse({ ...rateBase, basePrice: '0.00' }).success).toBe(
      false,
    );
    expect(shippingRateRuleInputSchema.safeParse({ ...rateBase }).success).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        strategy: 'PER_WEIGHT',
        pricePerKg: '0.00',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        strategy: 'VOLUMETRIC',
        basePrice: '10.00',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        strategy: 'WEIGHT_RANGE',
        basePrice: '10.00',
        minWeightGrams: 2000,
        maxWeightGrams: 1000,
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        strategy: 'WEIGHT_RANGE',
        basePrice: '10.00',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        strategy: 'WEIGHT_RANGE',
        basePrice: '10.00',
        minWeightGrams: 1000,
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        strategy: 'WEIGHT_RANGE',
        basePrice: '10.00',
        minWeightGrams: 1000,
        maxWeightGrams: 2000,
      }).success,
    ).toBe(true);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        carrierCode: 'andreani',
        basePrice: '0.00',
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        carrierCode: 'andreani',
        minWeightGrams: 2000,
        maxWeightGrams: 1000,
      }).success,
    ).toBe(false);
    expect(
      shippingRateRuleInputSchema.safeParse({
        ...rateBase,
        basePrice: '10.00',
        pricePerKg: '0.00',
      }).success,
    ).toBe(false);
    const carrier = shippingRateRuleInputSchema.safeParse({
      ...rateBase,
      carrierCode: 'andreani',
    });
    expect(carrier.success).toBe(true);
    if (carrier.success) {
      expect(carrier.data.carrierCode).toBe('andreani');
      expect(carrier.data.isActive).toBe(true);
    }
  });

  it('rechaza envío gratis por política y URL de seguimiento insegura', () => {
    expect(
      shippingSettingsSchema.safeParse({
        pickupAddress: 'Retiro',
        pickupHours: null,
        freeShippingEnabled: true,
        freeShippingThreshold: '1000.00',
      }).success,
    ).toBe(false);
    expect(shipmentUpdateSchema.safeParse({ trackingUrl: 'javascript:alert(1)' }).success).toBe(
      false,
    );
    expect(
      shipmentUpdateSchema.safeParse({ trackingUrl: 'https://seguimiento.ejemplo/abc' }).success,
    ).toBe(true);
    expect(shipmentUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      shipmentEventInputSchema.safeParse({ status: 'DISPATCHED', occurredAt: 'ayer' }).success,
    ).toBe(false);
    expect(carrierConfigInputSchema.safeParse({ enabled: true }).success).toBe(true);
    const settingsBase = {
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    };
    const omittedProvince = shippingSettingsSchema.safeParse(settingsBase);
    expect(omittedProvince.success).toBe(true);
    if (omittedProvince.success) {
      expect(omittedProvince.data.originProvinceCode).toBeUndefined();
    }
    const clearedProvince = shippingSettingsSchema.safeParse({
      ...settingsBase,
      originProvinceCode: null,
    });
    expect(clearedProvince.success).toBe(true);
    if (clearedProvince.success) {
      expect(clearedProvince.data.originProvinceCode).toBeNull();
    }
  });
});

describe('credenciales de transportista', () => {
  it('cifra y descifra AES-256-GCM sin exponer secretos y falla sin clave', () => {
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, '');
    expect(readCarrierKey()).toBeNull();
    expect(isCarrierEncryptionConfigured()).toBe(false);
    expect(() => encryptCarrierCredentials({ token: 'secreto' })).toThrow();

    const key = 'a'.repeat(64);
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, key);
    expect(isCarrierEncryptionConfigured()).toBe(true);
    const ciphertext = encryptCarrierCredentials({ usuario: 'demo', clave: 'secreto' });
    expect(ciphertext.startsWith('v1:')).toBe(true);
    expect(ciphertext).not.toContain('secreto');
    expect(decryptCarrierCredentials(ciphertext)).toEqual({ usuario: 'demo', clave: 'secreto' });
    expect(encryptCarrierCredentials({ usuario: 'demo', clave: 'secreto' })).not.toBe(ciphertext);

    const adapter = createPendingCarrierAdapter('andreani', 'Andreani', ['usuario', 'clave']);
    expect(adapter.integrationStatus).toBe('PENDING_OFFICIAL_DOCUMENTATION');
    expect(adapter.credentialKeys).toEqual(['usuario', 'clave']);
    expect(adapter.capabilities).toEqual({ quoting: false, tracking: false, webhooks: false });
    expect(
      adapter.statusOf({
        provider: 'andreani',
        enabled: true,
        credentialsCiphertext: ciphertext,
        configuredAt: null,
      }),
    ).toMatchObject({ configured: true, credentialsSaved: true });
    expect(adapter.verifyWebhook({}, '')).toBe(false);
  });

  it('solo acepta claves de 32 bytes en hexadecimal o Base64 canónico', () => {
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, 'a'.repeat(63));
    expect(readCarrierKey()).toBeNull();
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, Buffer.alloc(31, 1).toString('base64'));
    expect(readCarrierKey()).toBeNull();
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, Buffer.alloc(32, 1).toString('base64'));
    expect(readCarrierKey()).toEqual(Buffer.alloc(32, 1));
    // Base64 sin padding: Buffer.from la decodificaba a 32 bytes, pero no es canónica.
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, Buffer.alloc(32, 1).toString('base64').replace(/=+$/, ''));
    expect(readCarrierKey()).toBeNull();
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, `${Buffer.alloc(32, 1).toString('base64')}*`);
    expect(readCarrierKey()).toBeNull();
  });

  it('rechaza cifrado alterado, formato inválido y valores no textuales sin filtrar secretos', () => {
    vi.stubEnv(CARRIER_CREDENTIALS_ENV, 'b'.repeat(64));
    const ciphertext = encryptCarrierCredentials({ usuario: 'demo', clave: 'secreto' });
    const [version, iv, tag, data] = ciphertext.split(':');

    const tamperedData = `${data.slice(0, -2)}${data.endsWith('AA') ? 'BB' : 'AA'}`;
    const tamperedTag = `${tag.slice(0, -2)}${tag.endsWith('AA') ? 'BB' : 'AA'}`;
    for (const broken of [
      `v2:${iv}:${tag}:${data}`,
      `v1::${tag}:${data}`,
      `v1:${Buffer.alloc(11).toString('base64')}:${tag}:${data}`,
      `v1:${iv}:${Buffer.alloc(15).toString('base64')}:${data}`,
      `v1:${iv}:${tag}:`,
      `v1:${iv}:${tag}:${tamperedData}`,
      `v1:${iv}:${tamperedTag}:${data}`,
      `v1:${iv.slice(0, -1)}:${tag}:${data}`,
    ]) {
      let message = '';
      try {
        decryptCarrierCredentials(broken);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).not.toBe('');
      expect(message).not.toContain('secreto');
      expect(message).not.toContain(data);
    }

    const tamperedBytes = Buffer.from(data, 'base64');
    tamperedBytes[0] = tamperedBytes[0]! ^ 1;
    const tampered = `${version}:${iv}:${tag}:${tamperedBytes.toString('base64')}`;
    expect(() => decryptCarrierCredentials(tampered)).toThrow('No se pudieron descifrar');

    const rawKey = Buffer.from('b'.repeat(64), 'hex');
    const rawIv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', rawKey, rawIv);
    const payload = Buffer.concat([
      cipher.update(JSON.stringify({ token: 123 }), 'utf8'),
      cipher.final(),
    ]);
    const nonText = [
      'v1',
      rawIv.toString('base64'),
      cipher.getAuthTag().toString('base64'),
      payload.toString('base64'),
    ].join(':');
    expect(() => decryptCarrierCredentials(nonText)).toThrow('Credenciales descifradas inválidas');
    expect(() => encryptCarrierCredentials({ token: 123 as unknown as string })).toThrow();
  });
});
