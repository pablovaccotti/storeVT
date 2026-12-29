import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { previewShippingCoverage } from '../src/modules/shipping/service.js';
import type { ShippingRepository } from '../src/modules/shipping/repository.js';
import type { ShippingQuote } from '../src/modules/storefront/shipping-config.service.js';

const ADDRESS = {
  street: 'Calle Falsa',
  number: '123',
  province: 'B',
  city: 'Lanús Oeste',
  postalCode: '1824',
};

function quote(overrides: Partial<ShippingQuote> = {}): ShippingQuote {
  return {
    fulfillment: 'delivery',
    coverage: 'COVERED',
    methods: [
      {
        method: 'local_delivery',
        label: 'Envío local',
        total: '5000.00',
        baseTotal: '5000.00',
        freeShippingApplied: false,
        zoneId: 'zone-1',
      },
    ],
    pickup: {
      address: 'Molinedo 2502, Lanús Oeste',
      hours: 'Lunes a sábado, de 10:00 a 17:00',
      coordinationNote: 'Coordinamos la entrega por teléfono.',
    },
    freeShipping: { enabled: false, threshold: null, applied: false },
    ...overrides,
  };
}

function repository(overrides: Partial<ShippingRepository> = {}) {
  const findStore = vi.fn().mockResolvedValue({ id: 'store-1', name: 'Tienda' });
  const quoteForAddress = vi.fn().mockResolvedValue(quote());
  const repo = { findStore, quoteForAddress, ...overrides } as unknown as ShippingRepository;
  return { repo, findStore, quoteForAddress };
}

describe('previewShippingCoverage', () => {
  it('devuelve solo la cobertura y los métodos cotizados', async () => {
    const { repo, quoteForAddress } = repository();

    const result = await previewShippingCoverage(repo, 'tenant-1', 'store-1', ADDRESS);

    expect(quoteForAddress).toHaveBeenCalledWith('store-1', ADDRESS);
    expect(result).toEqual({
      coverage: 'COVERED',
      georef: null,
      canonicalAddress: null,
      methods: [
        {
          method: 'local_delivery',
          label: 'Envío local',
          total: '5000.00',
          zoneId: 'zone-1',
        },
      ],
      distanceMeters: null,
      manualQuote: null,
      unavailableReason: null,
    });
  });

  it('informa las direcciones sin cobertura o sin tarifas sin inventar métodos', async () => {
    const { repo } = repository({
      quoteForAddress: vi.fn().mockResolvedValue(
        quote({
          coverage: 'NOT_COVERED',
          methods: [],
        }),
      ),
    });

    const result = await previewShippingCoverage(repo, 'tenant-1', 'store-1', ADDRESS);

    expect(result).toEqual({
      coverage: 'NOT_COVERED',
      georef: null,
      canonicalAddress: null,
      methods: [],
      distanceMeters: null,
      manualQuote: null,
      unavailableReason: null,
    });
  });

  it('devuelve motivo y distancia solo en la cotización manual', async () => {
    const { repo } = repository({
      quoteForAddress: vi.fn().mockResolvedValue(
        quote({
          coverage: 'MANUAL_QUOTE_REQUIRED',
          methods: [],
          manualQuote: {
            reason: 'OUT_OF_RANGE',
            distanceMeters: 50_001,
            whatsappUrl: null,
            message: 'Fuera del radio: 50.001 m (50,001 km)',
          },
        }),
      ),
    });

    const result = await previewShippingCoverage(repo, 'tenant-1', 'store-1', ADDRESS);

    expect(result).toMatchObject({
      coverage: 'MANUAL_QUOTE_REQUIRED',
      methods: [],
      manualQuote: {
        reason: 'OUT_OF_RANGE',
        distanceMeters: 50_001,
      },
    });
  });

  it('informa el motivo de indisponibilidad sin inventar distancia', async () => {
    const { repo } = repository({
      quoteForAddress: vi.fn().mockResolvedValue(
        quote({
          coverage: 'RATES_UNAVAILABLE',
          methods: [],
          unavailableReason: 'PROVIDER_UNAVAILABLE',
        }),
      ),
    });

    const result = await previewShippingCoverage(repo, 'tenant-1', 'store-1', ADDRESS);

    expect(result).toMatchObject({
      coverage: 'RATES_UNAVAILABLE',
      methods: [],
      manualQuote: null,
      unavailableReason: 'PROVIDER_UNAVAILABLE',
    });
  });

  it('no cotiza si la tienda no pertenece al tenant', async () => {
    const { repo, quoteForAddress } = repository({
      findStore: vi.fn().mockResolvedValue(null),
    });

    await expect(
      previewShippingCoverage(repo, 'tenant-1', 'store-1', ADDRESS),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(quoteForAddress).not.toHaveBeenCalled();
  });

  it('propaga los errores de dominio de la cotización', async () => {
    const { repo } = repository({
      quoteForAddress: vi
        .fn()
        .mockRejectedValue(new AppError(503, 'SHIPPING_UNAVAILABLE', 'Sin tarifas')),
    });

    await expect(
      previewShippingCoverage(repo, 'tenant-1', 'store-1', ADDRESS),
    ).rejects.toMatchObject({ status: 503, code: 'SHIPPING_UNAVAILABLE' });
  });
});
