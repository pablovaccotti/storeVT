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
  return {
    findStore: vi.fn().mockResolvedValue({ id: 'store-1', name: 'Tienda' }),
    findConfig: vi.fn().mockResolvedValue(null),
    listZones: vi.fn().mockResolvedValue([]),
    upsertConfig: vi.fn(),
    ...overrides,
  } as unknown as ShippingRepository;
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
    });
  });

  it('rechaza habilitar envío gratis antes de persistir', async () => {
    const upsertConfig = vi.fn();
    const repo = fakeRepo({ upsertConfig });
    const identity = { insertAudit: vi.fn() } as unknown as IdentityRepository;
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
    expect(upsertConfig).not.toHaveBeenCalled();
    expect(identity.insertAudit).not.toHaveBeenCalled();
  });

  it('persiste deshabilitado y sin umbral aunque llegue un valor viejo', async () => {
    const upsertConfig = vi.fn().mockResolvedValue({
      pickupAddress: null,
      pickupHours: null,
      freeShippingEnabled: false,
      freeShippingThreshold: null,
    });
    const repo = fakeRepo({ upsertConfig });
    const identity = { insertAudit: vi.fn() } as unknown as IdentityRepository;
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

    expect(upsertConfig).toHaveBeenCalledWith(
      'store-1',
      expect.objectContaining({ freeShippingEnabled: false, freeShippingThreshold: null }),
    );
    expect(settings.freeShippingEnabled).toBe(false);
    expect(settings.freeShippingThreshold).toBeNull();
  });
});
