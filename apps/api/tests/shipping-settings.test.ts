import { describe, expect, it, vi } from 'vitest';
import {
  FREE_SHIPPING_DISABLED_MESSAGE,
  type ShippingSettingsInput,
} from '@tienda-saas/validation';
import { AppError } from '../src/lib/errors.js';
import { getShippingAdmin, updateShippingSettings } from '../src/modules/shipping/service.js';
import type { ShippingRepository } from '../src/modules/shipping/repository.js';
import type { IdentityRepository } from '../src/modules/identity/repository.js';
import type { RequestContext } from '../src/lib/validation.js';

function fakeRepo(overrides: Record<string, unknown> = {}): ShippingRepository {
  const merged = {
    findStore: vi.fn().mockResolvedValue({ id: 'store-1', name: 'Tienda' }),
    findStoreForUpdate: vi.fn().mockResolvedValue({ id: 'store-1', name: 'Tienda' }),
    findConfig: vi.fn().mockResolvedValue(null),
    listZones: vi.fn().mockResolvedValue([]),
    upsertConfigInTx: vi.fn(),
    runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
    ...overrides,
  };
  return {
    ...merged,
    findConfigInTx: merged.findConfig,
  } as unknown as ShippingRepository;
}

function fakeIdentity() {
  return {
    insertAudit: vi.fn(),
    insertAuditTx: vi.fn(),
  } as unknown as IdentityRepository;
}

describe('configuración administrativa de envíos', () => {
  it('normaliza a deshabilitado un envío gratis legado al leer', async () => {
    const repo = fakeRepo({
      findConfig: vi.fn().mockResolvedValue({
        pickupAddress: 'Retiro',
        pickupHours: null,
        freeShippingEnabled: true,
        freeShippingThreshold: { toString: () => '80000.00' },
      }),
    });

    const admin = await getShippingAdmin(repo, 'tenant-1', 'store-1');

    expect(admin.settings).toEqual({
      pickupAddress: 'Retiro',
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
      shippingEnabled: true,
      pickupEnabled: true,
      pickupInstructions: null,
      originAddress: null,
      originCity: null,
      originProvinceCode: null,
      originPostalCode: null,
      volumetricDivisor: 5000,
      quoteTtlMinutes: 15,
      specialHandlingSurcharge: null,
    });
  });

  it('rechaza habilitar envío gratis antes de persistir', async () => {
    const upsertConfigInTx = vi.fn();
    const repo = fakeRepo({ upsertConfigInTx });
    const identity = fakeIdentity();
    const ctx: RequestContext = { ip: null, userAgent: null };

    await expect(
      updateShippingSettings(
        repo,
        identity,
        'tenant-1',
        'store-1',
        'user-1',
        {
          pickupAddress: null,
          pickupHours: null,
          freeShippingEnabled: true,
          freeShippingThreshold: '50000.00',
        } as unknown as ShippingSettingsInput,
        ctx,
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: FREE_SHIPPING_DISABLED_MESSAGE,
    });
    expect(upsertConfigInTx).not.toHaveBeenCalled();
    expect(identity.insertAudit).not.toHaveBeenCalled();
    expect(identity.insertAuditTx).not.toHaveBeenCalled();
  });

  it('persiste deshabilitado y sin umbral aunque llegue un valor viejo', async () => {
    const upsertConfigInTx = vi.fn().mockResolvedValue({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    });
    const repo = fakeRepo({ upsertConfigInTx });
    const identity = fakeIdentity();
    const ctx: RequestContext = { ip: null, userAgent: null };

    const settings = await updateShippingSettings(
      repo,
      identity,
      'tenant-1',
      'store-1',
      'user-1',
      {
        pickupAddress: null,
        pickupHours: null,
        freeShippingEnabled: false,
        freeShippingThreshold: '50000.00',
      } as unknown as ShippingSettingsInput,
      ctx,
    );

    expect(upsertConfigInTx).toHaveBeenCalledWith(
      expect.anything(),
      'store-1',
      expect.objectContaining({ freeShippingEnabled: false, freeShippingThreshold: null }),
    );
    expect(identity.insertAuditTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'shipping.settings_updated', entityId: 'store-1' }),
    );
    expect(settings.freeShippingEnabled).toBe(false);
    expect(settings.freeShippingThreshold).toBeNull();
  });

  it('permite borrar el código de provincia de origen sin perder los demás campos', async () => {
    const upsertConfigInTx = vi.fn().mockImplementation((_tx, _storeId, data) => data);
    const repo = fakeRepo({
      findConfig: vi.fn().mockResolvedValue({
        pickupAddress: 'Retiro',
        pickupHours: null,
        shippingEnabled: true,
        pickupEnabled: true,
        pickupInstructions: 'Instrucciones',
        originAddress: 'Origen 123',
        originCity: 'Lanús',
        originProvinceCode: 'B',
        originPostalCode: '1824',
        volumetricDivisor: 6000,
        quoteTtlMinutes: 20,
        specialHandlingSurcharge: null,
      }),
      upsertConfigInTx,
    });
    const identity = fakeIdentity();
    const ctx: RequestContext = { ip: null, userAgent: null };

    await updateShippingSettings(
      repo,
      identity,
      'tenant-1',
      'store-1',
      'user-1',
      {
        pickupAddress: 'Retiro',
        pickupHours: null,
        freeShippingEnabled: false,
        freeShippingThreshold: null,
        originProvinceCode: null,
      },
      ctx,
    );

    expect(upsertConfigInTx).toHaveBeenCalledWith(
      expect.anything(),
      'store-1',
      expect.objectContaining({
        originProvinceCode: null,
        originAddress: 'Origen 123',
        originPostalCode: '1824',
        pickupInstructions: 'Instrucciones',
      }),
    );
  });

  it('conserva el origen guardado en un PUT parcial que omite originProvinceCode', async () => {
    const upsertConfigInTx = vi.fn().mockImplementation((_tx, _storeId, data) => data);
    const repo = fakeRepo({
      findConfig: vi.fn().mockResolvedValue({
        pickupAddress: 'Retiro',
        pickupHours: null,
        shippingEnabled: true,
        pickupEnabled: true,
        pickupInstructions: 'Instrucciones',
        originAddress: 'Origen 123',
        originCity: 'Lanús',
        originProvinceCode: 'B',
        originPostalCode: '1824',
        volumetricDivisor: 6000,
        quoteTtlMinutes: 20,
        specialHandlingSurcharge: null,
      }),
      upsertConfigInTx,
    });
    const identity = fakeIdentity();
    const ctx: RequestContext = { ip: null, userAgent: null };

    await updateShippingSettings(
      repo,
      identity,
      'tenant-1',
      'store-1',
      'user-1',
      {
        pickupAddress: 'Retiro',
        pickupHours: null,
        freeShippingEnabled: false,
        freeShippingThreshold: null,
        originProvinceCode: undefined,
      },
      ctx,
    );

    expect(upsertConfigInTx).toHaveBeenCalledWith(
      expect.anything(),
      'store-1',
      expect.objectContaining({
        originProvinceCode: 'B',
        originAddress: 'Origen 123',
        originPostalCode: '1824',
      }),
    );
  });
});
