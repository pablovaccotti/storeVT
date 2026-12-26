import { describe, expect, it, vi } from 'vitest';
import type { ShippingRateRuleUpdateInput } from '@tienda-saas/validation';
import { AppError } from '../src/lib/errors.js';
import type { RequestContext } from '../src/lib/validation.js';
import type { IdentityRepository } from '../src/modules/identity/repository.js';
import type { ShippingRepository } from '../src/modules/shipping/repository.js';
import { updateShippingRateRule } from '../src/modules/shipping/service.js';

const CTX: RequestContext = { ip: null, userAgent: null };
const CREATED_AT = new Date('2026-12-20T10:00:00.000Z');
const UPDATED_AT = new Date('2026-12-25T11:00:00.000Z');

function existingRule(overrides: Record<string, unknown> = {}) {
  const money = (value: string | null) => (value === null ? null : { toString: () => value });
  return {
    id: 'rule-1',
    zoneId: 'zone-1',
    method: 'local_delivery',
    name: 'Tarifa original',
    strategy: 'FLAT',
    carrierCode: null,
    basePrice: money('5000.00'),
    pricePerKg: null,
    minPrice: money('6000.00'),
    minWeightGrams: null,
    maxWeightGrams: null,
    surcharge: null,
    estimatedDaysMin: 1,
    estimatedDaysMax: 3,
    priority: 0,
    isActive: true,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

function setup(existing = existingRule()) {
  const updateRateRuleInTx = vi.fn(async (_tx, _tenantId, _storeId, _ruleId, data) => ({
    ...existingRule(data),
    id: 'rule-1',
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
  }));
  const findZoneInTx = vi.fn().mockResolvedValue({ id: 'zone-1' });
  const repo = {
    runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
    findStoreForUpdate: vi.fn().mockResolvedValue({ id: 'store-1' }),
    findRateRuleForUpdate: vi.fn().mockResolvedValue(existing),
    findZoneInTx,
    updateRateRuleInTx,
  } as unknown as ShippingRepository;
  const insertAuditTx = vi.fn();
  const identity = { insertAuditTx } as unknown as IdentityRepository;
  return { repo, identity, findZoneInTx, updateRateRuleInTx, insertAuditTx };
}

describe('actualización parcial de tarifas de envío', () => {
  it('conserva los campos base omitidos y valida el estado fusionado dentro de la transacción', async () => {
    const { repo, identity, findZoneInTx, updateRateRuleInTx, insertAuditTx } = setup();

    const result = await updateShippingRateRule(
      repo,
      identity,
      'tenant-1',
      'store-1',
      'user-1',
      'rule-1',
      { name: 'Tarifa actualizada' } as unknown as ShippingRateRuleUpdateInput,
      CTX,
    );

    expect(repo.runTransaction).toHaveBeenCalledTimes(1);
    expect(findZoneInTx).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      'store-1',
      'zone-1',
    );
    expect(updateRateRuleInTx).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      'store-1',
      'rule-1',
      expect.objectContaining({
        zoneId: 'zone-1',
        method: 'local_delivery',
        name: 'Tarifa actualizada',
        strategy: 'FLAT',
        basePrice: '5000.00',
        minPrice: '6000.00',
      }),
    );
    expect(insertAuditTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'shipping.rate_updated',
        entityId: 'rule-1',
        metadata: expect.objectContaining({
          zoneId: 'zone-1',
          method: 'local_delivery',
          strategy: 'FLAT',
        }),
      }),
    );
    expect(result).toMatchObject({
      id: 'rule-1',
      zoneId: 'zone-1',
      name: 'Tarifa actualizada',
      strategy: 'FLAT',
      basePrice: '5000.00',
    });
  });

  it('permite limpiar un campo opcional con null explícito', async () => {
    const { repo, identity, updateRateRuleInTx } = setup();

    await updateShippingRateRule(
      repo,
      identity,
      'tenant-1',
      'store-1',
      'user-1',
      'rule-1',
      { minPrice: null } as unknown as ShippingRateRuleUpdateInput,
      CTX,
    );

    expect(updateRateRuleInTx).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      'store-1',
      'rule-1',
      expect.objectContaining({ minPrice: null, basePrice: '5000.00' }),
    );
  });

  it('rechaza el estado fusionado si el cambio de estrategia queda incoherente', async () => {
    const { repo, identity, updateRateRuleInTx, insertAuditTx } = setup();

    await expect(
      updateShippingRateRule(
        repo,
        identity,
        'tenant-1',
        'store-1',
        'user-1',
        'rule-1',
        { strategy: 'WEIGHT_RANGE', minWeightGrams: 1000 } as unknown as ShippingRateRuleUpdateInput,
        CTX,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(updateRateRuleInTx).not.toHaveBeenCalled();
    expect(insertAuditTx).not.toHaveBeenCalled();
  });

  it('busca la zona fusionada y no la zona omitida del pedido parcial', async () => {
    const existing = existingRule({ zoneId: 'zone-original' });
    const { repo, identity, findZoneInTx } = setup(existing);
    findZoneInTx.mockResolvedValueOnce(null);

    await expect(
      updateShippingRateRule(
        repo,
        identity,
        'tenant-1',
        'store-1',
        'user-1',
        'rule-1',
        { zoneId: 'zone-ajena' } as unknown as ShippingRateRuleUpdateInput,
        CTX,
      ),
    ).rejects.toBeInstanceOf(AppError);
    expect(findZoneInTx).toHaveBeenCalledWith(
      expect.anything(),
      'tenant-1',
      'store-1',
      'zone-ajena',
    );
  });
});
