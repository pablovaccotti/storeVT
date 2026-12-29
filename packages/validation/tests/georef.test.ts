import { describe, expect, it } from 'vitest';
import {
  checkoutAddressSchema,
  checkoutAddressStepSchema,
  checkoutDeliveryStepSchema,
  shippingCoveragePreviewSchema,
  shippingQuoteAddressSchema,
} from '../src/index.js';

const BA_ADDRESS = {
  street: 'Av. Hipólito Yrigoyen',
  number: '1234',
  city: 'Lanús Oeste',
  province: 'Buenos Aires',
  postalCode: '1824',
  provinceId: '06',
  municipalityId: '060434',
  localityId: '0643401003',
};

const CABA_ADDRESS = {
  street: 'Av. Cabildo',
  number: '2000',
  city: 'Saavedra',
  province: 'Ciudad Autónoma de Buenos Aires',
  postalCode: '1428',
  provinceId: '02',
  municipalityId: null,
  localityId: '0208401002',
};

describe('Georef en validación de direcciones', () => {
  it('acepta una dirección histórica sin IDs', () => {
    const legacy = {
      street: 'Av. Siempre Viva',
      number: '742',
      city: 'Lanús',
      province: 'Buenos Aires',
      postalCode: '1824',
    };
    expect(checkoutAddressSchema.safeParse(legacy).success).toBe(true);
    const step = checkoutAddressStepSchema.safeParse({
      fulfillment: 'delivery',
      ...legacy,
    });
    expect(step.success).toBe(true);
    if (step.success) {
      expect(step.data).toMatchObject({ fulfillment: 'delivery', city: 'Lanús' });
      expect(step.data).not.toHaveProperty('provinceId');
    }
  });

  it('acepta IDs oficiales de 8 y 10 dígitos para localidades bonaerenses', () => {
    expect(checkoutAddressSchema.safeParse(BA_ADDRESS).success).toBe(true);
    expect(
      shippingQuoteAddressSchema.safeParse({
        city: 'Loma Verde',
        province: 'Buenos Aires',
        postalCode: '1745',
        provinceId: '06',
        municipalityId: '060343',
        localityId: '06343020',
      }).success,
    ).toBe(true);
  });

  it('acepta CABA sin municipio y rechaza municipio en CABA', () => {
    expect(checkoutAddressSchema.safeParse(CABA_ADDRESS).success).toBe(true);
    expect(
      checkoutAddressSchema.safeParse({ ...CABA_ADDRESS, municipalityId: '060434' }).success,
    ).toBe(false);
  });

  it('rechaza selecciones parciales, Buenos Aires sin partido e IDs mal formados', () => {
    expect(
      checkoutAddressSchema.safeParse({
        ...BA_ADDRESS,
        localityId: undefined,
      }).success,
    ).toBe(false);
    expect(
      checkoutAddressSchema.safeParse({
        ...BA_ADDRESS,
        provinceId: undefined,
        municipalityId: undefined,
      }).success,
    ).toBe(false);
    expect(
      checkoutAddressSchema.safeParse({
        ...BA_ADDRESS,
        municipalityId: null,
      }).success,
    ).toBe(false);
    expect(checkoutAddressSchema.safeParse({ ...BA_ADDRESS, localityId: '0643401' }).success).toBe(
      false,
    );
    expect(
      checkoutAddressSchema.safeParse({ ...BA_ADDRESS, municipalityId: '06043' }).success,
    ).toBe(false);
    expect(checkoutAddressSchema.safeParse({ ...BA_ADDRESS, provinceId: '6' }).success).toBe(false);
  });

  it('el paso de entrega delivery/legacy conserva los IDs y agrega fulfillment', () => {
    const explicit = checkoutDeliveryStepSchema.safeParse({
      fulfillment: 'delivery',
      ...BA_ADDRESS,
    });
    expect(explicit.success).toBe(true);
    if (explicit.success) {
      expect(explicit.data).toMatchObject({
        fulfillment: 'delivery',
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0643401003',
      });
    }
    const legacy = checkoutAddressStepSchema.safeParse(BA_ADDRESS);
    expect(legacy.success).toBe(true);
    if (legacy.success) {
      expect(legacy.data).toMatchObject({
        fulfillment: 'delivery',
        provinceId: '06',
        municipalityId: '060434',
        localityId: '0643401003',
      });
    }
  });

  it('la vista previa de cobertura acepta IDs sin calle ni altura', () => {
    const preview = shippingCoveragePreviewSchema.safeParse({
      city: 'Saavedra',
      province: 'Ciudad Autónoma de Buenos Aires',
      postalCode: '1428',
      provinceId: '02',
      municipalityId: null,
      localityId: '0208401002',
    });
    expect(preview.success).toBe(true);
    expect(
      shippingCoveragePreviewSchema.safeParse({
        city: 'Saavedra',
        province: 'Ciudad Autónoma de Buenos Aires',
        postalCode: '1428',
        provinceId: '02',
        localityId: '0208401002',
      }).success,
    ).toBe(true);
    expect(
      shippingCoveragePreviewSchema.safeParse({
        city: 'Saavedra',
        province: 'Ciudad Autónoma de Buenos Aires',
        postalCode: '1428',
        provinceId: '02',
        municipalityId: '060434',
        localityId: '0208401002',
      }).success,
    ).toBe(false);
  });
});
