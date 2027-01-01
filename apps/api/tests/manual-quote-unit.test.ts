import { describe, expect, it } from 'vitest';
import { Prisma, type ManualShippingQuote } from '@prisma/client';
import {
  acceptedManualQuoteOf,
  buildManualQuoteUrl,
  canonicalZ4Destination,
  hashManualQuoteToken,
  manualQuoteDestinationMatches,
  newManualQuoteToken,
  normalizeManualQuoteAmount,
  serializeManualQuote,
  serializePublicManualQuote,
} from '../src/modules/shipping/manual-quote-service.js';

const NOW = new Date('2026-12-27T12:00:00.000Z');

const LOMA_VERDE_Z4 = {
  street: 'Calle 10',
  number: '742',
  city: 'Loma Verde',
  province: 'Buenos Aires',
  postalCode: '1745',
  provinceId: '06',
  municipalityId: '060343',
  localityId: '06343020',
  notes: 'Notas privadas',
};

const LANUS_Z1 = {
  street: 'Av. Hipólito Yrigoyen',
  number: '1234',
  city: 'Lanús Oeste',
  province: 'Buenos Aires',
  postalCode: '1824',
  provinceId: '06',
  municipalityId: '060434',
  localityId: '0643401003',
};

function quoteRow(overrides: Partial<ManualShippingQuote> = {}): ManualShippingQuote {
  return {
    id: 'quote-1',
    tenantId: 'tenant-1',
    storeId: 'store-1',
    checkoutId: 'checkout-1',
    cartId: 'cart-1',
    ownerKey: 'owner-1',
    status: 'QUOTED',
    amount: new Prisma.Decimal('25000.50'),
    currency: 'ARS',
    destinationJson: LOMA_VERDE_Z4,
    cartSnapshotJson: null,
    cartFingerprint: null,
    tokenHash: 'hash-secreto-que-no-se-expone',
    expiresAt: new Date('2026-12-27T13:00:00.000Z'),
    quotedAt: new Date('2026-12-27T11:00:00.000Z'),
    acceptedAt: null,
    consumedAt: null,
    expiredAt: null,
    invalidatedAt: null,
    orderId: null,
    createdByUserId: 'user-1',
    updatedByUserId: 'user-1',
    createdAt: new Date('2026-12-27T10:00:00.000Z'),
    updatedAt: new Date('2026-12-27T11:00:00.000Z'),
    ...overrides,
  };
}

describe('cotizaciones manuales: token y monto', () => {
  it('genera tokens aleatorios de 256 bits y persiste solo un hash SHA-256', () => {
    const first = newManualQuoteToken();
    const second = newManualQuoteToken();

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
    expect(hashManualQuoteToken(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashManualQuoteToken(first)).toBe(hashManualQuoteToken(first));
    expect(hashManualQuoteToken(first)).not.toBe(first);
    expect(hashManualQuoteToken(first)).not.toBe(hashManualQuoteToken(second));
  });

  it('arma el enlace con el token en el fragmento y nunca en la query', () => {
    const token = newManualQuoteToken();
    const url = new URL(buildManualQuoteUrl(token));

    expect(url.pathname.endsWith('/checkout')).toBe(true);
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#quote=${token}`);
  });

  it('normaliza importes ARS positivos con hasta dos decimales', () => {
    expect(normalizeManualQuoteAmount('25000')).toBe('25000.00');
    expect(normalizeManualQuoteAmount(' 123.5 ')).toBe('123.50');
    expect(normalizeManualQuoteAmount('0.01')).toBe('0.01');

    for (const invalid of ['0', '0.00', '-1', '1.234', 'abc', '', '10000000000']) {
      expect(() => normalizeManualQuoteAmount(invalid)).toThrowError(/monto ARS|mayor a cero/);
    }
  });
});

describe('cotizaciones manuales: destino', () => {
  it('compara el destino ignorando notas y campos ajenos', () => {
    expect(
      manualQuoteDestinationMatches(
        { ...LANUS_Z1, notes: 'uno', extra: 'ignorado' },
        { ...LANUS_Z1, notes: 'otro' },
      ),
    ).toBe(true);
    expect(manualQuoteDestinationMatches(LANUS_Z1, { ...LANUS_Z1, street: 'Otra calle' })).toBe(
      false,
    );
    expect(manualQuoteDestinationMatches(LANUS_Z1, { ...LANUS_Z1, localityId: '06999999' })).toBe(
      false,
    );
    expect(manualQuoteDestinationMatches(LANUS_Z1, null)).toBe(false);
  });

  it('solo canoniza destinos Zona 4 con IDs Georef completos y válidos', () => {
    const canonical = canonicalZ4Destination(LOMA_VERDE_Z4);

    expect(canonical).not.toBeNull();
    expect(canonical).toMatchObject({
      provinceId: '06',
      municipalityId: '060343',
      localityId: '06343020',
      province: 'Buenos Aires',
    });
    expect(typeof canonical?.['city']).toBe('string');
    expect(canonicalZ4Destination(LANUS_Z1)).toBeNull();
    expect(canonicalZ4Destination({ ...LOMA_VERDE_Z4, localityId: '06999999' })).toBeNull();
    expect(
      canonicalZ4Destination({
        city: 'Loma Verde',
        province: 'Buenos Aires',
        postalCode: '1745',
      }),
    ).toBeNull();
  });
});

describe('cotizaciones manuales: serialización y aceptación', () => {
  it('el detalle admin incluye destino y georef pero nunca el hash del token', () => {
    const serialized = serializeManualQuote(quoteRow());
    const asRecord = serialized as Record<string, unknown>;

    expect(serialized).toMatchObject({
      id: 'quote-1',
      status: 'QUOTED',
      amount: '25000.50',
      currency: 'ARS',
      destination: LOMA_VERDE_Z4,
    });
    expect(serialized.georef).toMatchObject({
      zone: 'ZONA_4',
      localityId: '06343020',
    });
    expect(asRecord).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(serialized)).not.toContain('hash-secreto');
  });

  it('la vista pública no expone token ni dirección', () => {
    const serialized = serializePublicManualQuote(quoteRow());
    const asRecord = serialized as Record<string, unknown>;

    expect(serialized).toEqual({
      id: 'quote-1',
      status: 'QUOTED',
      amount: '25000.50',
      currency: 'ARS',
      expiresAt: '2026-12-27T13:00:00.000Z',
      acceptedAt: null,
    });
    expect(asRecord).not.toHaveProperty('tokenHash');
    expect(asRecord).not.toHaveProperty('destination');
    expect(asRecord).not.toHaveProperty('georef');
  });

  it('solo considera aceptada una cotización ACCEPTED vigente, en ARS y con monto positivo', () => {
    const accepted = quoteRow({
      status: 'ACCEPTED',
      acceptedAt: new Date('2026-12-27T11:30:00.000Z'),
    });

    expect(acceptedManualQuoteOf(accepted, NOW)).toEqual({
      id: 'quote-1',
      amount: '25000.50',
      currency: 'ARS',
      acceptedAt: new Date('2026-12-27T11:30:00.000Z'),
      expiresAt: new Date('2026-12-27T13:00:00.000Z'),
    });
    expect(
      acceptedManualQuoteOf({ ...accepted, expiresAt: new Date('2026-12-27T12:00:00.000Z') }, NOW),
    ).toBeNull();
    expect(acceptedManualQuoteOf({ ...accepted, acceptedAt: null }, NOW)).toBeNull();
    expect(acceptedManualQuoteOf({ ...accepted, status: 'QUOTED' }, NOW)).toBeNull();
    expect(acceptedManualQuoteOf({ ...accepted, currency: 'USD' }, NOW)).toBeNull();
    expect(acceptedManualQuoteOf({ ...accepted, amount: new Prisma.Decimal('0') }, NOW)).toBeNull();
  });
});
